// LUNA's own analysis per track: files by track, and the "Show LUNA's instrument labels" report.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../analysis.js');
await import('./fixtures/analysis.js');
const A = globalThis.AddOnAnalysis;
const setup = globalThis.LunaMockSetup;

async function connected() {
  const engine = new Luna.MockEngine();
  setup(engine);
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  return { engine, luna, session };
}

describe('filesByTrack', () => {
  it('maps tracks to the files their clips use, leaving out clip renderings', () => {
    const usage = {
      items: [
        { id: 'a', uses: [{ trackUid: 't1', asRender: false }, { trackUid: 't2', asRender: false }] },
        { id: 'b', uses: [{ trackUid: 't1', asRender: false }] },
        { id: 'r', uses: [{ trackUid: 't1', asRender: true }] },
        { id: 'x', uses: [{ trackUid: undefined, asRender: false }] },
      ],
    };
    const m = A.filesByTrack(usage);
    expect(m.get('t1')).toEqual(['a', 'b']);
    expect(m.get('t2')).toEqual(['a']);
    expect([...m.keys()]).toEqual(['t1', 't2']);
  });
});

describe('instrumentReport', () => {
  it("reports each track's LUNA label and its file's instrument, tempo and chord key", async () => {
    const { session } = await connected();
    const r = await A.instrumentReport(session, { now: () => new Date(0) });
    expect(r.trackCount).toBe(6);
    expect(r.labels).toEqual(['Bass', 'Drums', 'Electric Guitar', 'Vocal']);
    expect(r.fileLabels).toEqual(['Bass', 'Drums', 'Electric Guitar', 'Misc', 'Vocal']);
    expect(r.classes).toHaveLength(14);

    const gtr = r.tracks.find((t) => t.track === 'Gtr Lead');
    expect(gtr.instrumentDetermined).toBe('Electric Guitar');
    expect(gtr.files).toHaveLength(1);
    const f = gtr.files[0];
    expect(f.origin).toBe('import');
    expect(f.isRender).toBe(false);
    expect(f.instrument).toMatchObject({ instrument: 'Electric Guitar', confidence: 93.88, classIdIndex: 3, classCount: 14 });
    expect(f.instrument.md5).toMatch(/^md5-inst-/);
    expect(f.key).toBeNull(); // LUNA runs no key analysis on import
    expect(f.chord).toBeNull();
    expect(f.tempo.tempoIsConstant).toBe(false);
    expect(f.classes).toBeUndefined(); // the full list is given once, not per file

    // Tempo candidates keep their plain fields (score, isConstant, ...) but not per-beat arrays.
    const kick = r.tracks.find((t) => t.track === 'Kick').files[0];
    expect(kick.tempo.candidates[0]).toEqual({ bpm: 120, bpmNote: 4, bpmDotted: 0, timeSigNum: 4, timeSigDen: 4, firstBeatOfBar: 0, score: 0.9, clamped: false, isConstant: 0 });
    expect(kick.tempo.candidates.map((c) => c.bpm)).toEqual([120, 60]);

    // Detect Chords leaves a key in the chord analysis.
    const bass = r.tracks.find((t) => t.track === 'Bass DI').files[0];
    expect(bass.chord).toMatchObject({ key: 'A minor', chords: 1, names: ['Am'] });
    expect(bass.tempo.candidates[0].clamped).toBe(true);

    const pad = r.tracks.find((t) => t.track === 'Pad');
    expect(pad.instrumentDetermined).toBeNull();
    expect(pad.files[0].instrument.confidence).toBe(51.02);

    const none = r.tracks.find((t) => t.track === 'Audio 6');
    expect(none.instrumentDetermined).toBeNull();
    expect(none.files[0].instrument).toBeNull();
    expect(none.files[0].tempo).toBeNull();
  });

  it('limits the report to the given tracks', async () => {
    const { session } = await connected();
    const r = await A.instrumentReport(session, { ids: ['vox'] });
    expect(r.tracks.map((t) => t.track)).toEqual(['Lead Vox']);
    expect(r.labels).toEqual(['Vocal']);
  });

  it('a track with no clips has no files', async () => {
    const engine = new Luna.MockEngine();
    engine.addSession('e', { name: 'Empty', packageUid: 'pkgE', tracks: ['Audio 1'] });
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    const r = await A.instrumentReport(session);
    expect(r.tracks).toEqual([{ track: 'Audio 1', id: 'Audio 1', instrumentDetermined: null, color: expect.any(String), files: [] }]);
    expect(r.classes).toEqual([]);
  });
});

