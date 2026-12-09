// Runs against Luna.MockEngine: no LUNA needed. `npm test`.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna; // logic.js is a classic script that reads the Luna global
await import('../logic.js');
const logic = globalThis.AddOnLogic;

// Colors standing in for what LUNA's recognition assigns.
const RED = 0xffcc3333;
const PURPLE = 0xff7744cc;
const GREEN = 0xff33aa55;
const PINK = 0xffee66aa;
const GREY = 0xff808080;

async function connected(tracks, colors = {}) {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks });
  for (const [id, color] of Object.entries(colors)) engine.setValue(`/sessions/abc/tracks/${id}`, 'color', color);
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  await session.buses.load();
  return { engine, luna, session };
}

/** Build folders from paths, like a template: ['Vocals', 'Vocals/BGVs', ...]. */
async function folders(engine, session, paths) {
  for (const p of paths) {
    const segs = p.split('/');
    const parent = segs.length > 1 ? logic.resolvePath(session, segs.slice(0, -1).join('/')) : null;
    await session.newFolder({ name: segs.at(-1), ...(parent ? { folderUid: parent.id } : {}) });
  }
  await engine.settled();
}

const contents = (session, path) => session.folderContents(logic.resolvePath(session, path)).map((c) => c.name.value);
const DEFAULT = logic.defaultPreset();

describe('names', () => {
  it.each([
    ['Kick In', 'drums'], ['KickOut_02', 'drums'], ['SnrTop', 'drums'], ['OH L', 'drums'], ['Bass Drum', 'drums'],
    ['Shaker', 'perc'], ['Bass DI', 'bass'], ['808', 'bass'], ['Gtr Amp L', 'guitars'], ['Rhodes', 'keys'],
    ['Pad', 'synths'], ['Cello', 'strings'], ['Lead Vox', 'vocals'], ['BGV 3', 'vocals'], ['Adlibs', 'vocals'],
    ['Oohs', 'vocals'], ['Riser', 'fx'], ['Audio 7', null],
    // Descriptor words (acoustic, electric, amp, stab, chords) only decide when no instrument
    // word does: LUNA test, 2026-12-02, "acoustic piano" went to Guitars, "string stab" to Synths.
    ['test 4 acoustic piano', 'keys'], ['test string stab', 'strings'], ['Electric Piano', 'keys'],
    ['Piano Chords', 'keys'], ['test electric guitar', 'guitars'], ['Acoustic', 'guitars'], ['Elec 2', 'guitars'],
    ['Amp', 'guitars'], ['Synth Stab', 'synths'], ['Stab', 'synths'], ['Chords', 'synths'], ['test organ', 'keys'],
    // Synths named after the instrument (LUNA test, 2026-12-03: "DX7" stayed unsorted).
    ['DX7', 'synths'], ['DX7 Bells', 'synths'], ['Jupiter Pad', 'synths'], ['Serum Lead', 'synths'], ['DX7 Bass', 'bass'],
  ])('%s -> %s', (name, want) => {
    expect(logic.categoryFromName(name)).toBe(want);
  });

  it.each([
    ['Harmony 2', 'harm', true], ['BGVs L', 'bgv', true], ['AdLib 3', 'adlib', true], ['Ad Lib', 'adlib', true],
    ['Vox Dbl', 'dbl', true], ['Charm Vox', 'harm', false], ['Bass', 'bs', false],
  ])('%s has keyword %s: %s', (name, kw, want) => {
    expect(logic.nameHasKeyword(name, kw)).toBe(want);
  });
});

describe('color learning', () => {
  it('learns colors from clear names and skips shared ones', async () => {
    const { session } = await connected(['Kick', 'Snare', 'Bass DI', 'Vox', 'Audio 3', 'Gtr'], { Kick: RED, Snare: RED, 'Bass DI': PURPLE, Vox: GREY, 'Audio 3': GREY, Gtr: GREY });
    const { colorMap, conflicts } = logic.learnColors(session);
    expect(colorMap).toEqual({ [RED >>> 0]: 'drums', [PURPLE >>> 0]: 'bass' });
    expect(conflicts[0].categories.sort()).toEqual(['guitars', 'vocals']);
  });

  it('classifies by learned color when the name says nothing', async () => {
    const { session } = await connected(['Audio 7'], { 'Audio 7': RED });
    const row = logic.rows(session, DEFAULT, { [RED >>> 0]: 'drums' })[0];
    expect(row).toMatchObject({ category: 'drums', via: 'color', dest: 'Drums' });
  });
});

describe('default preset', () => {
  it('splits vocals into sub-folders, creating the nested folders', async () => {
    const { engine, session } = await connected(['Lead Vox', 'Vox Dbl', 'BGV 1', 'BGV 2', 'Harmony Hi', 'Adlibs', 'Kick', 'Audio 9']);
    const plan = logic.plan(session, DEFAULT);
    expect(Object.fromEntries(plan.map((r) => [r.name, r.dest]))).toEqual({
      'Lead Vox': 'Vocals', 'Vox Dbl': 'Vocals/Doubles', 'BGV 1': 'Vocals/BGVs', 'BGV 2': 'Vocals/BGVs',
      'Harmony Hi': 'Vocals/Harmonies', Adlibs: 'Vocals/Adlibs', Kick: 'Drums',
    });
    engine.transactions.length = 0;
    const { moved, created } = await logic.apply(session, plan);
    await engine.settled();
    expect(moved).toBe(7);
    expect(created).toEqual(['Vocals', 'Vocals/Doubles', 'Vocals/BGVs', 'Vocals/Harmonies', 'Vocals/Adlibs', 'Drums']);
    expect(engine.transactions).toEqual(['begin', 'commit']); // all moves, one undo step
    expect(contents(session, 'Vocals/BGVs')).toEqual(['BGV 1', 'BGV 2']);
    expect(contents(session, 'Vocals')).toContain('Lead Vox');
    expect(contents(session, 'Vocals')).toContain('Doubles');
    expect(logic.plan(session, DEFAULT, {}, { includeFoldered: true })).toEqual([]); // idempotent
  });
});

