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

describe('direct import clips', () => {
  it("ask for the clip's length to follow time", async () => {
    const { engine, session } = await connected();
    const items = (await I.analyze(Object.keys(FILES), { read })).filter((i) => i.name === 'Kick');
    await I.run(session, items, { method: 'direct', read, startTick: 0 });
    const req = engine.requests.find((r) => r.path.endsWith('insert_clip'));
    expect(req.data.length_follows ?? req.data[0]?.length_follows).toBe('time');
  }, 30000);
});
