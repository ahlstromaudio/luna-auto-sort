// Session Prep: the stem importer's LUNA side. Finds and reads files, analyzes them with
// StemLogic, and brings them into the session.
//
// Two ways in:
//   'luna'   LUNA's own File > Import (session.importFile), one file at a time. This is the
//            route LUNA's instrument detection is most likely to run on, so tracks arrive
//            named and colored the way LUNA does it.
//   'direct' the add-on makes each track and places the clip itself (importPath or
//            uploadFile, then newTrack and insertClip). Faster and fully predictable, but
//            LUNA's detection probably doesn't see these tracks: categories then come from
//            names and the colors you've taught.
//
// A file the add-on converts (stereo to mono, mono to stereo, an L/R pair merged) can't go
// through LUNA's import as converted audio: the add-on can't write files to disk. With
// `detectConverted`, the original goes through LUNA's import first, LUNA's detection runs on
// it, and then a converted track takes its place with the name and color LUNA gave it.

const StemImport = {
  ADD_ON_ID: 'com.ahlstromaudio.auto_sort',

  // ---- Finding files ------------------------------------------------------------------------

  /**
   * Expand dropped or chosen paths into audio files: folders are read recursively (they must
   * be in LUNA's allowed folders; choosing or dropping a folder asks for that). Hidden files
   * are skipped. Returns paths in natural order.
   */
  async expand(luna, paths) {
    const out = [];
    for (const p of paths) {
      let listed = null;
      try {
        listed = await luna.gui.listAllFiles(p);
      } catch {
        listed = null; // a file, or a folder LUNA won't list
      }
      if (listed) {
        for (const f of listed.files) if (!f.isDirectory && StemLogic.AUDIO_EXT.test(f.name) && !f.name.startsWith('.')) out.push(f.path);
      } else if (StemLogic.AUDIO_EXT.test(p)) out.push(p);
    }
    return [...new Set(out)].sort(StemLogic.naturalCompare);
  },

  /** The bytes of a file LUNA can serve to this add-on. XHR, since fetch() refuses file:// on Windows. */
  async read(luna, path) {
    const url = await luna.gui.serveMediaFile(StemImport.ADD_ON_ID, path);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url);
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300) ? resolve(new Uint8Array(xhr.response)) : reject(new Error(`couldn't read ${path} (${xhr.status})`)));
      xhr.onerror = () => reject(new Error(`couldn't read ${path}`));
      xhr.send();
    });
  },

  // ---- Analysis -----------------------------------------------------------------------------

  /**
   * Analyze files into import items. `read(path)` -> bytes. `settings` holds the stereo rules
   * (fake / hard / mono, see StemLogic.defaultAction) and `pairs` ('merge' | 'split').
   * Each item: { id, name, paths, kind: 'file'|'pair', channels, sampleRate, bits, seconds,
   * verdict, action, actions, category }.
   */
  async analyze(paths, { read, settings = {}, onProgress = () => {} } = {}) {
    const { pairs, singles } = settings.pairs === 'split' ? { pairs: [], singles: paths } : StemLogic.pairFiles(paths);
    const items = [];
    let n = 0;
    const total = pairs.length * 2 + singles.length;
    const info = async (path) => {
      onProgress(++n, total, path);
      if (!StemLogic.ANALYZABLE_EXT.test(path)) return { decoded: null, analysis: { verdict: 'unknown' } };
      try {
        const decoded = StemLogic.decode(await read(path));
        return { decoded, analysis: StemLogic.analyze(decoded), fingerprint: StemLogic.fingerprint(decoded), levels: StemLogic.levelStats(decoded) };
      } catch (e) {
        return { decoded: null, analysis: { verdict: 'unknown' }, error: e.message };
      }
    };
    const meta = (d) => (d ? { channels: d.channels, sampleRate: d.sampleRate, bits: d.bits, seconds: d.frames / d.sampleRate } : { channels: null, sampleRate: null, bits: null, seconds: null });

    for (const p of pairs) {
      const l = await info(p.left);
      const r = await info(p.right);
      const ok = l.decoded && r.decoded && l.decoded.channels === 1 && r.decoded.channels === 1 && l.decoded.sampleRate === r.decoded.sampleRate;
      if (!ok) {
        // Not a clean pair: bring both in as they are.
        for (const [path, x] of [[p.left, l], [p.right, r]]) items.push(StemImport.fileItem(path, x, meta, settings));
        continue;
      }
      items.push({
        id: `pair:${p.left}`,
        kind: 'pair',
        name: p.name,
        paths: [p.left, p.right],
        ...meta(l.decoded),
        channels: 2,
        seconds: Math.max(l.decoded.frames, r.decoded.frames) / l.decoded.sampleRate,
        verdict: 'pair',
        silent: l.analysis.verdict === 'silent' && r.analysis.verdict === 'silent',
        fingerprint: `${l.fingerprint}.${r.fingerprint}`,
        levels: StemLogic.pairStats(l.levels, r.levels),
        action: 'merge',
        actions: ['merge', 'split', 'skip'],
        category: AddOnLogic.categoryFromName(p.name),
      });
    }
    for (const path of singles) items.push(StemImport.fileItem(path, await info(path), meta, settings));
    items.sort((a, b) => StemLogic.naturalCompare(a.paths[0], b.paths[0]));
    StemImport.markChecks(items);
    return items;
  },

  fileItem(path, x, meta, settings) {
    const m = meta(x.decoded);
    const verdict = x.analysis.verdict;
    return {
      id: `file:${path}`,
      kind: 'file',
      name: StemLogic.stem(path),
      paths: [path],
      ...m,
      verdict,
      silent: verdict === 'silent',
      fingerprint: x.fingerprint ?? null,
      levels: x.levels ?? null, // StemLogic.levelStats, for gain staging
      error: x.error,
      action: x.decoded ? StemLogic.defaultAction(verdict, settings) : 'keep',
      actions: [...(x.decoded ? StemLogic.actionsFor(m.channels) : ['keep']), 'skip'],
      category: AddOnLogic.categoryFromName(StemLogic.stem(path)),
    };
  },

  /**
   * The imported tracks whose file had no audio (every channel below the analysis floor), from
   * run()'s `tracks`. -> [{ name, trackId }], one per track (a pair kept as two monos gives two).
   */
  /**
   * Gain staging: the clip gain that takes each imported track to its category's target, from
   * the levels measured when its file was analyzed (what was imported: after a conversion, or
   * one side of a pair). `tracks` from run(); `categoryOf(trackId)`; `opts` { mode, targets,
   * ceiling, maxBoost }. References, silent stems and files that couldn't be read are left out.
   * -> [{ trackId, name, category, lufs, peakDb, gain, limit, skip? }], skip = 'reference' |
   * 'silent' | 'unmeasured' | 'no target'.
   */
  gainPlan(tracks, { categoryOf = () => null, mode = 'loudness', targets = {}, ceiling = -1, maxBoost = 12 } = {}) {
    return tracks.map(({ item, trackId, side, unconverted }) => {
      const category = categoryOf(trackId) ?? item.category ?? null;
      const base = { trackId, name: item.name, category, lufs: null, peakDb: null, gain: 0, limit: null };
      if (category === 'refs') return { ...base, skip: 'reference' };
      const levels = StemLogic.levelsFor(item.levels, unconverted ? 'keep' : item.action, side ?? null);
      if (!levels) return { ...base, skip: 'unmeasured' };
      const out = { ...base, lufs: levels.lufs, peakDb: levels.peakDb };
      if (!Number.isFinite(mode === 'peak' ? levels.peakDb : levels.lufs)) return { ...out, skip: 'silent' };
      const target = targets[category] ?? targets.other;
      const g = StemLogic.gainFor(levels, target, { mode, ceiling, maxBoost });
      if (!g) return { ...out, skip: 'no target' };
      return { ...out, gain: g.gain, limit: g.limit, target };
    });
  },

  /**
   * The audio clips on a track, read fresh. The SDK's `load()` reads a collection once and then
   * answers from that copy, so a playlist or clip list read before this import (a session open
   * for a while) can lack the new track's playlist or clips. Re-read until they show, or `waitMs`.
   */
  async clipsOn(session, trackId, { waitMs = 8000 } = {}) {
    const until = Date.now() + waitMs;
    for (let first = true; ; first = false) {
      if (!first) {
        await session.tracks.reload?.();
        await session.playlists.reload?.();
      }
      await session.tracks.membersReady?.();
      await session.playlists.membersReady?.();
      const track = session.tracks.byId(trackId);
      const lane = track && session.playlistFor(track);
      if (lane) {
        await (first ? lane.clips.load?.() : lane.clips.reload?.());
        await lane.clips.membersReady?.();
        const clips = lane.clips.items.filter((c) => (c.clipType.value ?? 'audio') === 'audio');
        if (clips.length) return clips;
      }
      if (!track || Date.now() >= until) return [];
      await new Promise((r) => setTimeout(r, 250));
    }
  },

  /**
   * Measure tracks that came in without Session Prep's importer (LUNA's File > Import, a drag onto
   * the timeline), from the session's own copy of each file (`<package>/audio/<uid>.wav`,
   * `session.sourcePath`, EVIDENCE fact 239), which LUNA serves to an Add On like any audio
   * file. -> [{ item: { name, levels, action: 'keep' }, trackId, skip? }] for gainPlan; a
   * track whose clips use several files (a comp) or none is left unmeasured (`levels: null`).
   * `read(path)` -> bytes.
   */
  async measureTracks(session, trackIds, { read, waitMs = 8000 } = {}) {
    const sources = await session.loadSources?.().catch(() => null);
    const out = [];
    for (const trackId of trackIds) {
      const track = session.tracks.byId(trackId);
      const item = { name: track?.name.value ?? trackId, levels: null, action: 'keep' };
      out.push({ item, trackId });
      const clips = await StemImport.clipsOn(session, trackId, { waitMs });
      const uids = [...new Set(clips.map((c) => c.sourceUid?.value).filter(Boolean))];
      if (uids.length !== 1) continue;
      if (sources && !sources.byId(uids[0])) await sources.reload?.().catch(() => {});
      const path = session.sourcePath?.(uids[0]) ?? (await sources?.byId(uids[0])?.filePath?.().catch(() => undefined));
      if (!path) continue;
      try {
        const decoded = StemLogic.decode(await read(path));
        item.levels = StemLogic.levelStats(decoded);
        item.verdict = StemLogic.analyze(decoded).verdict; // 'fake' etc., to offer a convert
        item.channels = decoded.channels;
      } catch (e) {
        item.error = e.message;
      }
    }
    return out;
  },

  /**
   * Convert a track LUNA imported (one clip, one file) to mono: the session's copy of its file
   * is converted (`action` 'sum' | 'left' | 'right'), uploaded, and put on a new mono track with
   * the same name and color, the clip at the same place with the same clip gain; then the
   * original track is deleted. Only on the user's click (Connor, 2026-12-07: "ask with a
   * button"). Several undo steps. `raw` is `luna.raw`. -> the new track.
   */
  async convertTrack(session, trackId, { read, action = 'sum', raw = session.client?.raw, waitMs = 8000 } = {}) {
    const track = session.tracks.byId(trackId);
    if (!track) throw new Error('the track is gone');
    const clips = await StemImport.clipsOn(session, trackId, { waitMs });
    if (clips.length !== 1) throw new Error(clips.length ? 'it has more than one clip' : 'it has no clip');
    const [clip] = clips;
    const path = session.sourcePath?.(clip.sourceUid.value);
    if (!path) throw new Error("its file's place isn't known");
    const name = track.name.value || 'Audio';
    const bytes = StemLogic.encodeWav(StemLogic.convert(StemLogic.decode(await read(path)), action));
    const source = await session.uploadFile({ bytes, name: `${name}.wav` });
    const ctl = await raw?.get?.(`${clip.path}/controls/gain`, { properties: true, children: false, commands: false }).catch(() => null);
    const db = ctl?.properties?.value?.value ?? clip.gain?.value ?? 0;
    const [made] = await session.newTrack({ name, stemFormat: 'mono' });
    await session.insertClip({
      trackUid: made.id,
      sourceUid: source.id,
      startTick: clip.start.value,
      stopTick: clip.stop.value,
      sourceStartNs: clip.sourceStart.value ?? 0,
      sourceStopNs: clip.sourceStop.value,
      name: clip.name.value || name,
      lengthFollows: 'time',
    });
    if (typeof track.color.value === 'number') await made.color.set(track.color.value);
    if (db) {
      const [copy] = await StemImport.clipsOn(session, made.id, { waitMs });
      if (copy) await raw.set(`${copy.path}/controls/gain/value`, db);
    }
    await session.deleteTracks([trackId]);
    return made;
  },

  /**
   * Set the clip gain of every clip on each planned track, as one undo step ("Session Prep: gain
   * staging"). -> { clips: how many clips changed, missed: [names of tracks whose clips couldn't
   * be found] }.
   *
   * LUNA plays and shows the clip's gain **control** (`<clip>/controls/gain`), not the clip's
   * `gain` field. Measured on LUNA 3.1.2 (2026-12-07): writing `gain` changed only that field on
   * clips imported into a session open for a while (the control stayed at 0 dB), so gain
   * staging seemed to do nothing. Writing the control's `value` sets both. Never write its
   * `real_value` here: LUNA answers `invalid_object` to that outside a transaction, and
   * **crashed** on the SDK's touch-bracketed `real_value` write inside one. `raw` is the
   * connection's raw port (`luna.raw`).
   */
  async applyGain(session, plan, { waitMs = 8000, raw = session.client?.raw } = {}) {
    const todo = [];
    const missed = [];
    for (const p of plan) {
      if (p.skip || !p.gain) continue;
      const clips = await StemImport.clipsOn(session, p.trackId, { waitMs });
      if (!clips.length) missed.push(p.name);
      for (const c of clips) todo.push([c, p.gain]);
    }
    if (todo.length) {
      await session.transaction('Session Prep: gain staging', async () => {
        for (const [c, db] of todo) await raw.set(`${c.path}/controls/gain/value`, db);
      });
    }
    return { clips: todo.length, missed };
  },

  silentTracks(tracks) {
    return tracks.filter((t) => t.item?.silent).map((t) => ({ name: t.item.name, trackId: t.trackId }));
  },

  /**
   * Checks before import, marked on the items: `duplicateOf` (the name of the item with the
   * same audio that is kept, the shortest name; the copy is set to "Don't import"), and `rateOff` (a sample rate other than
   * the one most stems have, or `sessionRate` when given). Silent files are never duplicates.
   * -> { rate, fromSession, duplicates: [item], rateOff: [item] }
   */
  markChecks(items, { sessionRate = null } = {}) {
    // Of each set with the same audio, the shortest name is kept ("Kick" over "Kick copy").
    const sets = new Map();
    for (const it of items) {
      delete it.duplicateOf;
      if (!it.fingerprint || it.silent || it.fingerprint.includes('null')) continue;
      sets.set(it.fingerprint, [...(sets.get(it.fingerprint) ?? []), it]);
    }
    for (const set of sets.values()) {
      if (set.length < 2) continue;
      const keep = set.reduce((a, b) => (b.name.length < a.name.length ? b : a));
      for (const it of set) {
        if (it === keep) continue;
        it.duplicateOf = keep.name;
        if (!it.checked) it.action = 'skip'; // once; the user can change it back
      }
    }
    const counts = new Map();
    for (const it of items) if (it.sampleRate) counts.set(it.sampleRate, (counts.get(it.sampleRate) ?? 0) + 1);
    const majority = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
    const rate = sessionRate || majority;
    for (const it of items) {
      it.rateOff = !!(rate && it.sampleRate && it.sampleRate !== rate);
      it.checked = true;
    }
    return { rate, fromSession: !!sessionRate, duplicates: items.filter((i) => i.duplicateOf), rateOff: items.filter((i) => i.rateOff) };
  },

  /**
   * The session's sample rate, if LUNA's session node carries one (not typed by the SDK: any
   * numeric property named like "sample rate"), else null.
   */
  async sessionSampleRate(luna, session) {
    try {
      const props = await luna.raw.get(session.path, { properties: true, children: false, commands: false });
      const all = props?.properties ?? props ?? {};
      for (const [k, v] of Object.entries(all)) {
        const value = v && typeof v === 'object' && 'value' in v ? v.value : v;
        if (/sample_?rate/i.test(k) && Number(value) > 0) return Number(value);
      }
    } catch {
      /* not readable */
    }
    return null;
  },

  /** Does this item need the add-on to write new audio? */
  converts(item) {
    if (item.action === 'skip') return false;
    return item.kind === 'pair' ? item.action === 'merge' : item.action !== 'keep';
  },

  /** The converted audio for an item, as WAV bytes. */
  async convertedBytes(item, read) {
    if (item.kind === 'pair') {
      const [l, r] = await Promise.all(item.paths.map(async (p) => StemLogic.decode(await read(p))));
      return StemLogic.encodeWav(StemLogic.mergePair(l, r));
    }
    return StemLogic.encodeWav(StemLogic.convert(StemLogic.decode(await read(item.paths[0])), item.action));
  },

  // ---- Into LUNA ----------------------------------------------------------------------------

  async waitFor(test, ms) {
    const until = Date.now() + ms;
    for (;;) {
      const v = test();
      if (v) return v;
      if (Date.now() > until) return null;
      await new Promise((r) => setTimeout(r, 50));
    }
  },

  /** The tick `seconds` after `startTick` on the session's tempo map. */
  ticksAfter(session, startTick, seconds) {
    const tl = session.musical.timeline;
    return Math.round(tl.tickAtSeconds(tl.seconds(startTick) + seconds));
  },

  /** Put a whole source on a new track. `seconds` is used when LUNA hasn't reported a length yet. */
  async placeOnNewTrack(session, { source, name, stemFormat, startTick, seconds }) {
    const ns = (await StemImport.waitFor(() => (source.length.value > 0 ? source.length.value : null), seconds ? 800 : 15000)) ?? (seconds ? Math.round(seconds * 1e9) : 0);
    if (!ns) throw new Error(`LUNA couldn't read ${name}`);
    const [track] = await session.newTrack({ name, stemFormat });
    await session.insertClip({
      trackUid: track.id,
      sourceUid: source.id,
      startTick,
      stopTick: Math.max(startTick + 1, StemImport.ticksAfter(session, startTick, ns / 1e9)),
      sourceStartNs: 0,
      sourceStopNs: ns,
      name,
      // A stem plays at its own speed: its length follows time, so a later tempo change
      // (Song > Apply) doesn't stretch it to fit the old number of beats.
      lengthFollows: 'time',
    });
    return track;
  },

  /** LUNA's own import of one file, onto a new track. Resolves to that track. */
  async lunaImport(session, path, startTick) {
    const before = new Set(session.tracks.items.map((t) => t.id));
    await session.context.select({ startTick, stopTick: startTick, focus: 'timeline' }).catch(() => {});
    await session.importFile(path);
    const track = await StemImport.waitFor(() => session.tracks.items.find((t) => !before.has(t.id)), 20000);
    if (!track) throw new Error(`LUNA's import of ${StemLogic.baseName(path)} made no track`);
    return track;
  },

  /**
   * Import items. Resolves to { tracks: [{ item, trackId }], failed: [{ item, error }] }.
   * opts: { method: 'luna'|'direct', detectConverted, startTick, read, colorMap,
   *         quietMs, maxMs, colorChange, isDetected(trackId), onEvent }
   */
  async run(session, items, opts) {
    const { detectConverted = true, startTick = 0, read, colorMap = {}, onEvent = () => {}, upload = false } = opts;
    // Files dropped as bytes (no path on disk) can only be uploaded.
    const method = upload ? 'direct' : (opts.method ?? 'luna');
    const tl = session.musical.timeline;
    if (!(await StemImport.waitFor(() => tl.tempoLoaded, 5000))) throw new Error("LUNA hasn't loaded the session's tempo yet. Try again in a moment.");
    const done = [];
    const failed = [];
    const viaLuna = []; // { item, track } imported by LUNA, converted ones still to swap
    items = items.filter((item) => item.action !== 'skip'); // "Don't import"

    // 1. Bring every file in.
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      onEvent({ type: 'file', item, index: i, total: items.length });
      try {
        const converts = StemImport.converts(item);
        if (method === 'luna' && (!converts || detectConverted)) {
          const track = await StemImport.lunaImport(session, item.paths[0], startTick);
          viaLuna.push({ item, track, converts, colorAtImport: track.color.value });
          if (!converts) done.push({ item, trackId: track.id, ...(item.kind === 'pair' ? { side: 'left' } : {}) });
          if (item.kind === 'pair' && !converts) {
            // "Keep as two monos": the right side goes in too.
            const right = await StemImport.lunaImport(session, item.paths[1], startTick);
            done.push({ item, trackId: right.id, side: 'right' });
          }
        } else if (item.kind === 'pair' && !converts) {
          for (const [k, p] of item.paths.entries()) done.push({ item, side: k ? 'right' : 'left', trackId: (await StemImport.direct(session, { ...item, paths: [p], name: StemLogic.stem(p), kind: 'file', action: 'keep', channels: 1 }, startTick, read, upload)).id });
        } else {
          done.push({ item, trackId: (await StemImport.direct(session, item, startTick, read, upload)).id });
        }
      } catch (error) {
        failed.push({ item, error });
        onEvent({ type: 'failed', item, error });
      }
    }

    // 2. Converted files that went through LUNA first: wait for LUNA's detection, then put a
    //    converted track in place of each, keeping the name and color LUNA gave it.
    const swaps = viaLuna.filter((v) => v.converts);
    if (swaps.length) {
      const detector = AddOnLogic.createDetector({ quietMs: opts.quietMs ?? 2000, maxMs: opts.maxMs ?? 20000, colorChange: opts.colorChange ?? true });
      const t0 = Date.now();
      for (const { track, colorAtImport } of swaps) {
        detector.added(track.id, colorAtImport ?? track.color.value, t0, colorMap);
        detector.changed(track.id, track.color.value, t0); // LUNA may have colored it already
      }
      const offs = swaps.map(({ track }) => [track.color.onChange(() => detector.changed(track.id, track.color.value, Date.now())), track.name.onChange(() => detector.activity(Date.now()))]).flat();
      onEvent({ type: 'detecting', total: swaps.length });
      // Done when LUNA labeled the track or analyzed its file (opts.isDetected), or by color.
      const ready = () => {
        const now = Date.now();
        for (const { track } of swaps) if (opts.isDetected?.(track.id) || track.instrumentDetermined?.value) detector.detected(track.id, now);
        return detector.status(now).ready;
      };
      await StemImport.waitFor(ready, (opts.maxMs ?? 20000) + 5000);
      offs.forEach((off) => off());
      for (const { item, track } of swaps) {
        onEvent({ type: 'convert', item });
        try {
          const name = track.name.value || item.name;
          const color = track.color.value;
          const bytes = await StemImport.convertedBytes(item, read);
          const source = await session.uploadFile({ bytes, name: `${name}.wav` });
          const stemFormat = StemLogic.channelsAfter(item.kind === 'pair' ? 1 : item.channels, item.kind === 'pair' ? 'stereo' : item.action) === 1 ? 'mono' : 'stereo';
          const made = await StemImport.placeOnNewTrack(session, { source, name, stemFormat, startTick, seconds: item.seconds });
          if (typeof color === 'number') await made.color.set(color);
          await session.deleteTracks([track.id]);
          done.push({ item, trackId: made.id });
        } catch (error) {
          // The unconverted track LUNA made is still there, so nothing is lost. It plays the
          // original file (the first of a pair), so gain staging measures that, not the conversion.
          done.push({ item, trackId: track.id, unconverted: true, ...(item.kind === 'pair' ? { side: 'left' } : {}) });
          failed.push({ item, error, kept: true, trackId: track.id }); // the track is in, just not converted
          onEvent({ type: 'failed', item, error });
        }
      }
    }
    return { tracks: done, failed };
  },

  /** The add-on's own import of one item onto a new track. */
  async direct(session, item, startTick, read, upload = false) {
    const converts = StemImport.converts(item);
    let source;
    let stemFormat;
    if (converts) {
      source = await session.uploadFile({ bytes: await StemImport.convertedBytes(item, read), name: `${item.name}.wav` });
      stemFormat = StemLogic.channelsAfter(item.kind === 'pair' ? 1 : item.channels, item.kind === 'pair' ? 'stereo' : item.action) === 1 ? 'mono' : 'stereo';
    } else if (upload) {
      source = await session.uploadFile({ bytes: await read(item.paths[0]), name: StemLogic.baseName(item.paths[0]) });
      stemFormat = item.channels === 1 ? 'mono' : 'stereo';
    } else {
      source = await session.importPath(item.paths[0]);
      stemFormat = item.channels === 1 ? 'mono' : item.channels === 2 ? 'stereo' : (source.stemFormat.value ?? 'stereo');
    }
    return StemImport.placeOnNewTrack(session, { source, name: item.name, stemFormat, startTick, seconds: item.seconds });
  },
};

globalThis.StemImport = StemImport;