describe('template presets', () => {
  const TEMPLATE = ['Music', 'Music/Drums', 'Music/Drums/Kick', 'Music/Bass', 'Vocals', 'Vocals/Lead', 'Vocals/BGVs', 'Vocals/Doubles', 'Print'];

  it('builds rules from a template session\'s folders', async () => {
    const { engine, session } = await connected([]);
    await folders(engine, session, TEMPLATE);
    const { preset, unmatched } = logic.presetFromSession(session, 'Mix Template');
    const summary = preset.rules.map((r) => `${r.category}${r.keywords ? '+' + r.keywords.split(',')[0] : ''} -> ${r.dest}`);
    // Specific (keyword) rules first in a fixed order, Lead last; then one plain rule per category.
    expect(summary.slice(0, 4)).toEqual([
      'vocals+bgv -> Vocals/BGVs',
      'vocals+dbl -> Vocals/Doubles',
      'vocals+lead -> Vocals/Lead',
      'drums+kick -> Music/Drums/Kick',
    ]);
    expect(summary.slice(4).sort()).toEqual(['bass -> Music/Bass', 'drums -> Music/Drums', 'vocals -> Vocals']);
    expect(preset.createMissing).toBe(false);
    expect(unmatched).toEqual(['Music', 'Print']);
  });

  it('sends plainly named vocals to the lead folder when the template has no Vocals folder', async () => {
    // Connor's template (2026-12-03): four vocal buses side by side, no "Vocals" parent.
    // Before the catch-all, "test 6 vocal 1" matched no rule and stayed unsorted.
    const { engine, session } = await connected(['test 6 vocal 1', 'test 6 vocal 2', 'BGV 1', 'Vox Dbl', 'Adlib Hey']);
    await folders(engine, session, ['LEAD VOX BUS', 'DBL VOX BUS', 'BGV VOX BUS', 'ADLIB VOX BUS', 'DRUM BUS']);
    const { preset } = logic.presetFromSession(session, 'Ahlstrom');
    expect(preset.rules.filter((r) => r.category === 'vocals' && !r.keywords).map((r) => r.dest)).toEqual(['LEAD VOX BUS']);
    const dest = Object.fromEntries(logic.plan(session, preset).map((r) => [r.name, r.dest]));
    expect(dest).toEqual({ 'test 6 vocal 1': 'LEAD VOX BUS', 'test 6 vocal 2': 'LEAD VOX BUS', 'BGV 1': 'BGV VOX BUS', 'Vox Dbl': 'DBL VOX BUS', 'Adlib Hey': 'ADLIB VOX BUS' });
  });

  it('files new tracks into the existing template folders without creating any', async () => {
    const { engine, session } = await connected(['Kick In', 'Snare', 'Bass DI', 'Lead Vox', 'Lead Vox Dbl', 'BGV 1', 'Shaker']);
    await folders(engine, session, TEMPLATE);
    const preset = logic.presetFromSession(session).preset;
    const foldersBefore = session.folders.length;
    const plan = logic.plan(session, preset);
    expect(Object.fromEntries(plan.map((r) => [r.name, r.dest]))).toEqual({
      'Kick In': 'Music/Drums/Kick', Snare: 'Music/Drums', 'Bass DI': 'Music/Bass', 'Lead Vox': 'Vocals/Lead',
      'Lead Vox Dbl': 'Vocals/Doubles', 'BGV 1': 'Vocals/BGVs',
    });
    // Shaker has no rule in this template, so it stays put.
    expect(logic.rows(session, preset).find((r) => r.name === 'Shaker').dest).toBeNull();
    const { created } = await logic.apply(session, plan);
    await engine.settled();
    expect(created).toEqual([]);
    expect(session.folders.length).toBe(foldersBefore);
    expect(contents(session, 'Music/Drums/Kick')).toEqual(['Kick In']);
    expect(contents(session, 'Vocals/BGVs')).toEqual(['BGV 1']);
  });

  it('reports a missing destination instead of creating it', async () => {
    const { session } = await connected(['Rhodes']);
    const preset = logic.normalizePreset({ name: 'T', createMissing: false, rules: [{ category: 'keys', dest: 'Music/Keys' }] });
    const row = logic.rows(session, preset)[0];
    expect(logic.rowStatus(row, preset)).toBe('missing');
    expect(logic.plan(session, preset)).toEqual([]);
  });

  it('appends after tracks already in a template folder', async () => {
    const { engine, session } = await connected(['Lead Vox', 'Vox 2']);
    await folders(engine, session, ['Vocals']);
    await session.moveToFolder(['Lead Vox'], logic.resolvePath(session, 'Vocals'));
    await engine.settled();
    await logic.apply(session, logic.plan(session, DEFAULT));
    await engine.settled();
    expect(contents(session, 'Vocals')).toEqual(['Lead Vox', 'Vox 2']);
  });

  it('finds a single folder name nested anywhere', async () => {
    const { engine, session } = await connected(['Kick']);
    await folders(engine, session, ['Music', 'Music/Drums']);
    const row = logic.rows(session, DEFAULT)[0];
    expect(row).toMatchObject({ dest: 'Drums', destExists: true });
    await logic.apply(session, logic.plan(session, DEFAULT));
    await engine.settled();
    expect(contents(session, 'Music/Drums')).toEqual(['Kick']);
  });
});

describe('rules', () => {
  it('needs every condition it sets: color + keyword', async () => {
    const { session } = await connected(['Vox Dbl', 'Gtr Dbl', 'Vox 3'], { 'Vox Dbl': PINK, 'Vox 3': PINK, 'Gtr Dbl': RED });
    const preset = logic.normalizePreset({
      name: 'T', rules: [
        { color: PINK, keywords: 'dbl', dest: 'Vocals/Doubles' },
        { category: 'guitars', keywords: 'dbl', dest: 'Guitars/Doubles' },
        { color: PINK, dest: 'Vocals' },
      ],
    });
    const dest = Object.fromEntries(logic.rows(session, preset).map((r) => [r.name, r.dest]));
    expect(dest).toEqual({ 'Vox Dbl': 'Vocals/Doubles', 'Gtr Dbl': 'Guitars/Doubles', 'Vox 3': 'Vocals' });
  });

  it('first matching rule wins and empty rules never match', async () => {
    const { session } = await connected(['BGV 1']);
    const preset = logic.normalizePreset({ name: 'T', rules: [{ dest: 'Anything' }, { category: 'vocals', dest: 'Vocals' }, { keywords: 'bgv', dest: 'BGVs' }] });
    expect(logic.rows(session, preset)[0]).toMatchObject({ dest: 'Vocals', rule: 1 });
  });

  it('a hand-picked destination overrides the rules and moves foldered tracks', async () => {
    const { engine, session } = await connected(['Vox']);
    await folders(engine, session, ['Vocals', 'Vocals/Lead', 'Old']);
    await session.moveToFolder(['Vox'], logic.resolvePath(session, 'Old'));
    await engine.settled();
    expect(logic.plan(session, DEFAULT)).toEqual([]); // in another folder: kept
    const plan = logic.plan(session, DEFAULT, {}, { overrides: { Vox: 'Vocals/Lead' } });
    expect(plan[0]).toMatchObject({ dest: 'Vocals/Lead', manual: true });
    await logic.apply(session, plan);
    await engine.settled();
    expect(contents(session, 'Vocals/Lead')).toEqual(['Vox']);
  });
});

describe('session memory', () => {
  it('remembers the preset inside the session', async () => {
    const { session } = await connected(['Kick']);
    expect(await logic.rememberedPreset(session)).toBeNull();
    await logic.rememberPreset(session, 'Mix Template');
    expect(await logic.rememberedPreset(session)).toBe('Mix Template');
    await logic.rememberPreset(session, 'Default');
    expect(await logic.rememberedPreset(session)).toBe('Default');
  });
});

