// A session of imported stems with LUNA's analysis on their files, shaped like what LUNA 3.1.2
// wrote in real sessions (2026-12-02 report, see CLAUDE.md "LUNA's analysis, as measured"):
// - instrument classes are LUNA's 14 display names, confidence is 0-100;
// - track `instrument_determined` uses the same names, and is set only on LUNA's own import;
// - no `key` analysis on import; a `chord` analysis (Detect Chords) carries a key;
// - tempo candidates carry score / isConstant / bpmNote / time signature, plus per-beat arrays.
// Used by tests/analysis.test.js and by `ua-builder probe --mock tests/fixtures/analysis.js`.
globalThis.LunaMockSetup = (engine) => {
  const pkg = 'pkgStems';
  // Track ids without spaces (the SDK refuses request paths with whitespace); names set below.
  const ids = { Kick: 'kick', 'Bass DI': 'bass', 'Gtr Lead': 'gtr', 'Lead Vox': 'vox', Pad: 'pad', 'Audio 6': 'a6' };
  engine.addSession('stems', { name: 'Stems', packageUid: pkg, tracks: Object.values(ids) });
  const IMPORT = 2;
  const stems = {
    Kick: { label: 'Drums', instrument: { instrument: 'Drums', confidence: 100 }, tempo: [[120, 0.9], [60, 0.4]] },
    'Bass DI': { label: 'Bass', instrument: { instrument: 'Bass', confidence: 100 }, tempo: [[119.186609, 0.7, true]], chordKey: 'A minor' },
    'Gtr Lead': { label: 'Electric Guitar', instrument: { instrument: 'Electric Guitar', confidence: 93.88 }, tempo: [[38.423428, 0.2]] },
    'Lead Vox': { label: 'Vocal', instrument: { instrument: 'Vocal', confidence: 70.21 }, tempo: [[121.888957, 0.5]] },
    Pad: { label: null, instrument: { instrument: 'Misc', confidence: 51.02 }, tempo: null },
    'Audio 6': null, // no analysis yet, nothing detected
  };
  const classes = ['Bass', 'Drums', 'Acoustic Guitar', 'Electric Guitar', 'Misc', 'Organ', 'Acoustic Piano', 'Electric Piano', 'Strings', 'Synths', 'Vocal', 'Guitar', 'Keys', 'Undefined'];
  const beatArrays = { beats: [0, 500000000], alt_beats0: [], alt_beats1: [], alt_beats2: [] };
  for (const [name, s] of Object.entries(stems)) {
    const id = ids[name];
    engine.setValue(`/sessions/stems/tracks/${id}`, 'name', name);
    const clip = engine.finishTake('stems', id, { name });
    const src = `src_${id}_${clip}`;
    engine.setValue(`/workspace/sessions/${pkg}/audio/${src}`, 'origin', IMPORT);
    if (!s) continue;
    if (s.label) engine.setValue(`/sessions/stems/tracks/${id}`, 'instrument_determined', s.label);
    engine.addAnalysis(pkg, src, 'instrument', { version: 3, version_minor: 2, ...s.instrument, classes, classIDIndex: classes.indexOf(s.instrument.instrument) }, { md5: `md5-inst-${src}` });
    if (s.tempo) {
      const tempoData = s.tempo.map(([bpm, score, clamped = false]) => ({ bpm, bpmNote: 4, bpmDotted: 0, timeSigNum: 4, timeSigDen: 4, firstBeatOfBar: 0, score, clamped: clamped ? 1 : 0, isConstant: 0, ...beatArrays }));
      engine.addAnalysis(pkg, src, 'tempo', { version: 2, version_minor: 2, index: 0, count: tempoData.length, data: { tempoData, timeUnit_s: 1e-9, sampleRate: 48000, tempoIsConstant: 0 } }, { md5: `md5-tempo-${src}` });
    }
    if (s.chordKey) engine.addAnalysis(pkg, src, 'chord', { version: 1, count: 2, key: s.chordKey, data: [{ chord_complex_pop: 'Am', start: 0, end: 2 }, { chord_complex_pop: 'N', start: 2, end: 3 }] }, { md5: `md5-chord-${src}` });
  }
};
