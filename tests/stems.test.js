// Stem analysis and conversion: pure JS, no LUNA.
import { describe, expect, it } from 'vitest';

await import('../stems.js');
const S = globalThis.StemLogic;

const SR = 48000;
const sine = (n, f = 440, amp = 0.5, phase = 0) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(2 * Math.PI * f * (i / SR) + phase));
const audio = (data, bits = 24, float = false) => ({ format: 'wav', sampleRate: SR, channels: data.length, bits, float, frames: data[0].length, data });
const near = (a, b, eps) => a.every((x, i) => Math.abs(x - b[i]) <= eps);

describe('WAV round trip', () => {
  it.each([[16, false, 1 / 32768], [24, false, 1 / 8388608], [32, false, 1e-9], [32, true, 0]])('%i-bit (float %s)', (bits, float, eps) => {
    const a = audio([sine(1000), sine(1000, 220)], bits, float);
    const back = S.decode(S.encodeWav(a));
    expect(back).toMatchObject({ sampleRate: SR, channels: 2, bits, float, frames: 1000 });
    expect(near(back.data[0], a.data[0], eps + 1e-7)).toBe(true);
    expect(near(back.data[1], a.data[1], eps + 1e-7)).toBe(true);
  });

  it('reads AIFF (big-endian 16-bit)', () => {
    const frames = 100;
    const ssndLen = 8 + frames * 2;
    const buf = new ArrayBuffer(12 + 26 + 8 + ssndLen);
    const dv = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'FORM'); dv.setUint32(4, buf.byteLength - 8); str(8, 'AIFF');
    str(12, 'COMM'); dv.setUint32(16, 18); dv.setUint16(20, 1); dv.setUint32(22, frames); dv.setUint16(26, 16);
    // 48000 as 80-bit extended: exponent 16383+15, mantissa 48000/2^15
    dv.setUint16(28, 16383 + 15); dv.setUint32(30, Math.round((48000 / 2 ** 15) * 2 ** 31)); dv.setUint32(34, 0);
    str(38, 'SSND'); dv.setUint32(42, ssndLen); dv.setUint32(46, 0); dv.setUint32(50, 0);
    for (let i = 0; i < frames; i++) dv.setInt16(54 + i * 2, i * 100);
    const d = S.decode(new Uint8Array(buf));
    expect(d).toMatchObject({ format: 'aiff', channels: 1, sampleRate: 48000, bits: 16, frames });
    expect(d.data[0][10]).toBeCloseTo(1000 / 32768, 6);
  });

  it('returns null for formats it does not read', () => {
    expect(S.decode(new TextEncoder().encode('fLaC0000000000000'))).toBeNull();
  });
});

describe('stereo verdicts', () => {
  const s = sine(SR);
  it.each([
    ['fake', [s, new Float32Array(s)]],
    ['left', [s, new Float32Array(SR)]],
    ['right', [new Float32Array(SR), s]],
    ['stereo', [s, sine(SR, 440, 0.5, 0.3)]],
    ['silent', [new Float32Array(SR), new Float32Array(SR)]],
    ['mono', [s]],
  ])('%s', (verdict, data) => {
    expect(S.analyze(audio(data)).verdict).toBe(verdict);
  });

  it('fake stereo survives 24-bit rounding', () => {
    const a = audio([sine(SR), sine(SR)]);
    expect(S.analyze(S.decode(S.encodeWav(a))).verdict).toBe('fake');
  });

  it('a tiny real difference is still stereo', () => {
    const r = sine(SR);
    for (let i = 0; i < r.length; i++) r[i] += 0.001 * Math.sin(i / 7);
    expect(S.analyze(audio([sine(SR), r])).verdict).toBe('stereo');
  });
});

describe('actions and conversion', () => {
  it('defaults follow the settings', () => {
    expect(S.defaultAction('fake')).toBe('sum');
    expect(S.defaultAction('fake', { fake: 'keep' })).toBe('keep');
    expect(S.defaultAction('left')).toBe('left');
    expect(S.defaultAction('right', { hard: 'keep' })).toBe('keep');
    expect(S.defaultAction('mono')).toBe('keep');
    expect(S.defaultAction('mono', { mono: 'stereo' })).toBe('stereo');
    expect(S.defaultAction('stereo', { fake: 'sum', hard: 'mono', mono: 'stereo' })).toBe('keep');
  });

  it('converts', () => {
    const l = sine(100);
    const r = sine(100, 220);
    const st = audio([l, r]);
    expect(S.convert(st, 'left').data).toEqual([l]);
    expect(S.convert(st, 'right').data).toEqual([r]);
    const sum = S.convert(st, 'sum');
    expect(sum.channels).toBe(1);
    expect(sum.data[0][5]).toBeCloseTo((l[5] + r[5]) / 2, 7);
    const dual = S.convert(audio([l]), 'stereo');
    expect(dual.channels).toBe(2);
    expect(near(dual.data[1], l, 0)).toBe(true);
    expect(S.convert(st, 'keep')).toBe(st);
  });

  it('a summed fake stereo file keeps its level', () => {
    const a = audio([sine(SR), sine(SR)]);
    expect(S.analyze(S.convert(a, 'sum')).leftDb).toBeCloseTo(S.analyze(a).leftDb, 6);
  });

  it('merges an L/R pair, padding the shorter side', () => {
    const m = S.mergePair(audio([sine(100)]), audio([sine(80, 220)]));
    expect(m).toMatchObject({ channels: 2, frames: 100 });
    expect(m.data[1][90]).toBe(0);
  });
});

describe('pairing names', () => {
  it('pairs .L/.R, _L/_R, -Left/-Right but not "Gtr L"', () => {
    const { pairs, singles } = S.pairFiles([
      '/x/Gtr.L.wav', '/x/Gtr.R.wav', '/x/Keys_L.wav', '/x/Keys_R.wav', '/x/Pad-Left.wav', '/x/Pad-Right.wav',
      '/x/OH L.wav', '/x/OH R.wav', '/x/Vox.L.wav', '/x/Kick.wav',
    ]);
    expect(pairs.map((p) => p.name)).toEqual(['Gtr', 'Keys', 'Pad']);
    expect(singles).toEqual(['/x/OH L.wav', '/x/OH R.wav', '/x/Vox.L.wav', '/x/Kick.wav']);
  });

  it('sorts naturally', () => {
    expect(['Gtr 10', 'Gtr 2', 'gtr 1'].sort(S.naturalCompare)).toEqual(['gtr 1', 'Gtr 2', 'Gtr 10']);
  });
});