describe('createTracker', () => {
  const until = async (check, what) => {
    const end = Date.now() + 3000;
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  it("knows each track's instrument analysis and whether every file has one", async () => {
    const { session } = await connected();
    const t = await A.createTracker(session);
    expect(t.get('gtr')).toEqual({ instrument: 'Electric Guitar', confidence: 93.88, done: true, files: 1 });
    expect(t.isDone('pad')).toBe(true);
    expect(t.get('a6')).toMatchObject({ instrument: null, done: false, files: 1 }); // not analyzed yet
    expect(t.analysis()).toMatchObject({ gtr: { instrument: 'Electric Guitar', confidence: 93.88 }, kick: { instrument: 'Drums' } });
    expect(t.analysis().a6).toBeUndefined();
    t.dispose();
  });

  it('follows an analysis LUNA writes later, and a new track with a new file', async () => {
    const { engine, luna, session } = await connected();
    let changes = 0;
    const t = await A.createTracker(session, { onChange: () => changes++ });
    engine.addAnalysis('pkgStems', 'src_a6_take1', 'instrument', { version: 3, instrument: 'Strings', confidence: 81.25 }, { md5: 'late' });
    await engine.settled();
    await luna.settled();
    await until(() => t.isDone('a6'), 'the late analysis');
    expect(t.get('a6')).toMatchObject({ instrument: 'Strings', confidence: 81.25 });
    expect(changes).toBeGreaterThan(0);

    engine.addTrack('stems', 'newtrk', { name: 'Audio 9' });
    await engine.settled();
    await luna.settled();
    engine.finishTake('stems', 'newtrk');
    await engine.settled();
    await luna.settled();
    await until(() => t.get('newtrk'), 'the new track');
    expect(t.isDone('newtrk')).toBe(false);
    engine.addAnalysis('pkgStems', 'src_newtrk_take1', 'instrument', { version: 3, instrument: 'Vocal', confidence: 100 }, { md5: 'v' });
    await engine.settled();
    await luna.settled();
    await until(() => t.isDone('newtrk'), "the new track's analysis");
    expect(t.get('newtrk').instrument).toBe('Vocal');
    t.dispose();
  });

  it('stops following after dispose', async () => {
    const { engine, luna, session } = await connected();
    let changes = 0;
    const t = await A.createTracker(session, { onChange: () => changes++ });
    t.dispose();
    const before = changes;
    engine.addAnalysis('pkgStems', 'src_a6_take1', 'instrument', { version: 3, instrument: 'Strings', confidence: 81.25 }, { md5: 'late' });
    await engine.settled();
    await luna.settled();
    await new Promise((r) => setTimeout(r, 50));
    expect(changes).toBe(before);
    expect(t.isDone('a6')).toBe(false);
  });
});

describe('songInputs', () => {
  const cats = { kick: 'drums', bass: 'bass', gtr: 'guitars', vox: 'vocals', pad: 'synths', a6: null };

  it("gathers each file's tempo candidates and chords, and the harmonic stems still without chords", async () => {
    const { session } = await connected();
    const r = await A.songInputs(session, { categoryOf: (id) => cats[id] });
    expect(r.tempo.map((t) => [t.name, t.category, t.candidates[0].bpm])).toEqual([
      ['Kick', 'drums', 120],
      ['Bass DI', 'bass', 119.186609],
      ['Gtr Lead', 'guitars', 38.423428],
      ['Lead Vox', 'vocals', 121.888957],
    ]);
    expect(r.tempo[0].candidates[0]).toMatchObject({ score: 0.9, isConstant: 0, clamped: false });
    expect(r.tempo[1].candidates[0].clamped).toBe(true);
    expect(r.chords).toEqual([{ name: 'Bass DI', category: 'bass', trackId: 'bass', segments: [{ name: 'Am', start: 0, end: 2 }, { name: 'N', start: 2, end: 3 }] }]);
    // Guitars before synths; the bass already has chords; drums and vocals aren't harmonic.
    expect(r.needChords.map((n) => [n.trackId, n.category])).toEqual([['gtr', 'guitars'], ['pad', 'synths']]);
    expect(r.needChords[0].clipUid).toBeTruthy();
  });

  it('picks stems for Detect key in the order bass, keys, guitars, synths, strings', async () => {
    const { session } = await connected();
    // The fixture's bass already has chords, so other tracks stand in for each category here.
    const r = await A.songInputs(session, { categoryOf: (id) => ({ kick: 'drums', bass: 'bass', gtr: 'synths', vox: 'bass', pad: 'keys' })[id] ?? null });
    expect(r.needChords.map((n) => [n.trackId, n.category])).toEqual([['vox', 'bass'], ['pad', 'keys'], ['gtr', 'synths']]);
  });

  it('feeds SongLogic', async () => {
    await import('../song.js');
    const { session } = await connected();
    const r = await A.songInputs(session, { categoryOf: (id) => cats[id] });
    const t = globalThis.SongLogic.estimateTempo(r.tempo);
    expect(t.bpm).toBe(120);
    expect(t.uncertain).toBe(false);
    expect(globalThis.SongLogic.estimateKey(r.chords).name).toMatch(/A minor|C major/);
  });
});
