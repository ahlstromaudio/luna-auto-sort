// Session Prep: reading and writing the session's tempo and key, and running Detect Chords for the
// key estimate. No DOM. The estimates themselves are SongLogic (song.js).
//
// A tempo change in LUNA keeps a clip whose length follows beats at the same ticks, so its audio
// is time-stretched to fit (seen 2026-12-03: 90 BPM stems in a 120 session, set to 90, played at
// 67.5). So Apply measures: it notes every clip's start, end and source span in seconds before
// the change, then puts back any stem that played at its own speed (a new clip at the old time
// and length, whose length follows time) and moves back any other clip whose start moved.

(() => {
  const L = () => globalThis.SongLogic;
  const RECORD = 'song';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /** The session's tempo and key now: { bpm, tempoEvents, key: { pc, minor, name } | null }. */
  async function current(session) {
    const m = session.musical;
    await m.ready();
    const tl = m.timeline;
    const bpm = tl.tempoLoaded ? tl.tempoAt(0) : null;
    const ks = m.keySignatureAt(0);
    let key = null;
    if (ks && ks.sharpsAndFlats.value !== undefined) {
      const k = L().keyFromSignature(ks.sharpsAndFlats.value, !!ks.isMinor.value);
      key = { ...k, name: L().keyName(k) };
    }
    return { bpm, tempoEvents: m.tempoMap.items.length, key };
  }

  /**
   * Every clip of every track under the tempo map now:
   * { id: its path, clip, lane, tick, startSec, endSec, srcSec, audio }.
   */
  async function clipStarts(session) {
    const tl = session.musical.timeline;
    const out = [];
    for (const t of session.tracks.items) {
      const lane = session.playlistFor(t);
      if (!lane) continue;
      await lane.clips.load?.();
      for (const c of lane.clips.items) {
        const tick = c.start.value;
        if (tick === undefined || tick === null) continue;
        const stop = c.stop.value;
        const src = (c.sourceStop.value ?? 0) - (c.sourceStart.value ?? 0);
        out.push({
          id: c.path, // clip ids repeat across tracks; paths don't
          clip: c,
          lane,
          tick,
          startSec: tl.seconds(tick),
          endSec: Number.isFinite(stop) ? tl.seconds(stop) : NaN,
          srcSec: src > 0 ? src / 1e9 : 0,
          audio: (c.clipType.value ?? 'audio') === 'audio',
        });
      }
    }
    return out;
  }

  /**
   * Set the session's tempo and/or key. `song`: { bpm?, key? } where key is a name ("A minor")
   * or { pc, minor }. Tempo is written only in a session with a single tempo (a tempo map with
   * more than one event is the user's work, left alone). Clips stay where they were in time.
   *
   * Each change is its own undo step: the key's write waits for LUNA to show it, which would
   * hang inside a transaction, and so does each clip move.
   *
   * -> { tempo: bpm|null, key: name|null, skipped: [reasons], movedBack: n, unstretched: n, stretched: n }
   */
  async function apply(session, song, { settleMs = 600, pollMs = 100 } = {}) {
    const m = session.musical;
    await m.ready();
    const out = { tempo: null, key: null, skipped: [], movedBack: 0, unstretched: 0, stretched: 0 };
    if (song.bpm) {
      const now = await current(session);
      if (now.tempoEvents > 1) out.skipped.push('The session has tempo changes, so its tempo was left alone.');
      else if (now.bpm !== null && Math.abs(now.bpm - song.bpm) < 0.005) out.tempo = song.bpm;
      else {
        const before = await clipStarts(session);
        await m.setTempoInEffectAt(song.bpm, 0);
        // LUNA may update clips after the tempo row; wait until they stop changing.
        let last = '';
        const until = Date.now() + settleMs;
        while (Date.now() < until) {
          await wait(pollMs);
          const sig = before.map((c) => `${c.clip.start.value}-${c.clip.stop.value}`).join(',');
          if (sig === last) break;
          last = sig;
        }
        const tl = m.timeline;
        const after = before.map((c) => ({ id: c.id, startSec: tl.seconds(c.clip.start.value), endSec: tl.seconds(c.clip.stop.value) }));
        const fixes = L().clipRestores(before, after, (s) => tl.tickAtSeconds(s));
        const byId = new Map(before.map((c) => [c.id, c]));
        for (const f of fixes) {
          const c = byId.get(f.id);
          if (f.action === 'move') {
            await c.clip.move(f.toTick);
            out.movedBack++;
          } else if (f.action === 'relength') {
            await unstretch(session, c, f);
            out.unstretched++;
          } else out.stretched++;
        }
        out.tempo = song.bpm;
      }
    }
    if (song.key) {
      const sig = L().keySignatureFor(song.key);
      if (!sig) out.skipped.push(`"${song.key}" isn't a key Session Prep can read.`);
      else {
        const ks = m.keySignatureAt(0);
        if (!(ks && ks.tick.value === 0 && ks.sharpsAndFlats.value === sig.sharpsAndFlats && !!ks.isMinor.value === sig.isMinor)) {
          await m.setKeySignature(sig.sharpsAndFlats, sig.isMinor, 0);
        }
        const k = typeof song.key === 'string' ? L().parseKey(song.key) : song.key;
        out.key = L().keyName(k);
      }
    }
    return out;
  }

  /**
   * Put a stem LUNA stretched back at its own speed: a copy of the clip (gain, fades, name) at
   * the old time and length, whose length follows time from now on, then the stretched clip
   * goes. A clip's `length_follows` can only be set when it is made (fact 135).
   */
  async function unstretch(session, c, { startTick, stopTick }) {
    const clip = c.clip;
    await session.insertClip({
      playlistUid: c.lane.id,
      copyOf: clip,
      startTick,
      stopTick: Math.max(startTick + 1, stopTick),
      sourceStartNs: clip.sourceStart.value,
      sourceStopNs: clip.sourceStop.value,
      name: clip.name.value,
      layer: clip.layer.value,
      lengthFollows: 'time',
    });
    await clip.delete();
  }

  /**
   * Run LUNA's Detect Chords on up to `max` stems (from `AddOnAnalysis.songInputs().needChords`)
   * so the key can be estimated. Detect Chords also writes the chord ruler; unless `keepChords`,
   * the ruler is put back as it was afterwards (one more undo step).
   * -> { ran: [names], failed: [{ name, error }], restored: boolean }
   */
  async function detectChords(session, need, { max = 3, keepChords = false, onProgress = () => {}, timeoutMs = 180000 } = {}) {
    const m = session.musical;
    await m.ready();
    await m.chords.load?.();
    const snapshot = m.chords.sorted.map((c) => ({ tick: c.location.value, name: c.name.value })).filter((c) => Number.isInteger(c.tick) && c.name);
    const ran = [];
    const failed = [];
    const list = need.slice(0, max);
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      onProgress({ index: i, count: list.length, name: n.name });
      try {
        await m.chords.detect({ clip: n.clipUid, trackUid: n.trackId, timeoutMs }); // a stuck job fails rather than hangs
        ran.push(n.name);
      } catch (e) {
        failed.push({ name: n.name, error: e?.message ?? String(e) });
      }
    }
    let restored = false;
    if (!keepChords && ran.length) {
      await m.chords.reload();
      const now = m.chords.sorted;
      const same = now.length === snapshot.length && now.every((c, i) => c.location.value === snapshot[i].tick && c.name.value === snapshot[i].name);
      if (!same) {
        if (!snapshot.length) await m.clearChords();
        else {
          await m.setChords(snapshot, { replaceRange: [0, Number.MAX_SAFE_INTEGER], undoName: 'Restore Chords' });
        }
        restored = true;
      }
    }
    return { ran, failed, restored };
  }

  /** The tempo and key last applied by Session Prep, saved in the session: { tempo, key, appliedAt } | null. */
  async function remembered(session) {
    const store = await AddOnLogic.sessionStore(session);
    const v = store.value(RECORD, 'value').value;
    if (typeof v !== 'string') return null;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }

  async function remember(session, song) {
    const store = await AddOnLogic.sessionStore(session);
    const v = JSON.stringify({ tempo: song.tempo ?? null, key: song.key ?? null, appliedAt: song.appliedAt ?? new Date().toISOString() });
    if (store.value(RECORD, 'value').value === undefined) await store.add(RECORD, 'value', v);
    else await store.set(RECORD, 'value', v);
  }

  globalThis.SongSession = { current, clipStarts, apply, detectChords, remembered, remember };
})();
