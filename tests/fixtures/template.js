globalThis.LunaMockSetup = (engine) => {
  // A mix template: colored folders already made, plus freshly imported tracks at the root.
  engine.addSession('tpl', { name: 'Mix Template', tracks: ['Kick In', 'Snare Top', 'Bass DI', 'Lead Vox', 'Lead Vox Dbl', 'BGV 1', 'BGV 2', 'Harmony Hi', 'Adlibs', 'Rhodes', 'Audio 12'] });
  const base = '/sessions/tpl';
  const mk = (id, name, parent, color) => {
    engine.addBus('tpl', id, { name, busType: 'aux', stemFormat: 'stereo' });
    engine.setValue(`${base}/buses/${id}`, 'folder_mode', 'summing');
    if (color) engine.setValue(`${base}/buses/${id}`, 'color', color);
    engine.rerouteFolderSubtree('tpl', [id]);
    if (parent) engine.moveToFolder('tpl', [id], parent);
  };
  mk('f1', 'Music'); mk('f2', 'Drums', 'f1', 0xFFD9534F); mk('f3', 'Bass', 'f1', 0xFF8E5BD9);
  mk('f4', 'Vocals', null, 0xFF5CB85C); mk('f5', 'Lead', 'f4', 0xFF6BCB6B); mk('f6', 'BGVs', 'f4', 0xFF2BB5A0); mk('f7', 'Doubles', 'f4', 0xFF3E9E5A); mk('f8', 'Adlibs', 'f4', 0xFFC9D43A);
  // LUNA-style colors on the imports: recognized ones colored, the unknown one grey.
  const c = { 'Kick In': 0xFFE04040, 'Snare Top': 0xFFE04040, 'Bass DI': 0xFF8050D0, 'Lead Vox': 0xFF40B040, 'Lead Vox Dbl': 0xFF40B040, 'BGV 1': 0xFF40B040, 'BGV 2': 0xFF40B040, 'Harmony Hi': 0xFF40B040, Adlibs: 0xFF40B040, Rhodes: 0xFF4090E0, 'Audio 12': 0xFF808080 };
  for (const [id, color] of Object.entries(c)) engine.setValue(`${base}/tracks/${id}`, 'color', color);
};