describe('colors follow folders', () => {
  it('a sort gives each moved track its folder color, in the same undo step', async () => {
    const { engine, session } = await connected(['Lead Vox', 'Vox Dbl', 'BGV 1', 'Kick']);
    engine.transactions.length = 0;
    const { recolored } = await logic.apply(session, logic.plan(session, DEFAULT));
    await engine.settled();
    expect(recolored).toBe(4);
    const color = (n) => session.tracks.byId(n).color.value >>> 0;
    expect(color('Lead Vox')).toBe(logic.colorForFolderName('Vocals') >>> 0);
    expect(color('Vox Dbl')).toBe(logic.colorForFolderName('Doubles') >>> 0);
    expect(color('BGV 1')).toBe(logic.colorForFolderName('BGVs') >>> 0);
    expect(color('Kick')).toBe(logic.colorForFolderName('Drums') >>> 0);
    expect(new Set([color('Lead Vox'), color('Vox Dbl'), color('BGV 1')]).size).toBe(3);
    // Folder creation steps come first, then one transaction for all moves and recolors.
    expect(engine.transactions.filter((t) => t === 'begin')).toHaveLength(1);
  });

  it('uses the template folder\'s own color', async () => {
    const { engine, session } = await connected(['BGV 1']);
    await folders(engine, session, ['Vocals', 'Vocals/BGVs']);
    await logic.resolvePath(session, 'Vocals/BGVs').color.set(PINK);
    await engine.settled();
    await logic.apply(session, logic.plan(session, logic.presetFromSession(session).preset));
    await engine.settled();
    expect(session.tracks.byId('BGV 1').color.value >>> 0).toBe(PINK >>> 0);
  });

  it('can leave track colors alone', async () => {
    const { engine, session } = await connected(['Kick'], { Kick: RED });
    await logic.apply(session, logic.plan(session, DEFAULT), { colorTracks: false });
    await engine.settled();
    expect(session.tracks.byId('Kick').color.value >>> 0).toBe(RED >>> 0);
  });

  it('matchFolderColors recolors tracks already in folders', async () => {
    const { engine, session } = await connected(['Kick', 'Snare'], { Kick: RED, Snare: RED });
    await folders(engine, session, ['Drums']);
    const drums = logic.resolvePath(session, 'Drums');
    await drums.color.set(PURPLE);
    await session.moveToFolder(['Kick', 'Snare'], drums);
    await engine.settled();
    expect(await logic.matchFolderColors(session)).toEqual(['Kick', 'Snare']);
    await engine.settled();
    expect(session.tracks.byId('Snare').color.value >>> 0).toBe(PURPLE >>> 0);
  });
});

describe('saved categories', () => {
  it('a saved category beats color and name, and survives in the session', async () => {
    const { session } = await connected(['Audio 1', 'Kick'], { 'Audio 1': RED });
    await logic.saveCategories(session, { 'Audio 1': 'keys', Kick: 'perc' });
    const saved = await logic.loadSavedCategories(session);
    expect(saved).toEqual({ 'Audio 1': 'keys', Kick: 'perc' });
    const rows = logic.rows(session, DEFAULT, { [RED >>> 0]: 'drums' }, { categories: saved });
    expect(rows.map((r) => [r.name, r.category, r.via, r.dest])).toEqual([['Audio 1', 'keys', 'saved', 'Keys'], ['Kick', 'perc', 'saved', 'Perc']]);
    await logic.saveCategories(session, { Kick: null, 'Audio 1': 'synths' });
    expect(await logic.loadSavedCategories(session)).toEqual({ 'Audio 1': 'synths' });
  });

  it('learning skips tracks the add-on recolored', async () => {
    const { session } = await connected(['Kick', 'BGV'], { Kick: RED, BGV: PINK });
    const { colorMap } = logic.learnColors(session, {}, { skip: { BGV: 'vocals' } });
    expect(colorMap).toEqual({ [RED >>> 0]: 'drums' });
  });

  it('category color prefers the learned LUNA color', () => {
    expect(logic.categoryColor('drums', { [RED >>> 0]: 'drums' })).toBe(RED >>> 0);
    expect(logic.categoryColor('drums', {})).toBe(logic.category('drums').color);
  });
});

describe('grouped table', () => {
  it('groups rows by where they will land, folders in session order, unsorted last', async () => {
    const { engine, session } = await connected(['Rhodes', 'Kick', 'BGV 1', 'Audio 3', 'Snare', 'Lead Vox']);
    await folders(engine, session, ['Drums', 'Vocals', 'Vocals/BGVs']);
    const preset = logic.presetFromSession(session).preset;
    const rows = logic.rows(session, preset);
    const groups = logic.groupRows(session, rows, preset).map((g) => [g.path, g.rows.map((r) => r.name)]);
    expect(groups).toEqual([
      ['Drums', ['Kick', 'Snare']],
      ['Vocals', ['Lead Vox']],
      ['Vocals/BGVs', ['BGV 1']],
      [null, ['Rhodes', 'Audio 3']],
    ]);
  });

  it('a row moves to its new group when its destination changes', async () => {
    const { engine, session } = await connected(['Kick', 'Vox']);
    await folders(engine, session, ['Drums', 'Vocals']);
    const preset = logic.presetFromSession(session).preset;
    const rows = logic.rows(session, preset, {}, { overrides: { Vox: 'Drums' } });
    expect(logic.groupRows(session, rows, preset).map((g) => [g.path, g.rows.map((r) => r.name)])).toEqual([['Drums', ['Kick', 'Vox']]]);
  });

  it('shows folders a sort will create', async () => {
    const { session } = await connected(['BGV 1']);
    const groups = logic.groupRows(session, logic.rows(session, DEFAULT), DEFAULT);
    expect(groups.map((g) => [g.path, g.folder, logic.hex(g.color)])).toEqual([['Vocals/BGVs', null, logic.hex(logic.colorForFolderName('BGVs'))]]);
  });
});

