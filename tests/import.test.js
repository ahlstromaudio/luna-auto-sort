// The importer against Luna.MockEngine. LUNA's own File > Import isn't in the mock, so the
// 'luna' route is tested with a stand-in that makes a track and "detects" it a moment later.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../logic.js');
await import('../stems.js');
await import('../importer.js');
const S = globalThis.StemLogic;
const I = globalThis.StemImport;

const SR = 48000;
const sine = (n, f = 440, amp = 0.5) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR));
const wav = (data) => S.encodeWav({ sampleRate: SR, channels: data.length, bits: 24, float: false, frames: data[0].length, data });
const N = SR; // one second

const FILES = {
  '/stems/Kick.wav': wav([sine(N, 60)]),
  '/stems/Lead Vox.wav': wav([sine(N), sine(N)]), // fake stereo
  '/stems/Shaker.wav': wav([sine(N, 3000), new Float32Array(N)]), // left only
  '/stems/Piano.wav': wav([sine(N, 440), sine(N, 660)]), // true stereo
  '/stems/Gtr.L.wav': wav([sine(N, 110)]),
  '/stems/Gtr.R.wav': wav([sine(N, 165)]),
};
const read = async (p) => FILES[p];

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Import', tracks: [] });
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  await session.buses.load();
  return { engine, luna, session };
}

describe('analysis', () => {
  it('pairs, verdicts and default actions', async () => {
    const items = await I.analyze(Object.keys(FILES), { read });
    expect(items.map((i) => [i.name, i.verdict, i.action, i.channels])).toEqual([
      ['Gtr', 'pair', 'merge', 2],
      ['Kick', 'mono', 'keep', 1],
      ['Lead Vox', 'fake', 'sum', 2],
      ['Piano', 'stereo', 'keep', 2],
      ['Shaker', 'left', 'left', 2],
    ]);
    expect(items.find((i) => i.name === 'Kick')).toMatchObject({ category: 'drums', sampleRate: SR, bits: 24, seconds: 1 });
  });

  it('settings change the defaults', async () => {
    const items = await I.analyze(Object.keys(FILES), { read, settings: { fake: 'keep', hard: 'keep', mono: 'stereo', pairs: 'split' } });
    expect(Object.fromEntries(items.map((i) => [i.name, i.action]))).toEqual({ 'Gtr.L': 'stereo', 'Gtr.R': 'stereo', Kick: 'stereo', 'Lead Vox': 'keep', Piano: 'keep', Shaker: 'keep' });
  });
});

describe('direct import', () => {
  it('makes a track per item with the right channel format', async () => {
    const { engine, session } = await connected();
    const items = await I.analyze(Object.keys(FILES), { read });
    const { tracks, failed } = await I.run(session, items, { method: 'direct', read, startTick: 0 });
    await engine.settled();
    expect(failed).toEqual([]);
    const made = tracks.map(({ item, trackId }) => {
      const t = session.tracks.byId(trackId);
      return [item.name, t.name.value, t.stemFormat.value];
    });
    expect(made).toEqual([
      ['Gtr', 'Gtr', 'stereo'],
      ['Kick', 'Kick', 'mono'],
      ['Lead Vox', 'Lead Vox', 'mono'],
      ['Piano', 'Piano', 'stereo'],
      ['Shaker', 'Shaker', 'mono'],
    ]);
    // Each has its clip from the start.
    for (const { trackId } of tracks) {
      const lane = session.playlistFor(session.tracks.byId(trackId));
      await lane.clips.load?.();
      expect(lane.clips.items.length).toBe(1);
      expect(lane.clips.items[0].start.value).toBe(0);
    }
  }, 30000);
});

