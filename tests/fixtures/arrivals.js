globalThis.LunaMockSetup = (engine) => {
  engine.addSession('s', { name: 'Arrivals', tracks: [] });
  const t0 = Date.now();
  globalThis.__t = () => ((Date.now() - t0) / 1000).toFixed(1);
  // Two imports arrive grey at 2 s; "LUNA" recolors one at 4 s and the other at 7 s.
  setTimeout(() => { engine.addTrack('s', 'Kick 2', { name: 'Audio 1', trackType: 'audio', stemFormat: 'mono' }); engine.addTrack('s', 'Vox 9', { name: 'Audio 2', trackType: 'audio', stemFormat: 'mono' });
    engine.setValue('/sessions/s/tracks/Kick 2', 'color', 0xFF808080); engine.setValue('/sessions/s/tracks/Vox 9', 'color', 0xFF808080); }, 2000);
  setTimeout(() => { engine.setValue('/sessions/s/tracks/Kick 2', 'color', 0xFFE04040); engine.setValue('/sessions/s/tracks/Kick 2', 'name', 'Kick'); }, 4000);
  setTimeout(() => { engine.setValue('/sessions/s/tracks/Vox 9', 'color', 0xFF40B040); engine.setValue('/sessions/s/tracks/Vox 9', 'name', 'Lead Vox'); }, 7000);
};
