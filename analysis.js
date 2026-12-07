// Session Prep: what LUNA's own analysis says about each track. Ties tracks to the audio files
// their clips use (`session.sourceUsage()`), and reads each file's instrument, key and tempo
// analysis. No DOM.
//
// 0.5 milestone 1 uses this for Settings > Troubleshooting > "Show LUNA's instrument labels",
// the report that answers the spec's checks 1 to 4 in real LUNA before anything is built on it.

(() => {
  const ORIGINS = ['unknown', 'recording', 'import', 'consolidate', 'track freeze', 'bounce', 'sync', 'staging', 'clip rendering', 'clip rendering (intermediate)'];
  const originName = (o) => (o == null ? undefined : ORIGINS[o] ?? String(o));
  const hex = (c) => (c == null ? undefined : `#${((c >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`);
  const keysOf = (o) => (o && typeof o === 'object' ? Object.keys(o) : undefined);
  // A stored object's plain values (numbers, strings, booleans), leaving out per-beat arrays.
  const scalars = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v === null || ['number', 'string', 'boolean'].includes(typeof v)));

  /**
   * Which files each track's clips use, from a `SourceUsage`: track id -> source ids, in order
   * of first use. Renderings of clips (`asRender`) are left out; they are LUNA's, not the stem.
   */
  function filesByTrack(usage) {
    const out = new Map();
    for (const entry of usage.items) {
      for (const use of entry.uses) {
        if (use.asRender || !use.trackUid) continue;
        const list = out.get(use.trackUid) ?? [];
        if (!list.includes(entry.id)) list.push(entry.id);
        out.set(use.trackUid, list);
      }
    }
    return out;
  }

  /** Read one analysis without letting a missing or odd node stop the report. */
  async function attempt(fn) {
    try {
      return { value: await fn() };
    } catch (e) {
      return { error: e?.message ?? String(e) };
    }
  }

  /** Everything LUNA's analysis holds for one file, trimmed to what the checks need. */
  async function describeSource(source) {
    const a = source.analysis;
    await attempt(() => a.load());
    const node = (n) => ({ count: n.count.value, md5: n.md5.value ?? null, version: n.version.value });
    const inst = await attempt(() => a.instrument.read());
    const key = await attempt(() => a.key.read());
    const tempo = await attempt(() => a.tempo.read());
    // LUNA runs no key analysis on import; Detect Chords stores a key with its chords.
    const chord = (a.kinds.value ?? []).includes('chord') ? await attempt(() => a.chord.read()) : { value: undefined };
    const out = {
      file: source.displayName.value ?? source.name.value ?? source.id,
      sourceId: source.id,
      origin: originName(source.origin.value),
      isRender: source.isRender,
      format: source.format.value,
      kinds: a.kinds.value,
      instrument: null,
      key: null,
      tempo: null,
      chord: null,
    };
    if (inst.error) out.instrument = { error: inst.error };
    else if (inst.value) {
      const { classes, raw, ...rest } = inst.value;
      out.instrument = { ...rest, ...node(a.instrument), classCount: classes?.length, rawFields: keysOf(raw) };
      out.classes = classes;
    }
    if (key.error) out.key = { error: key.error };
    else if (key.value) out.key = { candidates: key.value.candidates.slice(0, 3), ...node(a.key), rawFields: keysOf(key.value.raw) };
    if (tempo.error) out.tempo = { error: tempo.error };
    else if (tempo.value) {
      const t = tempo.value;
      out.tempo = {
        candidates: t.candidates.slice(0, 3).map((c) => ({ ...scalars(c.raw), bpm: c.bpm, clamped: c.clamped })),
        tempoIsConstant: t.tempoIsConstant,
        timeUnitS: t.timeUnitS,
        ...node(a.tempo),
        rawFields: keysOf(t.raw),
      };
    }
    if (chord.error) out.chord = { error: chord.error };
    else if (chord.value) {
      const c = chord.value;
      const named = c.segments.filter((s) => s.name !== 'N');
      // The labels themselves: if they carry Roman numerals ("C (I)"), they name the key.
      out.chord = { key: c.key ?? null, chords: named.length, names: [...new Set(named.map((s) => s.name))].slice(0, 24), ...node(a.chord), rawFields: keysOf(c.raw) };
    }
    return out;
  }

  /**
   * The instrument-label report: for every track (or only `ids`), LUNA's
   * `instrumentDetermined`, its color, and each of its files' instrument, key and tempo
   * analysis. Also the distinct labels seen and the union of the detector's classes, which is
   * what `INSTRUMENT_MAP` needs.
   */
  async function instrumentReport(session, { ids = null, now = () => new Date() } = {}) {
    const sources = await session.loadSources();
    const usage = await session.sourceUsage();
    try {
      const byTrack = filesByTrack(usage);
      const described = new Map();
      const tracks = [];
      for (const t of session.tracks.items) {
        if (ids && !ids.includes(t.id)) continue;
        const files = [];
        for (const sid of byTrack.get(t.id) ?? []) {
          if (!described.has(sid)) {
            const src = sources.byId(sid);
            described.set(sid, src ? await describeSource(src) : { sourceId: sid, error: 'not in session.loadSources()' });
          }
          const { classes, ...f } = described.get(sid);
          files.push(f);
        }
        tracks.push({ track: t.name.value, id: t.id, instrumentDetermined: t.instrumentDetermined.value ?? null, color: hex(t.color.value), files });
      }
      const labels = [...new Set(tracks.map((t) => t.instrumentDetermined).filter(Boolean))].sort();
      const fileLabels = [...new Set([...described.values()].map((d) => d.instrument?.instrument).filter(Boolean))].sort();
      const classes = [...new Set([...described.values()].flatMap((d) => d.classes ?? []))];
      return { at: now().toISOString(), trackCount: tracks.length, labels, fileLabels, classes, tracks };
    } finally {
      usage.dispose();
    }
  }

  /**
   * Follows LUNA's instrument analysis for every track's files, live. LUNA analyzes each new
   * file on both import routes, and finishes before it labels the track (measured 2026-12-02),
   * so this is the earliest "detected" signal and the only one for direct imports.
   *
   * - `get(trackId)`: { instrument, confidence, done, files }. `done` is true once every file
   *   the track's clips use has an instrument analysis (its `md5` set; `count` stays 0).
   *   With several files, the most confident answer is the track's.
   * - `analysis()`: { [trackId]: { instrument, confidence } } for `AddOnLogic.rows`.
   * - `onChange` runs whenever a result arrives or tracks' files change.
   *
   * Results are cached by `md5`, which is a digest of the result (two files with the same
   * answer share it), so it is never used as a file id.
   */
  async function createTracker(session, { onChange = () => {} } = {}) {
    const sources = await session.loadSources();
    const usage = await session.sourceUsage();
    const watched = new Map(); // source id -> { source, result, offs }
    const cache = new Map(); // instrument md5 -> { instrument, confidence }
    let byTrack = new Map();
    let disposed = false;

    const recompute = () => {
      if (disposed) return;
      const out = new Map();
      for (const [tid, sids] of filesByTrack(usage)) {
        const results = sids.map((sid) => watched.get(sid)?.result ?? null);
        const best = results.filter((r) => r?.instrument).sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0] ?? null;
        out.set(tid, { instrument: best?.instrument ?? null, confidence: best?.confidence ?? null, done: results.length > 0 && results.every(Boolean), files: sids.length });
      }
      byTrack = out;
      onChange();
    };

    const readSource = async (sid) => {
      const entry = watched.get(sid);
      if (!entry) return;
      const node = entry.source.analysis.instrument;
      const md5 = node.md5.value;
      if (!md5) {
        entry.result = null;
        return;
      }
      if (!cache.has(md5)) {
        const r = await node.read().catch(() => undefined);
        if (!r) return;
        cache.set(md5, { instrument: r.instrument || null, confidence: r.confidence });
      }
      entry.result = { ...cache.get(md5), md5 };
    };

    const follow = async (sid) => {
      if (watched.has(sid)) return;
      let source = sources.byId(sid);
      if (!source) {
        await sources.membersReady();
        source = sources.byId(sid);
      }
      if (!source || disposed) return;
      const entry = { source, result: null, offs: [] };
      watched.set(sid, entry);
      const w = source.analysis.watch();
      entry.offs.push(w.release);
      await w.ready.catch(() => {});
      entry.offs.push(source.analysis.instrument.md5.onChange(() => readSource(sid).then(recompute)));
      // A new analysis node arrives with no data (its md5 reads null until it is loaded), so
      // when the list of analyses changes, load them again and look.
      entry.offs.push(
        source.analysis.kinds.onChange(() => {
          if (disposed || entry.result) return;
          source.analysis
            .load()
            .then(() => readSource(sid))
            .then(recompute)
            .catch(() => {});
        }),
      );
      await readSource(sid);
    };

    const sync = async () => {
      const need = new Set([...filesByTrack(usage).values()].flat());
      for (const [sid, e] of watched) {
        if (need.has(sid)) continue;
        e.offs.forEach((off) => off());
        watched.delete(sid);
      }
      await Promise.all([...need].map(follow));
      recompute();
    };

    const offUsage = usage.onChange(() => {
      sync().catch(() => {});
    });
    await sync();

    return {
      get: (trackId) => byTrack.get(trackId) ?? null,
      isDone: (trackId) => byTrack.get(trackId)?.done ?? false,
      /** Whether the track's clips use any file (a stem), not an empty template track. */
      hasFiles: (trackId) => filesByTrack(usage).has(trackId),
      analysis() {
        const out = {};
        for (const [tid, r] of byTrack) if (r.instrument) out[tid] = { instrument: r.instrument, confidence: r.confidence };
        return out;
      },
      dispose() {
        disposed = true;
        offUsage();
        for (const e of watched.values()) e.offs.forEach((off) => off());
        watched.clear();
        usage.dispose();
      },
    };
  }

  // Categories whose chords say something about the key, in the order Detect Chords tries them.
  // Bass first: it states the roots, which is the most reliable lead across many kinds of
  // stems (Connor, 2026-12-02). Then keys, guitars, synths; strings last.
  const HARMONIC = ['bass', 'keys', 'guitars', 'synths', 'strings'];

  /**
   * What `SongLogic.estimateTempo` and `estimateKey` need, read from LUNA's analysis of every
   * track's files. `categoryOf(trackId)` gives each track's category (the Tracks tab's rows).
   * Renderings of clips are left out. Muted or hidden tracks still count; they're stems.
   *
   * -> {
   *   tempo: [{ name, category, trackId, candidates: [{ bpm, score, isConstant, clamped }] }],
   *   chords: [{ name, category, trackId, segments: [{ name, start, end }] }],
   *   needChords: [{ trackId, name, category, sourceId, clipUid, seconds }] harmonic stems with
   *     no chord analysis yet, best first (bass > keys > guitars > synths > strings, longest first),
   * }
   */
  async function songInputs(session, { categoryOf = () => null } = {}) {
    const sources = await session.loadSources();
    const usage = await session.sourceUsage();
    try {
      const firstClip = new Map(); // `${track}|${source}` -> clip uid
      for (const entry of usage.items) {
        for (const use of entry.uses) {
          if (use.asRender || !use.trackUid || !use.clipUid) continue;
          const k = `${use.trackUid}|${entry.id}`;
          if (!firstClip.has(k)) firstClip.set(k, use.clipUid);
        }
      }
      const tempo = [];
      const chords = [];
      const need = [];
      const read = new Map(); // source id -> { tempo, chord, seconds }
      for (const [trackId, sids] of filesByTrack(usage)) {
        const track = session.tracks.byId(trackId);
        if (!track) continue;
        const name = track.name.value ?? trackId;
        const category = categoryOf(trackId);
        for (const sid of sids) {
          if (!read.has(sid)) {
            const src = sources.byId(sid);
            if (!src || src.isRender) {
              read.set(sid, null);
              continue;
            }
            await attempt(() => src.analysis.load());
            const kinds = src.analysis.kinds.value ?? [];
            const t = kinds.includes('tempo') ? (await attempt(() => src.analysis.tempo.read())).value : undefined;
            const c = kinds.includes('chord') ? (await attempt(() => src.analysis.chord.read())).value : undefined;
            const len = Number(src.length?.value) || 0;
            const rate = Number(src.sampleRate?.value) || 0;
            read.set(sid, { tempo: t, chord: c, seconds: rate ? len / rate : 0 });
          }
          const r = read.get(sid);
          if (!r) continue;
          if (r.tempo?.candidates?.length) {
            tempo.push({
              name,
              category,
              trackId,
              candidates: r.tempo.candidates.map((c) => ({ bpm: c.bpm, score: Number(c.raw?.score ?? 1), isConstant: c.raw?.isConstant, clamped: c.clamped })),
            });
          }
          if (r.chord?.segments?.length) chords.push({ name, category, trackId, segments: r.chord.segments });
          else if (HARMONIC.includes(category)) need.push({ trackId, name, category, sourceId: sid, clipUid: firstClip.get(`${trackId}|${sid}`), seconds: r.seconds });
        }
      }
      // Only stems on tracks that have no chords at all yet, best first.
      const withChords = new Set(chords.map((c) => c.trackId));
      const needChords = need
        .filter((n) => n.clipUid && !withChords.has(n.trackId))
        .sort((a, b) => HARMONIC.indexOf(a.category) - HARMONIC.indexOf(b.category) || b.seconds - a.seconds);
      return { tempo, chords, needChords };
    } finally {
      usage.dispose();
    }
  }

  globalThis.AddOnAnalysis = { filesByTrack, describeSource, instrumentReport, createTracker, originName, songInputs, HARMONIC };
})();