describe('stems with no audio', () => {
  const EMPTY = {
    '/stems/Kick.wav': wav([sine(N, 60)]),
    '/stems/Vox FX.wav': wav([new Float32Array(N), new Float32Array(N)]), // bounced empty
    '/stems/Tamb.wav': wav([Float32Array.from({ length: N }, () => (Math.random() - 0.5) * 1e-5)]), // dither only
    '/stems/Room.L.wav': wav([new Float32Array(N)]),
    '/stems/Room.R.wav': wav([new Float32Array(N)]),
    '/stems/Snare.L.wav': wav([sine(N, 200)]),
    '/stems/Snare.R.wav': wav([new Float32Array(N)]), // one silent side is still a stem
  };
  const readEmpty = async (p) => EMPTY[p];

  it('marks files and pairs with no audio, and run() reports their tracks', async () => {
    const { session } = await connected();
    const items = await I.analyze(Object.keys(EMPTY), { read: readEmpty });
    expect(Object.fromEntries(items.map((i) => [i.name, !!i.silent]))).toEqual({ Kick: false, Room: true, Snare: false, Tamb: true, 'Vox FX': true });
    const { tracks } = await I.run(session, items, { method: 'direct', read: readEmpty, startTick: 0 });
    const silent = I.silentTracks(tracks);
    expect(silent.map((x) => x.name).sort()).toEqual(['Room', 'Tamb', 'Vox FX']);
    for (const x of silent) expect(session.tracks.byId(x.trackId)).toBeTruthy();
  }, 30000);
});

describe('checks before import', () => {
  const at = (rate, data) => S.encodeWav({ sampleRate: rate, channels: data.length, bits: 24, float: false, frames: data[0].length, data });
  const CHK = {
    '/stems/Kick.wav': wav([sine(N, 60)]),
    '/stems/Kick copy.wav': wav([sine(N, 60)]), // the same audio again
    '/stems/Snare.wav': wav([sine(N, 200)]),
    '/stems/Hat.wav': at(44100, [sine(44100, 6000)]),
    '/stems/Gap.wav': wav([new Float32Array(N)]),
    '/stems/Gap 2.wav': wav([new Float32Array(N)]), // silent twice: not called duplicates
  };
  const readChk = async (p) => CHK[p];

  it('marks a duplicate (set to skip) and a sample rate the other stems lack', async () => {
    const items = await I.analyze(Object.keys(CHK), { read: readChk });
    const by = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(by['Kick copy']).toMatchObject({ duplicateOf: 'Kick', action: 'skip' });
    expect(by.Kick.duplicateOf).toBeUndefined();
    expect(by['Gap 2'].duplicateOf).toBeUndefined();
    expect(items.filter((i) => i.rateOff).map((i) => i.name)).toEqual(['Hat']);
    expect(by.Kick.actions).toContain('skip');
    // Against a 44.1 kHz session, the 48 kHz stems are the odd ones; a choice made stays.
    by['Kick copy'].action = 'keep';
    const r = I.markChecks(items, { sessionRate: 44100 });
    expect(r).toMatchObject({ rate: 44100, fromSession: true });
    expect(r.rateOff.map((i) => i.name).sort()).toEqual(['Gap', 'Gap 2', 'Kick', 'Kick copy', 'Snare']);
    expect(by['Kick copy'].action).toBe('keep');
  });

  it("doesn't import what's set to \"Don't import\"", async () => {
    const { session } = await connected();
    const items = await I.analyze(Object.keys(CHK), { read: readChk });
    const { tracks } = await I.run(session, items, { method: 'direct', read: readChk, startTick: 0 });
    expect(tracks.map((t) => t.item.name).sort()).toEqual(['Gap', 'Gap 2', 'Hat', 'Kick', 'Snare']);
    expect(I.converts(items.find((i) => i.name === 'Kick copy'))).toBe(false);
  }, 30000);

  it('reads a sample rate from the session node when LUNA has one', async () => {
    const fake = (props) => ({ raw: { get: async () => props } });
    expect(await I.sessionSampleRate(fake({ properties: { sample_rate: { value: 96000 } } }), { path: '/sessions/x' })).toBe(96000);
    expect(await I.sessionSampleRate(fake({ properties: { name: { value: 'x' } } }), { path: '/sessions/x' })).toBe(null);
  });
});

