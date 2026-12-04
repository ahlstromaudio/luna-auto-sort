// A mix template with stems just imported and LUNA's analysis on their files: the package screenshot.
// npx ua-builder probe "http://localhost:8790/" --mock tests/fixtures/screenshot.js --wait "$(tr '\n' ' ' < tests/fixtures/screenshot-wait.js)" --settle 1500 --screenshot screenshot.png --expr 1
globalThis.LunaMockSetup = (engine) => {
  const pkg = 'pkgShot';
  const stems = [
    ['kick', 'Kick', 'Drums', 100, [[100, 5.8]]],
    ['snare', 'Snare', 'Drums', 100, [[100, 5.2]]],
    ['bass', 'Bass DI', 'Bass', 100, [[112.5, 2.0]], ['Gm', 'Cm', 'D7', 'Gm']],
    ['keys', 'Rhodes', 'Electric Piano', 97.9, [[38.0, 1.2]], ['Gm7', 'Cm7', 'D7', 'Gm7']],
    ['gtr', 'Gtr Clean', 'Electric Guitar', 100, [[38.2, 1.1]]],
    ['vox', 'Lead Vocal', 'Vocal', 100, [[99.4, 1.26]]],
    ['bgv', 'BGV Oohs', 'Vocal', 70.2, null],
    ['adlib', 'Adlibs', 'Vocal', 88.1, null],
    ['synth', 'Audio 9', 'Synths', 76.6, null],
  ];
  engine.addSession('mix', { name: 'Ahlstrom - Night Drive (Mix 1)', packageUid: pkg, tracks: stems.map((s) => s[0]) });
  const base = '/sessions/mix';
  const mk = (id, name, parent, color) => {
    engine.addBus('mix', id, { name, busType: 'aux', stemFormat: 'stereo' });
    engine.setValue(`${base}/buses/${id}`, 'folder_mode', 'summing');
    if (color) engine.setValue(`${base}/buses/${id}`, 'color', color);
    engine.rerouteFolderSubtree('mix', [id]);
    if (parent) engine.moveToFolder('mix', [id], parent);
  };
  mk('fDrums', 'DRUM BUS', null, 0xFFD9534F);
  mk('fBass', 'BASS BUS', null, 0xFF8E5BD9);
  mk('fMusic', 'MUSIC BUS', null, 0xFF4090E0);
  mk('fKeys', 'Keys', 'fMusic', 0xFF4AA8E8);
  mk('fGtr', 'Guitars', 'fMusic', 0xFFE8A33D);
  mk('fSynth', 'Synths', 'fMusic', 0xFF3FA9F5);
  mk('fVox', 'VOCALS', null, 0xFF5CB85C);
  mk('fLead', 'LEAD VOX BUS', 'fVox', 0xFF6BCB6B);
  mk('fBgv', 'BGV VOX BUS', 'fVox', 0xFF2BB5A0);
  mk('fAdlib', 'ADLIB VOX BUS', 'fVox', 0xFFC9D43A);
  const classes = ['Bass', 'Drums', 'Acoustic Guitar', 'Electric Guitar', 'Misc', 'Organ', 'Acoustic Piano', 'Electric Piano', 'Strings', 'Synths', 'Vocal', 'Guitar', 'Keys', 'Undefined'];
  const beats = { beats: [0, 600000000], alt_beats0: [], alt_beats1: [], alt_beats2: [] };
  for (const [id, name, label, conf, tempo, chords] of stems) {
    engine.setValue(`${base}/tracks/${id}`, 'name', name);
    engine.setValue(`${base}/tracks/${id}`, 'color', 0xFF99CCB9);
    const clip = engine.finishTake('mix', id, { name });
    const src = `src_${id}_${clip}`;
    engine.setValue(`/workspace/sessions/${pkg}/audio/${src}`, 'origin', 2);
    engine.addAnalysis(pkg, src, 'instrument', { version: 3, version_minor: 2, instrument: label, confidence: conf, classes, classIDIndex: classes.indexOf(label) }, { md5: `md5-i-${src}` });
    if (tempo) {
      const tempoData = tempo.map(([bpm, score]) => ({ bpm, bpmNote: 'quarter', bpmDotted: false, timeSigNum: 4, timeSigDen: 4, firstBeatOfBar: 0, score, clamped: 0, isConstant: 1, ...beats }));
      engine.addAnalysis(pkg, src, 'tempo', { version: 2, version_minor: 2, index: 0, count: tempoData.length, data: { tempoData, timeUnit_s: 1e-9, sampleRate: 48000, tempoIsConstant: 0 } }, { md5: `md5-t-${src}` });
    }
    if (chords) {
      const data = [];
      for (let r = 0; r < 4; r++) chords.forEach((c, i) => data.push({ chord_complex_pop: c, start: (r * 4 + i) * 2.4, end: (r * 4 + i + 1) * 2.4 }));
      engine.addAnalysis(pkg, src, 'chord', { version: 1, count: data.length, data }, { md5: `md5-c-${src}` });
    }
  }
};