describe("LUNA's instrument detection", () => {
  const labeled = async (tracks, labels = {}, colors = {}) => {
    const c = await connected(tracks, colors);
    for (const [id, label] of Object.entries(labels)) c.engine.setValue(`/sessions/abc/tracks/${id}`, 'instrument_determined', label);
    await c.engine.settled();
    await c.luna.settled();
    return c;
  };
  const byName = (rows) => Object.fromEntries(rows.map((r) => [r.name, r]));

  it("maps LUNA's 14 classes, case-insensitively, with user overrides", () => {
    expect(logic.instrumentCategory('Electric Guitar')).toEqual({ category: 'guitars', known: true });
    expect(logic.instrumentCategory('acoustic piano')).toEqual({ category: 'keys', known: true });
    expect(logic.instrumentCategory('Vocal')).toEqual({ category: 'vocals', known: true });
    expect(logic.instrumentCategory('Misc')).toEqual({ category: null, known: true });
    expect(logic.instrumentCategory('Undefined')).toEqual({ category: null, known: true });
    expect(logic.instrumentCategory('Theremin')).toEqual({ category: null, known: false });
    expect(logic.instrumentCategory(null)).toEqual({ category: null, known: false });
    expect(logic.instrumentCategory('Misc', { misc: 'fx' })).toEqual({ category: 'fx', known: true });
    expect(logic.instrumentCategory('Vocal', { vocal: '' })).toEqual({ category: null, known: true });
    const classes = ['Bass', 'Drums', 'Acoustic Guitar', 'Electric Guitar', 'Misc', 'Organ', 'Acoustic Piano', 'Electric Piano', 'Strings', 'Synths', 'Vocal', 'Guitar', 'Keys', 'Undefined'];
    for (const c of classes) expect(logic.instrumentCategory(c).known).toBe(true);
  });

  it('a clear name wins over LUNA, and the row shows what LUNA thinks', async () => {
    // LUNA's real mistakes from 2026-12-02: synth -> Vocal, string stab -> Vocal, strings -> Keys.
    const { session } = await labeled(['synth 2', 'string stab', 'Strings', 'Audio 12'], { 'synth 2': 'Vocal', 'string stab': 'Vocal', Strings: 'Keys', 'Audio 12': 'Electric Guitar' });
    const r = byName(logic.rows(session, DEFAULT));
    expect(r['synth 2']).toMatchObject({ category: 'synths', via: 'name', hint: { category: 'vocals', label: 'Vocal' } });
    expect(r['string stab']).toMatchObject({ category: 'strings', via: 'name', hint: { category: 'vocals' } });
    expect(r.Strings).toMatchObject({ category: 'strings', via: 'name', hint: { category: 'keys', label: 'Keys' } });
    expect(r['Audio 12']).toMatchObject({ category: 'guitars', via: 'luna', hint: null, lunaLabel: 'Electric Guitar' });
  });

  it('LUNA beats a learned color and a descriptor-only name', async () => {
    const { session } = await labeled(['Audio 7', 'Acoustic', 'Kick'], { 'Audio 7': 'Bass', Acoustic: 'Acoustic Piano' }, { 'Audio 7': RED, Kick: PURPLE });
    const r = byName(logic.rows(session, DEFAULT, { [RED >>> 0]: 'drums', [PURPLE >>> 0]: 'bass' }));
    expect(r['Audio 7']).toMatchObject({ category: 'bass', via: 'luna' });
    expect(r.Acoustic).toMatchObject({ category: 'keys', via: 'luna', hint: null });
    expect(r.Kick).toMatchObject({ category: 'drums', via: 'name', hint: null }); // a clear name beats a color too
  });

  it("uses the file's analysis when the track has no label, above the confidence floor", async () => {
    const { session } = await labeled(['Audio 3', 'Audio 4', 'Audio 5']);
    const analysis = { 'Audio 3': { instrument: 'Acoustic Piano', confidence: 60 }, 'Audio 4': { instrument: 'Drums', confidence: 40 }, 'Audio 5': { instrument: 'Misc', confidence: 90 } };
    const r = byName(logic.rows(session, DEFAULT, {}, { analysis, minConfidence: 50 }));
    expect(r['Audio 3']).toMatchObject({ category: 'keys', via: 'analysis', lunaLabel: 'Acoustic Piano' });
    expect(r['Audio 4']).toMatchObject({ category: null, via: null }); // below 50
    expect(r['Audio 5']).toMatchObject({ category: null, via: null });
  });

  it('a saved category beats everything and shows no hint', async () => {
    const { session } = await labeled(['synth 2'], { 'synth 2': 'Vocal' });
    const [row] = logic.rows(session, DEFAULT, {}, { categories: { 'synth 2': 'fx' } });
    expect(row).toMatchObject({ category: 'fx', via: 'saved', hint: null });
  });

  it('labels Session Prep does not know fall through, and are listed', async () => {
    const { session } = await labeled(['Audio 1', 'Vox'], { 'Audio 1': 'Theremin', Vox: 'Vocal' });
    const r = byName(logic.rows(session, DEFAULT));
    expect(r['Audio 1']).toMatchObject({ category: null, lunaLabel: 'Theremin', lunaKnown: false });
    expect(logic.unknownLabels(logic.rows(session, DEFAULT))).toEqual(['Theremin']);
    const mapped = byName(logic.rows(session, DEFAULT, {}, { instrumentMap: { theremin: 'synths' } }));
    expect(mapped['Audio 1']).toMatchObject({ category: 'synths', via: 'luna' });
  });

  it("LUNA's label picks a sub-folder when it agrees with the category", async () => {
    const { engine, session } = await labeled(['Audio 4', 'Gtr 2', 'Piano'], { 'Audio 4': 'Acoustic Guitar', 'Gtr 2': 'Electric Guitar', Piano: 'Acoustic Piano' });
    await folders(engine, session, ['Guitars', 'Guitars/Acoustic', 'Guitars/Electric', 'Keys']);
    const preset = logic.presetFromSession(session).preset;
    const r = byName(logic.rows(session, preset));
    expect(r['Audio 4'].destPath).toBe('Guitars/Acoustic');
    expect(r['Gtr 2'].destPath).toBe('Guitars/Electric');
    expect(r.Piano.destPath).toBe('Keys'); // "Acoustic" in LUNA's label doesn't make a piano a guitar
  });

  it('learns colors from what LUNA labeled, not from names', async () => {
    // LUNA colors a track by its own detection, so its label is what the color means.
    const { session } = await labeled(['Audio 1', 'synth 2', 'Loop'], { 'Audio 1': 'Drums', 'synth 2': 'Vocal' }, { 'Audio 1': RED, 'synth 2': PINK, Loop: RED });
    const { colorMap } = logic.learnColors(session);
    expect(colorMap).toEqual({ [RED >>> 0]: 'drums', [PINK >>> 0]: 'vocals' });
  });
});

describe('waiting for detection', () => {
  it('a track marked detected (LUNA label or file analysis) needs no color change', () => {
    const d = logic.createDetector({ quietMs: 3000, maxMs: 20000 });
    d.added('a', GREY, 0);
    d.added('b', GREY, 0, {}, { detected: true });
    expect(d.status(3000)).toMatchObject({ total: 2, detected: 1, ready: false });
    d.detected('a', 3500);
    expect(d.status(6500)).toMatchObject({ detected: 2, ready: true });
  });

  it('with colorChange off, a recolor alone is not detection', () => {
    const d = logic.createDetector({ quietMs: 1000, maxMs: 20000, colorChange: false });
    d.added('a', GREY, 0);
    d.changed('a', RED, 100);
    expect(d.status(5000)).toMatchObject({ detected: 0, ready: false });
  });

  it('waits for every new track to be recolored, then for quiet', () => {
    const d = logic.createDetector({ quietMs: 3000, maxMs: 20000 });
    d.added('a', GREY, 0);
    d.added('b', GREY, 100);
    expect(d.status(4000)).toMatchObject({ total: 2, detected: 0, ready: false });
    d.changed('a', RED, 4000);
    d.changed('b', PURPLE, 5000);
    expect(d.status(6000).ready).toBe(false); // only 1 s quiet
    expect(d.status(8000)).toMatchObject({ detected: 2, ready: true });
  });

  it('counts a known LUNA color on arrival as detected', () => {
    const d = logic.createDetector({ quietMs: 3000 });
    d.added('a', RED, 0, { [RED >>> 0]: 'drums' });
    expect(d.status(3000).ready).toBe(true);
  });

  it('gives up waiting on an unrecognized track after maxMs', () => {
    const d = logic.createDetector({ quietMs: 3000, maxMs: 20000 });
    d.added('a', GREY, 0);
    expect(d.status(10000).ready).toBe(false);
    expect(d.status(20000)).toMatchObject({ ready: true, timedOut: true });
  });

  it('renames and other activity restart the quiet period', () => {
    const d = logic.createDetector({ quietMs: 3000 });
    d.added('a', RED, 0, { [RED >>> 0]: 'drums' });
    d.activity(2500);
    expect(d.status(4000).ready).toBe(false);
    expect(d.status(5500).ready).toBe(true);
  });
});

describe('teaching colors from corrections', () => {
  it('teaches a color only no other instrument wears', async () => {
    const { session } = await connected(['Audio 1', 'Kick', 'Audio 2', 'Pad'], { 'Audio 1': GREY, Kick: GREY, 'Audio 2': PINK, Pad: RED });
    expect(logic.teachableColors(session, ['Audio 1'], 'keys')).toEqual([]); // Kick is also grey
    expect(logic.teachableColors(session, ['Audio 2'], 'keys')).toEqual([String(PINK >>> 0)]);
    expect(logic.teachableColors(session, ['Pad'], 'synths', { [RED >>> 0]: 'drums' })).toEqual([]); // already learned
    expect(logic.teachableColors(session, ['Audio 2'], 'keys', {}, { 'Audio 2': 'keys' })).toEqual([]); // recolored by the add-on
  });
});