describe('LUNA import', () => {
  it('keeps LUNA-imported tracks and swaps converted ones in with LUNA\'s name and color', async () => {
    const { engine, session } = await connected();
    // Stand-in for File > Import: a stereo track named like the file, "detected" 150 ms later.
    const imported = [];
    session.importFile = async (path) => {
      imported.push(S.baseName(path));
      const [t] = await session.newTrack({ name: 'Audio', stemFormat: 'stereo' });
      setTimeout(() => {
        engine.setValue(`/sessions/abc/tracks/${t.id}`, 'name', `${S.stem(path)} (LUNA)`);
        engine.setValue(`/sessions/abc/tracks/${t.id}`, 'color', 0xff40b040);
      }, 150);
    };
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => ['Lead Vox', 'Piano'].includes(i.name));
    const { tracks, failed } = await I.run(session, items, { method: 'luna', read, startTick: 0, quietMs: 300, maxMs: 3000 });
    await engine.settled();
    expect(failed).toEqual([]);
    expect(imported).toEqual(['Lead Vox.wav', 'Piano.wav']);
    const byName = Object.fromEntries(tracks.map(({ item, trackId }) => [item.name, session.tracks.byId(trackId)]));
    // Piano went in through LUNA as is.
    expect(byName.Piano.stemFormat.value).toBe('stereo');
    // Lead Vox was fake stereo: LUNA's track was replaced by a mono one with LUNA's name and color.
    expect(byName['Lead Vox']).toBeDefined();
    expect(byName['Lead Vox'].stemFormat.value).toBe('mono');
    expect(byName['Lead Vox'].name.value).toBe('Lead Vox (LUNA)');
    expect(byName['Lead Vox'].color.value >>> 0).toBe(0xff40b040);
    expect(session.tracks.items.length).toBe(2); // the stereo original is gone
  }, 30000);

  it("doesn't wait out maxMs when LUNA analyzed a file it never recolors", async () => {
    // A file the session already had: LUNA reuses its analysis and never recolors the track
    // (measured 2026-12-02). The analysis is there at once, so the swap goes ahead at once.
    const { session } = await connected();
    session.importFile = async () => {
      await session.newTrack({ name: 'Audio', stemFormat: 'stereo' });
    };
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => i.name === 'Lead Vox');
    const started = Date.now();
    const { failed } = await I.run(session, items, { method: 'luna', read, startTick: 0, quietMs: 200, maxMs: 10000, colorChange: false, isDetected: () => true });
    expect(failed).toEqual([]);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(session.tracks.items.map((t) => t.stemFormat.value)).toEqual(['mono']);
  }, 30000);
});

describe('LUNA import of a stem already converted once', () => {
  it('still swaps in the mono track', async () => {
    const { engine, session } = await connected();
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => i.name === 'Lead Vox');
    await I.run(session, items, { method: 'direct', read, startTick: 0 }); // Session Prep's own import first
    await engine.settled();
    session.importFile = async () => { await session.newTrack({ name: 'Audio', stemFormat: 'stereo' }); };
    const { tracks, failed } = await I.run(session, items, { method: 'luna', read, startTick: 0, quietMs: 200, maxMs: 3000, colorChange: false, isDetected: () => true });
    await engine.settled();
    expect(failed.map((f) => String(f.error?.message ?? f.error))).toEqual([]);
    expect(session.tracks.byId(tracks[0].trackId).stemFormat.value).toBe('mono');
  }, 30000);
});

describe('convert a LUNA-imported track to mono', () => {
  it('measures it as fake stereo, then puts a mono copy in its place', async () => {
    const { engine, session } = await connected();
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => i.name === 'Lead Vox');
    items[0].action = 'keep'; // as LUNA's own import brings it in: stereo
    const { tracks } = await I.run(session, items, { method: 'direct', read, startTick: 960 });
    await engine.settled();
    const id = tracks[0].trackId;
    await session.tracks.byId(id).color.set(0xff40b040);
    const [m] = await I.measureTracks(session, [id], { read: async () => FILES['/stems/Lead Vox.wav'], waitMs: 3000 });
    expect(m.item.verdict).toBe('fake');
    const before = session.playlistFor(session.tracks.byId(id)).clips.items[0];
    const span = [before.start.value, before.stop.value];
    const made = await I.convertTrack(session, id, { read: async () => FILES['/stems/Lead Vox.wav'], action: 'sum', waitMs: 3000 });
    await engine.settled();
    expect(session.tracks.byId(id)).toBeUndefined();
    const t = session.tracks.byId(made.id);
    expect(t.stemFormat.value).toBe('mono');
    expect(t.name.value).toBe('Lead Vox');
    expect(t.color.value >>> 0).toBe(0xff40b040);
    const clip = session.playlistFor(t).clips.items[0];
    expect([clip.start.value, clip.stop.value]).toEqual(span);
  }, 30000);
});

