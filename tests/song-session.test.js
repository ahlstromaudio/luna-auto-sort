// SongSession against Luna.MockEngine: reading the session's tempo and key, applying an
// estimate while clips keep their place in time, Detect Chords with the ruler put back.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../logic.js');
await import('../song.js');
await import('../song-session.js');
const SS = globalThis.SongSession;
const BEAT = Luna.TICKS_PER_BEAT;

const startOf = async (session, id) => {
  const lane = session.playlistFor(session.tracks.byId(id));
  await lane.clips.load?.();
  return lane.clips.items[0];
};

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('s', { name: 'Song', packageUid: 'pkg', tracks: ['keys', 'drums'] });
  engine.finishTake('s', 'keys', { startTick: 0, stopTick: 16 * BEAT, name: 'Keys' });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await session.ready();
  await session.musical.ready();
  // The mock's finishTake names every clip take1 and its delete_clip removes that uid from every
  // lane, so the drums get a clip of their own: 4 s of the same file, starting 4 s in at 120.
  const keys = await startOf(session, 'keys');
  await session.insertClip({ trackUid: 'drums', sourceUid: keys.sourceUid.value, startTick: 8 * BEAT, stopTick: 16 * BEAT, sourceStartNs: 0, sourceStopNs: 4e9, name: 'Drums' });
  await engine.settled();
  return { engine, luna, session };
}


describe('SongSession', () => {
  it('reads the tempo and key', async () => {
    const { session } = await connected();
    const now = await SS.current(session);
    expect(now.bpm).toBe(120);
    expect(now.tempoEvents).toBe(1);
  });

  it('applies tempo and key, and stems keep their own speed and place in time', async () => {
    // Seen in LUNA 2026-12-03: 90 BPM stems in a 120 session, set to 90, played at 67.5,
    // because a clip whose length follows beats keeps its ticks. The mock keeps ticks too.
    const { engine, session } = await connected();
    const tl = session.musical.timeline;
    const r = await SS.apply(session, { bpm: 100, key: 'A minor' }, { settleMs: 300 });
    await engine.settled();
    expect(r).toMatchObject({ tempo: 100, key: 'A minor', skipped: [], unstretched: 2, stretched: 0 });
    const now = await SS.current(session);
    expect(now.bpm).toBe(100);
    expect(now.key).toMatchObject({ pc: 9, minor: true, name: 'A minor' });
    const span = (c) => [tl.seconds(c.start.value), tl.seconds(c.stop.value)];
    const keys = await startOf(session, 'keys');
    const drums = await startOf(session, 'drums');
    expect(span(keys)[0]).toBeCloseTo(0, 3);
    expect(span(keys)[1]).toBeCloseTo(8, 2); // its 8 s file, not 16 beats at 100 (9.6 s)
    expect(span(drums)[0]).toBeCloseTo(4, 2);
    expect(span(drums)[1]).toBeCloseTo(8, 2);
    expect([keys.name.value, drums.name.value]).toEqual(['Keys', 'Drums']);
    expect(engine.children('/sessions/s/playlists/pl_keys_1/clips')).toHaveLength(1);
    expect(engine.children('/sessions/s/playlists/pl_drums_1/clips')).toHaveLength(1);
    // The new clips follow time from now on.
    expect(engine.value(keys.path, 'length_follows')).toBe('time');
  });

  it("leaves a clip the user stretched to follow the new tempo, and says so", async () => {
    const { engine, session } = await connected();
    const keys = await startOf(session, 'keys');
    await session.insertClip({ trackUid: 'drums', sourceUid: keys.sourceUid.value, startTick: 24 * BEAT, stopTick: 32 * BEAT, sourceStartNs: 0, sourceStopNs: 2e9, name: 'Stretched' });
    await engine.settled();
    const r = await SS.apply(session, { bpm: 100 }, { settleMs: 300 });
    expect(r).toMatchObject({ tempo: 100, unstretched: 2, stretched: 1 });
  });

  it('leaves a tempo map with changes alone', async () => {
    const { engine, session } = await connected();
    engine.addNode('/sessions/s/tempo_map/2', { properties: { tick: 32 * BEAT, time: 0, tempo: 90 } });
    await engine.settled();
    await session.musical.tempoMap.reload?.();
    const r = await SS.apply(session, { bpm: 100, key: 'E♭ major' });
    expect(r.tempo).toBeNull();
    expect(r.skipped).toHaveLength(1);
    expect(r.key).toBe('E♭ major');
    expect(session.musical.keySignatureAt(0).sharpsAndFlats.value).toBe(-3);
  });

  it('runs Detect Chords and puts the ruler back', async () => {
    const { engine, session } = await connected();
    await session.musical.setChords([{ tick: 0, name: 'Dm' }]);
    const clip = await startOf(session, 'keys');
    const r = await SS.detectChords(session, [{ trackId: 'keys', name: 'Keys', clipUid: clip.id }]);
    await engine.settled();
    expect(r).toMatchObject({ ran: ['Keys'], failed: [], restored: true });
    expect(session.musical.chords.sorted.map((c) => [c.location.value, c.name.value])).toEqual([[0, 'Dm']]);
    // The file now has its chord analysis.
    const sources = await session.loadSources();
    const src = sources.items.find((s) => s.id.includes('keys'));
    await src.analysis.load();
    expect(src.analysis.kinds.value).toContain('chord');
  });

  it('keeps the detected chords when asked, and clears an empty ruler back', async () => {
    const { session } = await connected();
    const clip = await startOf(session, 'keys');
    const keep = await SS.detectChords(session, [{ trackId: 'keys', name: 'Keys', clipUid: clip.id }], { keepChords: true });
    expect(keep.restored).toBe(false);
    expect(session.musical.chords.items.length).toBeGreaterThan(0);
    await session.musical.clearChords();
    const r = await SS.detectChords(session, [{ trackId: 'keys', name: 'Keys', clipUid: clip.id }]);
    expect(r.restored).toBe(true);
    expect(session.musical.chords.items.length).toBe(0);
  });

  it('remembers what was applied in the session', async () => {
    const { session } = await connected();
    expect(await SS.remembered(session)).toBeNull();
    await SS.remember(session, { tempo: 100, key: 'A minor', appliedAt: '2026-12-02T00:00:00.000Z' });
    await SS.remember(session, { tempo: 98, key: 'C major', appliedAt: '2026-12-02T00:00:01.000Z' });
    expect(await SS.remembered(session)).toEqual({ tempo: 98, key: 'C major', appliedAt: '2026-12-02T00:00:01.000Z' });
  });
});