describe('deepest folder wins', () => {
  it('a deeper destination beats a higher rule', async () => {
    const { session } = await connected(['BGV 1', 'Lead Vox']);
    const preset = logic.normalizePreset({ name: 'T', rules: [{ category: 'vocals', dest: 'Vocals' }, { keywords: 'bgv', dest: 'Vocals/BGVs' }] });
    expect(logic.rows(session, preset).map((r) => r.dest)).toEqual(['Vocals/BGVs', 'Vocals']);
    expect(logic.rows(session, { ...preset, order: 'top' }).map((r) => r.dest)).toEqual(['Vocals', 'Vocals']);
  });

  it('measures depth by where the folder really is', async () => {
    const { engine, session } = await connected(['BGV 1']);
    await folders(engine, session, ['Music', 'Music/Vocals', 'Music/Vocals/BGVs', 'Vox']);
    // "BGVs" is found at Music/Vocals/BGVs (depth 3), deeper than "Vox".
    const preset = logic.normalizePreset({ name: 'T', rules: [{ category: 'vocals', dest: 'Vox' }, { keywords: 'bgv', dest: 'BGVs' }] });
    expect(logic.rows(session, preset)[0]).toMatchObject({ dest: 'BGVs', destPath: 'Music/Vocals/BGVs' });
  });

  it('at equal depth, more conditions win', async () => {
    const { session } = await connected(['Vox Dbl']);
    const preset = logic.normalizePreset({ name: 'T', rules: [{ category: 'vocals', dest: 'Vox' }, { category: 'vocals', keywords: 'dbl', dest: 'Dbls' }] });
    expect(logic.rows(session, preset)[0].dest).toBe('Dbls');
  });

  it('tracksInFolder includes sub-folders', async () => {
    const { engine, session } = await connected(['Lead', 'BGV 1', 'Kick']);
    await folders(engine, session, ['Vocals', 'Vocals/BGVs', 'Drums']);
    await session.moveToFolder(['Lead'], logic.resolvePath(session, 'Vocals'));
    await session.moveToFolder(['BGV 1'], logic.resolvePath(session, 'Vocals/BGVs'));
    await session.moveToFolder(['Kick'], logic.resolvePath(session, 'Drums'));
    await engine.settled();
    expect(logic.tracksInFolder(session, 'Vocals').sort()).toEqual(['BGV 1', 'Lead']);
    expect(logic.tracksInFolder(session, 'Vocals/BGVs')).toEqual(['BGV 1']);
  });
});

describe('name cleanup', () => {
  const c = (name, ctx) => logic.cleanName(name, ctx);
  it('strips file extensions, track numbers, bounce words, the song and artist, and tempo', () => {
    expect(c('03_MySong_Lead Vox_BOUNCE.wav', { song: 'My Song' })).toBe('Lead Vox');
    expect(c('test 6 vocal 1', { song: 'test 6' })).toBe('Vocal 1');
    expect(c('Maris - Lights - BGV 2', { artist: 'Maris', song: 'Lights' })).toBe('BGV 2');
    expect(c('12 Kick In 120bpm')).toBe('Kick In');
    expect(c('(07) Snare Top - Stem')).toBe('Snare Top');
    expect(c('Gtr L Print', { words: ['print'] })).toBe('Gtr L');
  });
  it('fixes all capitals or all lower case, keeping acronyms', () => {
    expect(c('LEAD VOX DBL')).toBe('Lead VOX DBL');
    expect(c('bgv harmony hi')).toBe('BGV Harmony Hi');
    expect(c('oh l')).toBe('OH L');
    expect(c('Rhodes McCartney')).toBe('Rhodes McCartney'); // mixed case is left alone
  });
  it('keeps the name when nothing would be left, and leaves clean names alone', () => {
    expect(c('Audio 6')).toBe('Audio 6');
    expect(c('Lights', { song: 'Lights' })).toBe('Lights');
    expect(c('Lead Vox')).toBe('Lead Vox');
    expect(c('Kick 2')).toBe('Kick 2'); // a number at the end is part of the name
  });

  it('lists the changes for the given tracks and renames them as LUNA does', async () => {
    const { engine, session } = await connected(['t1', 't2', 't3']);
    const names = { t1: '01_Song_Kick.wav', t2: 'Lead Vox', t3: 'BASS DI' };
    for (const [id, n] of Object.entries(names)) engine.setValue(`/sessions/abc/tracks/${id}`, 'name', n);
    await engine.settled();
    const changes = logic.nameChanges(session, null, { song: 'Song' });
    expect(changes).toEqual([{ id: 't1', from: '01_Song_Kick.wav', to: 'Kick' }, { id: 't3', from: 'BASS DI', to: 'Bass DI' }]);
    expect(logic.nameChanges(session, ['t2', 't3']).map((x) => x.id)).toEqual(['t3']);
    expect(await logic.renameTracks(session, changes)).toBe(2);
    await engine.settled();
    expect(session.tracks.items.map((t) => t.name.value)).toEqual(['Kick', 'Lead Vox', 'Bass DI']);
    // Marked as the user's name, so a preset loaded later keeps it.
    expect(engine.requests.filter((r) => r.verb === 'set' && /name_modified/.test(JSON.stringify(r)))).toHaveLength(2);
  });
});

describe('a group per folder', () => {
  it('makes a group named after each folder that got tracks, or adds to one already there', async () => {
    const { engine, session } = await connected(['kick', 'snare', 'bass', 'vox', 'shaker']);
    for (const [id, n] of Object.entries({ kick: 'Kick', snare: 'Snare', bass: 'Bass DI', vox: 'Lead Vox', shaker: 'Shaker' })) engine.setValue(`/sessions/abc/tracks/${id}`, 'name', n);
    await engine.settled();
    await folders(engine, session, ['Drums', 'Bass', 'Vocals', 'Keys']);
    await session.groups.load();
    // A Bass group already holds the bass track.
    await session.groups.add({ name: 'Bass', attributes: ['mix'], members: ['bass'] });
    const preset = logic.normalizePreset({ name: 'T', createMissing: false, rules: [{ category: 'drums', dest: 'Drums' }, { category: 'bass', dest: 'Bass' }, { category: 'vocals', dest: 'Vocals' }] });
    const plan = logic.plan(session, preset);
    await logic.apply(session, plan);
    await engine.settled();
    const r = await logic.groupFolders(session, plan, { attributes: ['mix', 'edit'] });
    expect(r).toEqual({ made: ['Drums', 'Vocals'], updated: [], left: [] }); // Bass already had its track
    await engine.settled();
    await session.groups.load();
    const g = Object.fromEntries(session.groups.items.map((x) => [x.name.value, [...(x.members.value ?? [])].sort()]));
    expect(g).toEqual({ Bass: ['bass'], Drums: ['kick', 'snare'], Vocals: ['vox'] });
    expect(session.groups.items.find((x) => x.name.value === 'Drums').attributes.value).toEqual(['edit', 'mix']);
    // Sorting more into Drums later adds to its group.
    engine.addTrack('abc', 'hat', { name: 'Kick 2' });
    await engine.settled();
    await session.tracks.membersReady();
    const plan2 = logic.plan(session, preset).filter((x) => x.id === 'hat');
    expect(plan2).toHaveLength(1);
    await logic.apply(session, plan2);
    await engine.settled();
    expect(await logic.groupFolders(session, plan2)).toEqual({ made: [], updated: ['Drums'], left: [] });
  });

  it("takes a track moved to another folder out of its old folder's group, and leaves the user's own groups alone", async () => {
    const { engine, session } = await connected(['dd', 'bgv']);
    engine.setValue('/sessions/abc/tracks/dd', 'name', 'Little Diddys');
    engine.setValue('/sessions/abc/tracks/bgv', 'name', 'BGV 1');
    await engine.settled();
    await folders(engine, session, ['Vocals', 'Vocals/Adlibs', 'Vocals/BGVs']);
    await session.groups.load();
    // The first sort put the stem in Adlibs and grouped it there; the user also has a group of their own.
    await session.moveToFolder(['dd'], logic.resolvePath(session, 'Vocals/Adlibs'));
    await session.groups.add({ name: 'Adlibs', attributes: ['mix'], members: ['dd'] });
    await session.groups.add({ name: 'All Vox', attributes: ['mix'], members: ['dd', 'bgv'] });
    await engine.settled();
    // The user picks BGVs for it and sorts again.
    const preset = logic.normalizePreset({ name: 'T', rules: [{ category: 'vocals', keywords: 'bgv', dest: 'Vocals/BGVs' }] });
    const plan = logic.plan(session, preset, {}, { overrides: { dd: 'Vocals/BGVs' } });
    expect(plan.map((r) => [r.id, r.dest]).sort()).toEqual([['bgv', 'Vocals/BGVs'], ['dd', 'Vocals/BGVs']]);
    await logic.apply(session, plan);
    await engine.settled();
    expect(await logic.groupFolders(session, plan)).toEqual({ made: ['BGVs'], updated: [], left: ['Adlibs'] });
    await engine.settled();
    await session.groups.load();
    const g = Object.fromEntries(session.groups.items.map((x) => [x.name.value, [...(x.members.value ?? [])].sort()]));
    expect(g).toEqual({ Adlibs: [], BGVs: ['bgv', 'dd'], 'All Vox': ['bgv', 'dd'] });
  });
});