describe('direct import clips', () => {
  it("ask for the clip's length to follow time", async () => {
    const { engine, session } = await connected();
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => i.name === 'Kick');
    await I.run(session, items, { method: 'direct', read, startTick: 0 });
    const req = engine.requests.find((r) => r.path.endsWith('insert_clip'));
    expect(req.data.length_follows ?? req.data[0]?.length_follows).toBe('time');
  }, 30000);
});

describe('gain staging', () => {
  const LEVELS = {
    '/stems/Kick.wav': wav([sine(N, 997, 0.1)]), // -20 dBFS peak, -23 LUFS
    '/stems/Lead Vox.wav': wav([sine(N, 997, 0.5), sine(N, 997, 0.5)]), // fake stereo, summed to mono
    '/stems/Pad.wav': wav([sine(N, 997, 0.9), sine(N, 1500, 0.9)]), // loud true stereo
    '/stems/Gtr.L.wav': wav([sine(N, 997, 0.1)]),
    '/stems/Gtr.R.wav': wav([new Float32Array(N)]),
    '/stems/Rough Mix.wav': wav([sine(N, 997, 0.5), sine(N, 1500, 0.5)]),
    '/stems/Vox FX.wav': wav([new Float32Array(N)]),
  };
  const readL = async (p) => LEVELS[p];
  const T = { drums: -20, vocals: -20, synths: -22, guitars: -22, other: -22 };

  it('plans a gain per track from what was imported, and sets it as one undo step', async () => {
    const engine = new Luna.MockEngine({ holdBatchPushes: true });
    engine.addSession('abc', { name: 'Import', tracks: [] });
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    await session.buses.load();
    const items = await I.analyze(Object.keys(LEVELS), { read: readL });
    items.find((i) => i.name === 'Gtr').action = 'split'; // two monos: each side measured alone
    const { tracks } = await I.run(session, items, { method: 'direct', read: readL, startTick: 0 });
    const cat = { Kick: 'drums', 'Lead Vox': 'vocals', Pad: 'synths', Gtr: 'guitars', 'Rough Mix': 'refs', 'Vox FX': 'fx' };
    const plan = I.gainPlan(tracks, { categoryOf: (id) => cat[tracks.find((t) => t.trackId === id).item.name], targets: T });
    const by = (name) => plan.filter((p) => p.name === name);
    expect(by('Kick')[0]).toMatchObject({ gain: 3, limit: null }); // -23 -> -20 LUFS
    expect(by('Lead Vox')[0].lufs).toBeCloseTo(-9.03, 1); // summed: one channel at -6 dBFS
    expect(by('Lead Vox')[0].gain).toBeCloseTo(-11, 0);
    expect(by('Pad')[0].gain).toBeLessThan(-10);
    expect(by('Gtr').map((p) => p.skip ?? p.gain)).toEqual([1, 'silent']); // left -23 -> -22; right empty
    expect(by('Rough Mix')[0].skip).toBe('reference');
    expect(by('Vox FX')[0].skip).toBe('silent');

    engine.transactions.length = 0;
    const { clips: n, missed } = await I.applyGain(session, plan);
    await engine.settled();
    expect(engine.transactions).toEqual(['begin', 'commit']);
    expect(n).toBe(4);
    expect(missed).toEqual([]);
    // LUNA plays the clip's gain control, so that's what gets written (its `value`, never
    // `real_value`: LUNA crashed on that inside a transaction).
    const gainOf = (id) => engine.value(`${session.playlistFor(session.tracks.byId(id)).clips.items[0].path}/controls/gain`, 'value');
    expect(gainOf(by('Kick')[0].trackId)).toBe(3);
    expect(gainOf(by('Gtr')[1].trackId) ?? 0).toBe(0);
    const sets = engine.requests.filter((r) => r.verb === 'set').map((r) => r.path);
    expect(sets.filter((x) => x.endsWith('/controls/gain/value'))).toHaveLength(4);
    expect(sets.filter((x) => x.endsWith('/real_value') || /\/clips\/[^/]+\/gain$/.test(x))).toEqual([]);
  }, 30000);

  it('measures a stem whose convert failed as the file it stayed', () => {
    const levels = S.levelStats(S.decode(LEVELS['/stems/Lead Vox.wav'])); // fake stereo
    const item = { name: 'Lead Vox', action: 'sum', levels };
    const [converted, kept] = I.gainPlan([{ item, trackId: 'a' }, { item, trackId: 'b', unconverted: true }], { categoryOf: () => 'vocals', targets: T });
    // Played as stereo it reads 3 LU louder than its mono sum, so it gets 3 dB less.
    expect(kept.lufs - converted.lufs).toBeCloseTo(3.01, 1);
    expect(converted.gain - kept.gain).toBeCloseTo(3, 0);
  });

  it("skips a file that couldn't be measured", () => {
    const fake = (name, lufs, peakDb, category = 'drums') => ({ item: { name, category, action: 'keep', levels: {} }, trackId: name, side: null, _l: { lufs, peakDb } });
    const orig = S.levelsFor;
    S.levelsFor = (stats, action, side) => null;
    try {
      expect(I.gainPlan([fake('Kick', -30, -5)], { targets: T })[0].skip).toBe('unmeasured');
    } finally {
      S.levelsFor = orig;
    }
  });
});

