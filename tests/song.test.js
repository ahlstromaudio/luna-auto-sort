// SongLogic: key names and signatures, chord parsing, key and tempo estimates. Pure functions,
// fed with the shapes LUNA 3.1.2 actually stores (CLAUDE.md "LUNA's analysis, as measured").
import { describe, expect, it } from 'vitest';

await import('../song.js');
const S = globalThis.SongLogic;

describe('keys', () => {
  it('parses key names leniently', () => {
    const k = (t) => {
      const r = S.parseKey(t);
      return r && [r.pc, r.minor];
    };
    expect(k('C# minor')).toEqual([1, true]);
    expect(k('C#m')).toEqual([1, true]);
    expect(k('c#:min')).toEqual([1, true]);
    expect(k('Db major')).toEqual([1, false]);
    expect(k('Dbmaj')).toEqual([1, false]);
    expect(k('A min')).toEqual([9, true]);
    expect(k('Am')).toEqual([9, true]);
    expect(k('E♭')).toEqual([3, false]);
    expect(k('CM')).toEqual([0, false]);
    expect(k('Bbm')).toEqual([10, true]);
    expect(k('H major')).toBeNull();
    expect(k('C dorian')).toBeNull();
  });

  it('gives the key signature for all 24 keys, following the spelling', () => {
    const major = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
    for (const [k, n] of Object.entries(major)) expect(S.keySignatureFor(`${k} major`)).toEqual({ sharpsAndFlats: n, isMinor: false });
    const minor = { A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7, D: -1, G: -2, C: -3, F: -4, Bb: -5, Eb: -6, Ab: -7 };
    for (const [k, n] of Object.entries(minor)) expect(S.keySignatureFor(`${k} minor`)).toEqual({ sharpsAndFlats: n, isMinor: true });
    // More than 7 is respelled.
    expect(S.keySignatureFor('D# major')).toEqual({ sharpsAndFlats: -3, isMinor: false });
    expect(S.keySignatureFor('Fb minor')).toEqual({ sharpsAndFlats: 1, isMinor: true });
    expect(S.keySignatureFor('nonsense')).toBeNull();
  });

  it('names keys by pitch class with the fewer accidentals, sharps on a tie', () => {
    const names = [];
    for (let pc = 0; pc < 12; pc++) names.push(S.keyName({ pc, minor: false }, { ascii: true }));
    expect(names).toEqual(['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((n) => `${n} major`));
    expect(S.keyName({ pc: 3, minor: true })).toBe('D♯ minor');
    expect(S.keyName({ pc: 10, minor: false })).toBe('B♭ major');
    // Pitch-class keys round-trip through their signatures.
    for (let pc = 0; pc < 12; pc++) {
      for (const minor of [false, true]) {
        const sig = S.keySignatureFor({ pc, minor });
        expect(Math.abs(sig.sharpsAndFlats)).toBeLessThanOrEqual(7);
        expect(S.keyFromSignature(sig.sharpsAndFlats, sig.isMinor)).toEqual({ pc, minor });
      }
    }
  });

  it('knows relative keys', () => {
    expect(S.relativeOf({ pc: 0, minor: false })).toEqual({ pc: 9, minor: true });
    expect(S.relativeOf({ pc: 9, minor: true })).toEqual({ pc: 0, minor: false });
  });
});

describe('chords', () => {
  it("parses LUNA's chord symbols", () => {
    const tones = (t) => S.parseChord(t)?.tones.sort((a, b) => a - b);
    expect(tones('Dm7')).toEqual([0, 2, 5, 9]);
    expect(tones('Em7')).toEqual([2, 4, 7, 11]);
    expect(tones('Am7♭5')).toEqual([0, 3, 7, 9]);
    expect(tones('D#maj7')).toEqual([2, 3, 7, 10]);
    expect(tones('Em')).toEqual([4, 7, 11]);
    expect(tones('C')).toEqual([0, 4, 7]);
    expect(tones('G7')).toEqual([2, 5, 7, 11]);
    expect(tones('Bdim')).toEqual([2, 5, 11]);
    expect(tones('Fsus4')).toEqual([0, 5, 10]);
    expect(S.parseChord('C/E')).toMatchObject({ root: 0, bass: 4 });
    expect(S.parseChord('N')).toBeNull();
    expect(S.parseChord('')).toBeNull();
    expect(S.parseChord('hello')).toBeNull();
  });
});

const seg = (names, len = 2) => names.map((name, i) => ({ name, start: i * len, end: (i + 1) * len }));

describe('key estimate', () => {
  it("finds C major / A minor from round 4's chords and offers the relative", () => {
    // Measured 2026-12-02: piano Dm7 Em7 Am7; electric piano Em D#maj7 Am7♭5 Em7.
    const r = S.estimateKey([
      { name: 'Piano', category: 'keys', segments: seg(['Dm7', 'Em7', 'Am7', 'Dm7', 'Em7', 'Am7']) },
      { name: 'EP', category: 'keys', segments: seg(['Em', 'D#maj7', 'Am7♭5', 'Em7']) },
    ]);
    const pair = [r.name, r.alternative?.name].sort();
    expect(pair).toEqual(['A minor', 'C major']);
    expect(r.stems.map((s) => s.name)).toEqual(['Piano', 'EP']);
  });

  it('a clear progression picks its key', () => {
    const r = S.estimateKey([{ name: 'Gtr', category: 'guitars', segments: seg(['G', 'D', 'Em', 'C', 'G', 'D', 'C', 'G']) }]);
    expect(r.name).toBe('G major');
    const m = S.estimateKey([{ name: 'Keys', category: 'keys', segments: seg(['Dm', 'A7', 'Dm', 'Gm', 'A7', 'Dm', 'Bb', 'A7']) }]);
    expect(m.name).toBe('D minor');
  });

  it('weights by duration and category, and ignores drums', () => {
    const r = S.estimateKey([
      { name: 'Keys', category: 'keys', segments: seg(['E', 'B', 'A', 'E'], 8) },
      { name: 'Noise', category: 'keys', segments: seg(['F', 'Bb', 'C'], 0.1) },
      { name: 'Drums', category: 'drums', segments: seg(['F', 'Bb', 'C', 'F'], 100) },
    ]);
    expect(r.name).toBe('E major');
    expect(r.stems.map((s) => s.name)).toEqual(['Keys', 'Noise']);
  });

  it('nothing to go on is null', () => {
    expect(S.estimateKey([])).toBeNull();
    expect(S.estimateKey([{ name: 'x', category: 'keys', segments: seg(['N', 'N']) }])).toBeNull();
  });
});

describe('tempo estimate', () => {
  // Measured 2026-12-02 at 100 BPM.
  const drums100 = { name: 'Drums', category: 'drums', candidates: [{ bpm: 100, score: 5.79, isConstant: 1 }, { bpm: 50, score: 4.64 }, { bpm: 133.3, score: 2.85 }] };
  const bass100 = { name: 'Bass', category: 'bass', candidates: [{ bpm: 112.5, score: 2.0 }, { bpm: 149.5, score: 1.5 }, { bpm: 74.9, score: 1.2 }] };
  const vocal100 = { name: 'Vox', category: 'vocals', candidates: [{ bpm: 74.89, score: 1.3 }, { bpm: 99.36, score: 1.26 }, { bpm: 148.8, score: 1.2 }] };
  const piano = { name: 'Piano', category: 'keys', candidates: [{ bpm: 38.03, score: 1.21 }, { bpm: 57.0, score: 1.1 }, { bpm: 42.8, score: 1.0 }] };

  it("takes the drums' 100 over a wrong bass and the sustained-stem noise", () => {
    const r = S.estimateTempo([piano, bass100, vocal100, drums100]);
    expect(r.bpm).toBe(100);
    expect(r).toMatchObject({ half: 50, double: 200, rhythmic: true, uncertain: false });
    expect(r.stems.find((s) => s.name === 'Drums').agrees).toBe(true);
    expect(r.stems.find((s) => s.name === 'Piano').bpm).toBeNull(); // all noise
  });

  it('round 1 at 120: drums 120, bass 119.19 clamped, vocal 121.89', () => {
    const r = S.estimateTempo([
      { name: 'Drums', category: 'drums', candidates: [{ bpm: 120, score: 5.5, isConstant: 1 }] },
      { name: 'Bass', category: 'bass', candidates: [{ bpm: 119.19, score: 2, clamped: true }] },
      { name: 'Vox', category: 'vocals', candidates: [{ bpm: 121.89, score: 1.3 }] },
    ]);
    expect(r.bpm).toBe(120);
    expect(r.from).toContain('bass'); // 119.19 is within 1%
  });

  it('is uncertain without drums or perc', () => {
    const r = S.estimateTempo([bass100, vocal100, piano]);
    expect(r.uncertain).toBe(true);
    expect(r.rhythmic).toBe(false);
  });

  it('only noise, or nothing, is null', () => {
    expect(S.estimateTempo([piano])).toBeNull();
    expect(S.estimateTempo([])).toBeNull();
  });

  it('rounds near-integers and keeps two decimals otherwise', () => {
    expect(S.roundBpm(99.97)).toBe(100);
    expect(S.roundBpm(93.456)).toBe(93.46);
    expect(S.isNoise(38.2) && S.isNoise(57.3) && S.isNoise(42.9)).toBe(true);
    expect(S.isNoise(100)).toBe(false);
  });
});

describe('clip restores after a tempo change', () => {
  it('puts stretched stems back, moves other clips, leaves user stretches', () => {
    // 120 -> 90: a clip keeping its ticks gets 4/3 longer and starts 4/3 later.
    const before = [
      { id: 'stem', startSec: 3, endSec: 9, srcSec: 6, audio: true }, // played at its own speed
      { id: 'first', startSec: 0, endSec: 6, srcSec: 6, audio: true },
      { id: 'mine', startSec: 0, endSec: 6, srcSec: 3, audio: true }, // the user stretched it
      { id: 'midi', startSec: 3, endSec: 9, srcSec: 0, audio: false },
    ];
    const now = [
      { id: 'stem', startSec: 4, endSec: 12 },
      { id: 'first', startSec: 0, endSec: 8 },
      { id: 'mine', startSec: 0, endSec: 8 },
      { id: 'midi', startSec: 4, endSec: 12 },
    ];
    expect(S.clipRestores(before, now, (s) => s * 1000)).toEqual([
      { id: 'stem', action: 'relength', startTick: 3000, stopTick: 9000 },
      { id: 'first', action: 'relength', startTick: 0, stopTick: 6000 },
      { id: 'mine', action: 'stretched' },
      { id: 'midi', action: 'move', toTick: 3000 },
    ]);
    // A clip whose length followed time and stayed put needs nothing.
    expect(S.clipRestores([before[0]], [{ id: 'stem', startSec: 3, endSec: 9 }], (s) => s)).toEqual([]);
  });
});

describe('clip fixes', () => {
  it('moves back only the clips that moved in time', () => {
    const before = [{ id: 'a', startSec: 0 }, { id: 'b', startSec: 2 }, { id: 'c', startSec: 4 }];
    const now = [{ id: 'a', startSec: 0 }, { id: 'b', startSec: 2.4 }, { id: 'c', startSec: 4 }];
    expect(S.clipFixes(before, now, (s) => s * 1000)).toEqual([{ id: 'b', toTick: 2000 }]);
  });
});

describe('offerAfterSort', () => {
  const gm = { key: { pc: 7, minor: true }, name: 'G minor' };
  const now = { bpm: 120, tempoEvents: 1, key: { pc: 0, minor: false } };
  it('offers a certain tempo and a key the session lacks', () => {
    expect(S.offerAfterSort({ tempo: { bpm: 90 }, key: gm, now })).toEqual({ bpm: 90, key: gm });
  });
  it('leaves out an uncertain tempo, a built tempo map, and what the session already has', () => {
    expect(S.offerAfterSort({ tempo: { bpm: 90, uncertain: true }, key: gm, now })).toEqual({ bpm: null, key: gm });
    expect(S.offerAfterSort({ tempo: { bpm: 90 }, key: gm, now: { ...now, tempoEvents: 3 } })).toEqual({ bpm: null, key: gm });
    expect(S.offerAfterSort({ tempo: { bpm: 120 }, key: gm, now })).toEqual({ bpm: null, key: gm });
    expect(S.offerAfterSort({ tempo: { bpm: 120 }, key: { key: { pc: 0, minor: false } }, now })).toBeNull();
    expect(S.offerAfterSort({ now })).toBeNull();
  });
  it('offers nothing once Session Prep has applied a song to the session', () => {
    expect(S.offerAfterSort({ tempo: { bpm: 90 }, key: gm, now, applied: { tempo: 90 } })).toBeNull();
    expect(S.offerAfterSort({ tempo: { bpm: 90 }, key: gm, now, applied: {} })).toEqual({ bpm: 90, key: gm });
  });
});