describe('explainError', () => {
  const L = globalThis.AddOnLogic;
  const err = (code) => Object.assign(new Error(`post /workspace/import_file: ${code}`), { code });
  it("turns LUNA's write errors into words, keeping the code", () => {
    expect(L.explainError(err('uasrv.filesystem_error'))).toMatch(/^LUNA couldn't copy the file into the session folder\. Check there's free space.*\(LUNA: uasrv\.filesystem_error\)$/);
    expect(L.explainError(err('uasrv.missing_field'))).toMatch(/out of disk space.*uasrv\.missing_field/);
    expect(L.explainError(err('uasrv.invalid_property'), 'save')).toMatch(/refused to save.*File > Save.*uasrv\.invalid_property/);
    expect(L.explainError(err('uasrv.filesystem_error'), 'save')).toMatch(/couldn't write the session to disk/);
    // The code is found in the message when the error carries none.
    expect(L.explainError(new Error('post /x: uasrv.filesystem_error'))).toMatch(/LUNA: uasrv\.filesystem_error/);
    expect(L.explainError(new Error('something else'))).toBe('something else');
  });
});

describe('track order inside folders', () => {
  const ORDER = logic.parseTrackOrder(logic.TRACK_ORDER_TEXT);

  it('reads the order text, by category id or folder name', () => {
    expect(Object.keys(ORDER)).toEqual(['drums', 'perc', 'bass', 'guitars', 'keys', 'synths', 'strings', 'vocals', 'fx']);
    expect(logic.parseTrackOrder('vocals: lead/LV, BGV\nNope: x\nDrums:')).toEqual({ vocals: [['lead', 'lv'], ['bgv']], drums: [] });
    expect(logic.trackOrderProblems('Vocals: lead\nNope: x\n\njust words')).toEqual(['Nope: x', 'just words']);
  });

  it.each([
    ['Kick In', 'drums', 0], ['BD', 'drums', 0], ['SnrTop', 'drums', 1], ['Overheads', 'drums', 5], ['OH L', 'drums', 5],
    ['Audio 3', 'drums', 12], ['Bass DI', 'bass', 0], ['Bass Dist', 'bass', 4], ['Lead Vox', 'vocals', 0], ['Vox Dbl', 'vocals', 1],
    ['Ad Lib 2', 'vocals', 5], ['Anything', null, 0],
  ])('%s (%s) -> slot %i', (name, cat, want) => {
    expect(logic.orderRank(name, cat, ORDER)).toBe(want);
  });

  it('orders by category, slot, then natural name order', () => {
    const rows = ['Room', 'Tom 10', 'Snare Btm', 'Kick Out', 'Tom 2', 'Kick In', 'Snare Top', 'OH L', 'HH', 'Shaker']
      .map((name) => ({ name, category: name === 'Shaker' ? 'perc' : 'drums' }));
    expect(logic.orderRows(rows, ORDER).map((r) => r.name)).toEqual(['Kick In', 'Kick Out', 'Snare Btm', 'Snare Top', 'HH', 'Tom 2', 'Tom 10', 'OH L', 'Room', 'Shaker']);
    expect(logic.orderRows(rows, {}).map((r) => r.name).slice(0, 3)).toEqual(['HH', 'Kick In', 'Kick Out']); // no order: names only
  });

  it('a sort places moved tracks in that order, after what the folder already holds, in one undo step', async () => {
    const engine = new Luna.MockEngine({ holdBatchPushes: true });
    const names = ['Room', 'Tom 10', 'Snare', 'Kick Out', 'Tom 2', 'Kick In', 'OH', 'Lead Vox', 'Vox Dbl', 'BGV 1', 'Old Kick'];
    engine.addSession('abc', { name: 'Demo', tracks: names });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    await session.buses.load();
    await folders(engine, session, ['Drums', 'Vocals']);
    await session.moveToFolder(['Old Kick'], logic.resolvePath(session, 'Drums')); // the template's own track
    await engine.settled();
    const preset = logic.normalizePreset({ name: 'P', rules: [{ category: 'drums', dest: 'Drums' }, { category: 'vocals', dest: 'Vocals' }] });
    engine.transactions.length = 0;
    await logic.apply(session, logic.plan(session, preset), { trackOrder: ORDER });
    await engine.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(contents(session, 'Drums')).toEqual(['Old Kick', 'Kick In', 'Kick Out', 'Snare', 'Tom 2', 'Tom 10', 'OH', 'Room']);
    expect(contents(session, 'Vocals')).toEqual(['Lead Vox', 'Vox Dbl', 'BGV 1']);
  }, 30000);
});

describe('late arrivals among a folder\'s tracks', () => {
  const ORDER = logic.parseTrackOrder(logic.TRACK_ORDER_TEXT);
  const row = (id) => ({ id, name: id.replace(/_/g, ' '), category: 'drums' });

  it('puts each new track after the last stem that comes before it', () => {
    const kids = ['Drum_Crush', 'Kick_In', 'Snare_1', 'OH', 'Room'];
    const existing = ['Kick_In', 'Snare_1', 'OH', 'Room'].map(row);
    const incoming = logic.orderRows(['Snare_2', 'Kick_Out', 'Tom_1', 'Room_2'].map(row), ORDER);
    expect(logic.placeAmong(kids, existing, incoming, ORDER)).toEqual([
      ['Kick_Out', 'Kick_In'], ['Snare_2', 'Snare_1'], ['Tom_1', 'Snare_2'], ['Room_2', 'Room'],
    ]);
  });

  it('one that comes before every stem goes just before the first stem, never above a template track', () => {
    const existing = ['Snare', 'OH'].map(row);
    expect(logic.placeAmong(['Drum_Crush', 'Snare', 'OH'], existing, ['Kick', 'Kick_2'].map(row), ORDER)).toEqual([['Kick', 'Drum_Crush'], ['Kick_2', 'Kick']]);
    expect(logic.placeAmong(['Snare', 'OH'], existing, [row('Kick')], ORDER)).toEqual([['Kick', null]]); // null = first in the folder
  });

  it('with no stems there, new tracks go after the last item, as before', () => {
    expect(logic.placeAmong(['Drum_Crush'], [], ['Kick', 'Snare'].map(row), ORDER)).toEqual([['Kick', 'Drum_Crush'], ['Snare', 'Kick']]);
    expect(logic.placeAmong([], [], [row('Kick')], ORDER)).toEqual([['Kick', null]]);
  });

  it('a sort places a late snare among the snares without moving what is there, in one undo step', async () => {
    const engine = new Luna.MockEngine({ holdBatchPushes: true });
    const names = ['Drum_Bus_Verb', 'Kick', 'Snare', 'OH', 'Room', 'Snare_2', 'Kick_Sub', 'Tom_1'];
    engine.addSession('abc', { name: 'Demo', tracks: names });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    await session.buses.load();
    await folders(engine, session, ['Drums']);
    const drums = logic.resolvePath(session, 'Drums');
    let after = drums.id;
    for (const id of ['Drum_Bus_Verb', 'Kick', 'Snare', 'OH', 'Room']) {
      await session.moveToFolder([id], drums, { after });
      after = id;
    }
    await engine.settled();
    const preset = logic.normalizePreset({ name: 'P', rules: [{ category: 'drums', dest: 'Drums' }] });
    const plan = logic.plan(session, preset).filter((r) => ['Snare_2', 'Kick_Sub', 'Tom_1'].includes(r.id));
    engine.transactions.length = 0;
    await logic.apply(session, plan, { trackOrder: ORDER, amongExisting: true, isStem: (id) => id !== 'Drum_Bus_Verb', categoryOf: () => 'drums' });
    await engine.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(contents(session, 'Drums')).toEqual(['Drum_Bus_Verb', 'Kick', 'Kick_Sub', 'Snare', 'Snare_2', 'Tom_1', 'OH', 'Room']);
  }, 30000);
});

describe('song sections inside a slot', () => {
  const ORDER = logic.parseTrackOrder(logic.TRACK_ORDER_TEXT);
  const SECTIONS = logic.parseSectionOrder(logic.SECTION_ORDER_TEXT);
  const sec = (name) => logic.sectionOf(name, SECTIONS);

  it.each([
    ['Chorus Lead Vox', { rank: 3, num: 0 }], ['Lead Vox Chorus 2', { rank: 3, num: 2 }], ['Pre Chorus Lead', { rank: 2, num: 0 }],
    ['PreChorus Dbl', { rank: 2, num: 0 }], ['Lead_PreChorus2', { rank: 2, num: 2 }], ['Post Chorus Oohs', { rank: 4, num: 0 }],
    ['Lead V2', { rank: 1, num: 2 }], ['Verse1 Lead', { rank: 1, num: 1 }], ['Hook Vox', { rank: 3, num: 0 }],
    ['Lead Chorus Pre FX', { rank: 3, num: 0 }], ['Bridge BGV', { rank: 5, num: 0 }], ['Outro Adlib', { rank: 7, num: 0 }],
    ['Lead Vox', null], ['Vox Dist', null], ['Chorusline', null],
  ])('%s -> %j', (name, want) => {
    expect(sec(name)).toEqual(want);
  });

  it('keeps the part first, then the song sections in order', () => {
    const names = ['Lead Vox Chorus 2', 'Dbl Chorus', 'Chorus Lead Vox', 'Lead Vox', 'Verse 2 Lead', 'Lead Vox Bridge', 'Pre Chorus Lead Vox', 'Verse 1 Lead', 'Dbl Verse', 'BGV High Chorus', 'BGV Low Verse', 'BGV High Verse', 'BGV Low Chorus'];
    const rows = names.map((name) => ({ name, category: 'vocals' }));
    expect(logic.orderRows(rows, ORDER, SECTIONS).map((r) => r.name)).toEqual([
      'Lead Vox', 'Verse 1 Lead', 'Verse 2 Lead', 'Pre Chorus Lead Vox', 'Chorus Lead Vox', 'Lead Vox Chorus 2', 'Lead Vox Bridge',
      'Dbl Verse', 'Dbl Chorus',
      'BGV High Verse', 'BGV Low Verse', 'BGV High Chorus', 'BGV Low Chorus',
    ]);
    // Without sections: names only within each slot, as before.
    expect(logic.orderRows(rows, ORDER).map((r) => r.name).slice(0, 3)).toEqual(['Chorus Lead Vox', 'Lead Vox', 'Lead Vox Bridge']);
  });

  it('a sort applies the section order', async () => {
    const { engine, session } = await connected(['Chorus Lead', 'Verse Lead', 'Pre Lead', 'Intro Lead']);
    const preset = logic.normalizePreset({ name: 'P', rules: [{ category: 'vocals', dest: 'Vocals' }] });
    const plan = logic.plan(session, preset, {}, { categories: { 'Chorus Lead': 'vocals', 'Verse Lead': 'vocals', 'Pre Lead': 'vocals', 'Intro Lead': 'vocals' } });
    await logic.apply(session, plan, { trackOrder: ORDER, sectionOrder: SECTIONS });
    await engine.settled();
    expect(contents(session, 'Vocals')).toEqual(['Intro Lead', 'Verse Lead', 'Pre Lead', 'Chorus Lead']);
  }, 30000);
});

describe('learning keywords from corrections', () => {
  const SECTIONS = logic.parseSectionOrder(logic.SECTION_ORDER_TEXT);

  it.each([
    ['Little Diddys', [], ['little', 'diddys']],
    ['Little Diddys', ['Little Kick', 'Little Snare'], ['diddys', 'little']],
    ['Chorus Lead Vox 2', [], []],
    ['Vox FX Throw', [], ['throw']],
    ['Audio 12 bounce', [], []],
    ['DX7 Bells', [], ['bells']],
  ])('%s (others %j) -> %j', (name, otherNames, want) => {
    expect(logic.learnableWords(name, { sections: SECTIONS, otherNames })).toEqual(want);
  });

  async function vocalSession(names) {
    const { engine, session } = await connected(names);
    await folders(engine, session, ['Vocals', 'Vocals/BGVs', 'Vocals/Adlibs', 'Drums']);
    return { engine, session };
  }

  it('makes a keyword rule when the track has no category, and the track then goes there', async () => {
    const { session } = await vocalSession(['Little Diddys', 'Kick']);
    const preset = logic.defaultPreset();
    const [first, second] = logic.suggestKeywords(session, preset, 'Little Diddys', 'Vocals/BGVs', {}, { sections: SECTIONS });
    expect([first.word, second.word]).toEqual(['little', 'diddys']);
    expect(first).toMatchObject({ made: true, movedFrom: [] });
    const rule = first.preset.rules.find((r) => r.id === first.ruleId);
    expect(rule).toMatchObject({ keywords: 'little', dest: 'Vocals/BGVs', category: null });
    expect(logic.rows(session, first.preset).find((r) => r.id === 'Little Diddys').dest).toBe('Vocals/BGVs');
    expect(preset.rules.some((r) => r.keywords === 'little')).toBe(false); // the original is untouched
  });

  it("joins the folder's existing rule when that rule would then take the track", async () => {
    const { session } = await vocalSession(['Little Diddys']);
    const [s] = logic.suggestKeywords(session, logic.defaultPreset(), 'Little Diddys', 'Vocals/BGVs', {}, { categories: { 'Little Diddys': 'vocals' }, sections: SECTIONS });
    expect(s.made).toBe(false);
    expect(s.preset.rules.find((r) => r.id === s.ruleId).keywords).toBe('bgv, bv, backing, background, bkg, oohs, aahs, little');
  });

  it('moves a keyword out of the rule that sent the track elsewhere', async () => {
    const { session } = await vocalSession(['Little Diddys']);
    const preset = logic.normalizePreset({ name: 'P', rules: [{ keywords: 'diddys', dest: 'Vocals/Adlibs' }, { category: 'vocals', dest: 'Vocals' }] });
    expect(logic.rows(session, preset)[0].dest).toBe('Vocals/Adlibs');
    const s = logic.suggestKeywords(session, preset, 'Little Diddys', 'Vocals/BGVs', {}, { sections: SECTIONS }).find((x) => x.word === 'diddys');
    expect(s.movedFrom).toEqual(['Vocals/Adlibs']);
    expect(s.preset.rules[0].keywords).toBe('');
    expect(logic.rows(session, s.preset)[0].dest).toBe('Vocals/BGVs');
  });

  it('offers nothing when the rules already send the track there, and finds bare folder names', async () => {
    const { session } = await vocalSession(['BGV 1', 'Little Diddys']);
    expect(logic.suggestKeywords(session, logic.defaultPreset(), 'BGV 1', 'Vocals/BGVs')).toEqual([]);
    const preset = logic.normalizePreset({ name: 'P', rules: [{ keywords: 'bgv', dest: 'BGVs' }] });
    const [s] = logic.suggestKeywords(session, preset, 'Little Diddys', 'Vocals/BGVs');
    expect(s).toMatchObject({ made: false, word: 'little' }); // "BGVs" resolves to Vocals/BGVs
  });

  it("puts a new rule first in a 'top' preset so it wins", async () => {
    const { session } = await vocalSession(['Little Diddys']);
    const preset = logic.normalizePreset({ name: 'P', order: 'top', rules: [{ keywords: 'little', dest: 'Drums' }, { keywords: 'diddys', dest: 'Vocals' }] });
    const s = logic.suggestKeywords(session, preset, 'Little Diddys', 'Vocals/BGVs').find((x) => x.word === 'diddys');
    expect(s.made).toBe(true);
    expect(s.preset.rules[0]).toMatchObject({ keywords: 'diddys', dest: 'Vocals/BGVs' });
    expect(s.movedFrom).toEqual(['Vocals']);
  });
});

describe('reference mixes', () => {
  it.each([
    ['Rough Mix', 'refs'], ['Client Mix v3', 'refs'], ['Night Drive Master', 'refs'], ['Mixdown', 'refs'], ['Reference', 'refs'],
    ['Rough Mix Vocal Up', 'refs'], ['Song Vox Up', 'refs'], ['2Mix', 'refs'], ['Demo', 'refs'], ['REF', 'refs'],
    ['Ref Vox', 'vocals'], ['Drum Mix', 'drums'], ['Rough Gtr', 'guitars'], ['Instrumental', null], ['Mixolydian Lead Synth', 'synths'],
  ])('%s -> %s', (name, want) => {
    expect(logic.categoryFromName(name)).toBe(want);
  });

  it("go to the template's Ref folder when it has one, else to a new muted Reference folder", async () => {
    const { engine, session } = await connected(['Rough Mix', 'Kick']);
    await folders(engine, session, ['Drums']);
    const preset = logic.normalizePreset({ name: 'T', createMissing: false, rules: [{ category: 'drums', dest: 'Drums' }] });
    const opts = { referenceDest: logic.referenceFolder(session) };
    expect(opts.referenceDest).toBe('Reference');
    const plan = logic.plan(session, preset, {}, opts);
    expect(plan.map((r) => [r.name, r.dest, r.reference])).toEqual([['Rough Mix', 'Reference', true], ['Kick', 'Drums', false]]);
    const { created } = await logic.apply(session, plan);
    await engine.settled();
    expect(created).toEqual(['Reference']);
    const ref = logic.resolvePath(session, 'Reference');
    await ref.loadStrip();
    expect(ref.mute.real.value).toBe(true);
    expect(contents(session, 'Reference')).toEqual(['Rough Mix']);
    // Without the setting (no referenceDest) a reference mix stays unsorted.
    expect(logic.rows(session, preset).find((r) => r.name === 'Rough Mix').reference).toBe(false);
  }, 30000);

  it("uses a template's REFS folder as it is (not muted by Session Prep), and never a MIX BUS", async () => {
    const { engine, session } = await connected(['Client Mix', 'Kick']);
    await folders(engine, session, ['MIX BUS', 'MIX BUS/Drums', 'REFS']);
    expect(logic.referenceFolder(session)).toBe('REFS');
    const built = logic.presetFromSession(session, 'Tpl');
    expect(built.preset.rules.map((r) => [r.category, r.dest])).toEqual([['refs', 'REFS'], ['drums', 'MIX BUS/Drums']]);
    expect(built.unmatched).toEqual(['MIX BUS']);
    const plan = logic.plan(session, logic.normalizePreset(built.preset), {}, { referenceDest: logic.referenceFolder(session) });
    await logic.apply(session, plan);
    await engine.settled();
    expect(contents(session, 'REFS')).toEqual(['Client Mix']);
    const refs = logic.resolvePath(session, 'REFS');
    await refs.loadStrip();
    expect(refs.mute.real.value).toBeFalsy();
  }, 30000);

  it('name cleanup keeps "Master" on a reference mix', () => {
    expect(logic.cleanName('Night Drive Master.wav', { song: 'Night Drive' })).toBe('Master');
    expect(logic.cleanName('Kick Master.wav')).toBe('Kick');
  });
});

describe('the mix\'s artist and song, saved in the session', () => {
  it('round-trips, keeps a value when the other is empty, and feeds name cleanup', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { name: 'Demo', tracks: ['t1'] });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    expect(await logic.mixInfo(session)).toEqual({ artist: '', song: '' });
    await logic.rememberMixInfo(session, { artist: 'Ahlstrom', song: 'Night Drive' });
    await logic.rememberMixInfo(session, { artist: '', song: 'Night Drive v2' });
    const info = await logic.mixInfo(session);
    expect(info).toEqual({ artist: 'Ahlstrom', song: 'Night Drive v2' });
    expect(logic.cleanName('Night Drive v2 - Snare 2_bounce.wav', info)).toBe('Snare 2');
  });

  it('records the template, and when the mix is done, once per mix', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('abc', { name: 'Demo', tracks: ['t1'] });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    const get = async (f) => (await logic.sessionStore(session)).value('newMix', f).value;
    await logic.markMixDone(session, '2026-01-01T00:00:00Z'); // not a New Mix session: nothing
    expect(await get('at')).toBeUndefined();
    await logic.rememberTemplate(session, { uid: 'tpl1', name: 'Rock' });
    expect([await get('templateUid'), await get('templateName'), await get('at')]).toEqual(['tpl1', 'Rock', '']);
    await logic.markMixDone(session, '2026-01-01T00:00:00Z');
    await logic.markMixDone(session, '2026-01-02T00:00:00Z');
    expect(await get('at')).toBe('2026-01-01T00:00:00Z');
    await logic.rememberTemplate(session, { uid: 'tpl2', name: 'Pop' }); // a template saved from that mix
    expect([await get('templateUid'), await get('at')]).toEqual(['tpl2', '']);
  });
});