describe('gain staging on a session open for a while', () => {
  const KICK = wav([sine(N, 997, 0.1)]); // -23 LUFS
  const readL = async () => KICK;
  const T = { drums: -20, other: -22 };
  it("re-reads a playlist list that doesn't know the new track's playlist yet", async () => {
    const { engine, session } = await connected();
    const items = await I.analyze(['/stems/Kick.wav'], { read });
    const { tracks } = await I.run(session, items, { method: 'direct', read, startTick: 0 });
    await engine.settled();
    // As in LUNA: the cached lists answer without the new playlist until they're read again.
    const real = session.playlistFor.bind(session);
    let reloaded = false;
    const reload = session.playlists.reload.bind(session.playlists);
    session.playlists.reload = async () => { reloaded = true; return reload(); };
    session.playlistFor = (t) => (reloaded ? real(t) : undefined);
    const plan = [{ trackId: tracks[0].trackId, name: 'Kick', gain: -4 }];
    const r = await I.applyGain(session, plan, { waitMs: 3000 });
    await engine.settled();
    expect(r).toEqual({ clips: 1, missed: [] });
    expect(engine.value(`${real(session.tracks.byId(tracks[0].trackId)).clips.items[0].path}/controls/gain`, 'value')).toBe(-4);
  }, 30000);

  it("measures a stem that came in without Session Prep, from the session's copy of its file", async () => {
    const { engine, session } = await connected();
    const items = await I.analyze(['/stems/Kick.wav'], { read: readL });
    // Stands in for LUNA's own import: the track is there, Session Prep's analysis is not.
    const { tracks } = await I.run(session, items, { method: 'direct', read: readL, startTick: 0 });
    await engine.settled();
    const asked = [];
    const measured = await I.measureTracks(session, [tracks[0].trackId], { read: async (path) => { asked.push(path); return readL('/stems/Kick.wav'); }, waitMs: 3000 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/\/audio\/[0-9a-z_]+\.wav$/i);
    const plan = I.gainPlan(measured, { categoryOf: () => 'drums', targets: T });
    expect(plan[0]).toMatchObject({ gain: 3, limit: null }); // -23 -> -20 LUFS, as on import
  }, 30000);

  it('leaves a track with no file unmeasured', async () => {
    const { engine, session } = await connected();
    await session.newTrack({ name: 'Aux' });
    await engine.settled();
    const t = session.tracks.items.find((x) => x.name.value === 'Aux');
    const [m] = await I.measureTracks(session, [t.id], { read: async () => { throw new Error('no read expected'); }, waitMs: 300 });
    expect(m.item.levels).toBe(null);
    expect(I.gainPlan([m], { targets: T })[0].skip).toBe('unmeasured');
  }, 30000);

  it('names a track whose clips never show, and sets nothing for it', async () => {
    const { engine, session } = await connected();
    await session.newTrack({ name: 'Empty' });
    await engine.settled();
    const t = session.tracks.items.find((x) => x.name.value === 'Empty');
    const r = await I.applyGain(session, [{ trackId: t.id, name: 'Empty', gain: 3 }], { waitMs: 600 });
    expect(r).toEqual({ clips: 0, missed: ['Empty'] });
  }, 30000);
});
