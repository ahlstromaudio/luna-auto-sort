// Session templates for New Mix: one tagged for Session Prep, two not, and an open session.
// Used by `ua-builder probe --mock tests/fixtures/templates.js`.
globalThis.LunaMockSetup = (engine) => {
  engine.addSession('open1', { name: 'Last Song', tracks: ['t1'] });
  engine.addPackage('tplAlbum', { name: 'Album Mix', template: true, tracks: ['Print'] });
  engine.addPackage('tplBig', { name: 'Big Mix Template', template: true });
  engine.addPackage('tplVox', { name: 'Vocal Comp', template: true });
  engine.addPackage('song1', { name: 'Some Session' });
  engine.packageTags.set('tplAlbum', ['auto-sort']);
};
