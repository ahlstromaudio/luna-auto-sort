// Session Prep: stem files, before they reach LUNA. Pure JS with no DOM and no LUNA, so tests
// run it directly.
//
//   decode(bytes)      WAV (PCM 8/16/24/32, float 32/64, extensible) and AIFF/AIFC -> samples
//   analyze(decoded)   stereo verdict: mono, fake stereo, hard-panned L/R, true stereo, silent
//   convert(...)       mono sum / mono L / mono R / dual-mono stereo / L+R pair -> stereo
//   encodeWav(...)     samples -> WAV bytes, keeping the source's bit depth
//   pairFiles(names)   "Gtr.L.wav" + "Gtr.R.wav" -> one stereo pair
//
// The stereo check follows the usual approach (Forte's fMusic uses the same idea): measure the
// RMS of the left channel, the right channel and their difference, and compare each with a
// fixed floor of -80 dBFS.

const FLOOR_DB = -80;

const db = (rms) => (rms > 0 ? 20 * Math.log10(rms) : -Infinity);

const StemLogic = {
  FLOOR_DB,
  AUDIO_EXT: /\.(wav|wave|aif|aiff|aifc|flac|mp3|m4a|caf|ogg)$/i,
  ANALYZABLE_EXT: /\.(wav|wave|aif|aiff|aifc)$/i,

  // ---- Names --------------------------------------------------------------------------------

  baseName(path) {
    return String(path).split(/[\\/]/).pop();
  },

  stem(path) {
    return StemLogic.baseName(path).replace(/\.[^.]+$/, '');
  },

  /** Natural order: "Gtr 2" before "Gtr 10". */
  naturalCompare(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  },

  /**
   * Find left/right mono pairs by name: "Gtr.L" + "Gtr.R", "Gtr_L" + "Gtr_R", "Gtr-L"/"Gtr-R",
   * also "Left"/"Right". A space-separated "Gtr L" is not paired (it is usually a mic, not a
   * channel). Returns { pairs: [{ name, left, right }], singles: [path] }.
   */
  pairFiles(paths) {
    const side = (p) => {
      const m = StemLogic.stem(p).match(/^(.*?)[._-](l|r|left|right)$/i);
      return m ? { base: m[1], side: m[2][0].toLowerCase() } : null;
    };
    const byBase = new Map();
    for (const p of paths) {
      const s = side(p);
      if (!s) continue;
      const key = s.base.toLowerCase() + '|' + p.slice(p.lastIndexOf('.')).toLowerCase();
      if (!byBase.has(key)) byBase.set(key, { name: s.base });
      const entry = byBase.get(key);
      if (entry[s.side]) entry.dupe = true;
      entry[s.side] = p;
    }
    const pairs = [];
    const used = new Set();
    for (const e of byBase.values()) {
      if (e.l && e.r && !e.dupe) {
        pairs.push({ name: e.name, left: e.l, right: e.r });
        used.add(e.l).add(e.r);
      }
    }
    return { pairs, singles: paths.filter((p) => !used.has(p)) };
  },

  // ---- Decoding -----------------------------------------------------------------------------

  /**
   * Decode WAV or AIFF bytes. Returns { format: 'wav'|'aiff', sampleRate, channels, bits,
   * float, frames, data: Float32Array[] (one per channel, -1..1) }, or null when the bytes
   * aren't a format this reads (FLAC, MP3, ...): those go into LUNA unanalyzed.
   */
  decode(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    if (u8.length < 12) return null;
    if ((tag(0) === 'RIFF' || tag(0) === 'RF64') && tag(8) === 'WAVE') return StemLogic.decodeWav(u8, dv, tag);
    if (tag(0) === 'FORM' && (tag(8) === 'AIFF' || tag(8) === 'AIFC')) return StemLogic.decodeAiff(u8, dv, tag);
    return null;
  },

  decodeWav(u8, dv, tag) {
    let fmt = null;
    let dataOff = -1;
    let dataLen = 0;
    let ds64Data = null;
    for (let o = 12; o + 8 <= u8.length; ) {
      const id = tag(o);
      let size = dv.getUint32(o + 4, true);
      if (id === 'ds64') ds64Data = Number(dv.getBigUint64(o + 16, true));
      if (id === 'fmt ') {
        let code = dv.getUint16(o + 8, true);
        const channels = dv.getUint16(o + 10, true);
        const sampleRate = dv.getUint32(o + 12, true);
        const bits = dv.getUint16(o + 22, true);
        if (code === 0xfffe && size >= 40) code = dv.getUint16(o + 32, true); // extensible: subformat GUID
        fmt = { code, channels, sampleRate, bits };
      }
      if (id === 'data') {
        dataOff = o + 8;
        if (size === 0xffffffff && ds64Data !== null) size = ds64Data;
        dataLen = Math.min(size, u8.length - dataOff);
        break;
      }
      o += 8 + size + (size & 1);
    }
    if (!fmt || dataOff < 0) return null;
    const float = fmt.code === 3;
    if (!float && fmt.code !== 1) return null;
    return StemLogic.readFrames(dv, dataOff, dataLen, { ...fmt, float, little: true, format: 'wav' });
  },

  decodeAiff(u8, dv, tag) {
    const aifc = tag(8) === 'AIFC';
    let comm = null;
    let dataOff = -1;
    let dataLen = 0;
    for (let o = 12; o + 8 <= u8.length; ) {
      const id = tag(o);
      const size = dv.getUint32(o + 4, false);
      if (id === 'COMM') {
        const channels = dv.getUint16(o + 8, false);
        const bits = dv.getUint16(o + 14, false);
        const sampleRate = StemLogic.readExtended(dv, o + 16);
        const comp = aifc ? tag(o + 26) : 'NONE';
        comm = { channels, bits, sampleRate, comp };
      }
      if (id === 'SSND') {
        const offset = dv.getUint32(o + 8, false);
        dataOff = o + 16 + offset;
        dataLen = Math.min(size - 8 - offset, u8.length - dataOff);
      }
      o += 8 + size + (size & 1);
    }
    if (!comm || dataOff < 0) return null;
    const c = comm.comp.toLowerCase();
    const little = c === 'sowt';
    const float = c === 'fl32' || c === 'fl64';
    if (!['none', 'sowt', 'fl32', 'fl64', 'twos'].includes(c)) return null;
    return StemLogic.readFrames(dv, dataOff, dataLen, { channels: comm.channels, sampleRate: Math.round(comm.sampleRate), bits: c === 'fl64' ? 64 : float ? 32 : comm.bits, float, little, format: 'aiff', signed8: true });
  },

  /** 80-bit IEEE extended (AIFF sample rate). */
  readExtended(dv, o) {
    const exp = dv.getUint16(o, false) & 0x7fff;
    const hi = dv.getUint32(o + 2, false);
    const lo = dv.getUint32(o + 6, false);
    if (exp === 0 && hi === 0 && lo === 0) return 0;
    return (hi * 2 ** -31 + lo * 2 ** -63) * 2 ** (exp - 16383);
  },

  readFrames(dv, off, len, f) {
    const bytesPer = Math.ceil(f.bits / 8);
    const frameBytes = bytesPer * f.channels;
    if (!frameBytes || !f.channels) return null;
    const frames = Math.floor(len / frameBytes);
    const data = Array.from({ length: f.channels }, () => new Float32Array(frames));
    const le = f.little;
    let read;
    if (f.float && f.bits === 32) read = (o) => dv.getFloat32(o, le);
    else if (f.float && f.bits === 64) read = (o) => dv.getFloat64(o, le);
    else if (f.bits === 8) read = f.signed8 ? (o) => dv.getInt8(o) / 128 : (o) => (dv.getUint8(o) - 128) / 128;
    else if (f.bits === 16) read = (o) => dv.getInt16(o, le) / 32768;
    else if (f.bits === 24)
      read = le
        ? (o) => ((dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getInt8(o + 2) << 16)) / 8388608)
        : (o) => (((dv.getInt8(o) << 16) | (dv.getUint8(o + 1) << 8) | dv.getUint8(o + 2)) / 8388608);
    else if (f.bits === 32) read = (o) => dv.getInt32(o, le) / 2147483648;
    else return null;
    for (let i = 0, o = off; i < frames; i++) {
      for (let c = 0; c < f.channels; c++, o += bytesPer) data[c][i] = read(o);
    }
    return { format: f.format, sampleRate: f.sampleRate, channels: f.channels, bits: f.bits, float: f.float, frames, data };
  },

  // ---- Analysis -----------------------------------------------------------------------------

  /**
   * Stereo verdict for decoded audio:
   *   'mono'        one channel
   *   'fake'        two channels carrying the same audio (difference below the floor)
   *   'left'/'right' hard-panned: the other channel is below the floor
   *   'stereo'      the channels genuinely differ (never converted automatically)
   *   'silent'      both channels below the floor
   *   'multi'       more than two channels (left alone)
   * Also returns the RMS levels in dBFS.
   */
  analyze(decoded) {
    if (!decoded) return { verdict: 'unknown' };
    if (decoded.channels === 1) {
      const m = StemLogic.rms(decoded.data[0]);
      return { verdict: db(m) < FLOOR_DB ? 'silent' : 'mono', leftDb: db(m) };
    }
    if (decoded.channels > 2) return { verdict: 'multi' };
    const [L, R] = decoded.data;
    let sl = 0;
    let sr = 0;
    let sd = 0;
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      const r = R[i];
      sl += l * l;
      sr += r * r;
      sd += (l - r) * (l - r);
    }
    const n = Math.max(1, L.length);
    const leftDb = db(Math.sqrt(sl / n));
    const rightDb = db(Math.sqrt(sr / n));
    const diffDb = db(Math.sqrt(sd / n));
    let verdict;
    if (leftDb < FLOOR_DB && rightDb < FLOOR_DB) verdict = 'silent';
    else if (diffDb < FLOOR_DB) verdict = 'fake';
    else if (rightDb < FLOOR_DB) verdict = 'left';
    else if (leftDb < FLOOR_DB) verdict = 'right';
    else verdict = 'stereo';
    return { verdict, leftDb, rightDb, diffDb };
  },

  rms(a) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * a[i];
    return Math.sqrt(s / Math.max(1, a.length));
  },

  /**
   * What to do with a file, from its verdict and the settings:
   *   settings.fake:  'keep' | 'sum' | 'left'     (fake stereo)
   *   settings.hard:  'keep' | 'mono'             (hard-panned: keep the side with audio)
   *   settings.mono:  'keep' | 'stereo'           (mono files)
   * Returns 'keep', 'sum', 'left', 'right' or 'stereo'.
   */
  defaultAction(verdict, settings = {}) {
    if (verdict === 'fake') return settings.fake ?? 'sum';
    if (verdict === 'left') return (settings.hard ?? 'mono') === 'mono' ? 'left' : 'keep';
    if (verdict === 'right') return (settings.hard ?? 'mono') === 'mono' ? 'right' : 'keep';
    if (verdict === 'mono') return (settings.mono ?? 'keep') === 'stereo' ? 'stereo' : 'keep';
    return 'keep';
  },

  /**
   * A short digest of decoded audio (channels, length, rate and about 4096 samples per channel
   * at 16-bit precision), so two files with the same audio under different names can be found.
   * Not a file id: different files that decode the same give the same digest.
   */
  fingerprint(decoded) {
    if (!decoded) return null;
    let h = 2166136261;
    const mix = (x) => {
      h = Math.imul(h ^ (x | 0), 16777619) >>> 0;
    };
    mix(decoded.channels);
    mix(decoded.frames);
    mix(decoded.sampleRate);
    const step = Math.max(1, Math.floor(decoded.frames / 4096));
    for (const ch of decoded.data) for (let i = 0; i < ch.length; i += step) mix(Math.round(ch[i] * 32767));
    return h.toString(36);
  },

  /** Which actions make sense for a file with these channels. */
  actionsFor(channels) {
    if (channels === 1) return ['keep', 'stereo'];
    if (channels === 2) return ['keep', 'sum', 'left', 'right'];
    return ['keep'];
  },

  /** Channel count after an action. */
  channelsAfter(channels, action) {
    if (action === 'sum' || action === 'left' || action === 'right') return 1;
    if (action === 'stereo') return 2;
    return channels;
  },

  // ---- Levels (gain staging) -----------------------------------------------------------------

  /**
   * The K-weighting filter of ITU-R BS.1770 at a sample rate: two biquads, a high shelf then a
   * high-pass, as [[b0, b1, b2, a1, a2], ...] (libebur128's formulas, so any rate works).
   */
  kWeighting(fs) {
    let K = Math.tan((Math.PI * 1681.974450955533) / fs);
    const Q1 = 0.7071752369554196;
    const Vh = 10 ** (3.999843853973347 / 20);
    const Vb = Vh ** 0.4996667741545416;
    let a0 = 1 + K / Q1 + K * K;
    const shelf = [(Vh + (Vb * K) / Q1 + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q1 + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q1 + K * K) / a0];
    K = Math.tan((Math.PI * 38.13547087602444) / fs);
    const Q2 = 0.5003270373238773;
    a0 = 1 + K / Q2 + K * K;
    const hp = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q2 + K * K) / a0];
    return [shelf, hp];
  },

  /**
   * What gain staging needs from decoded audio, measured once: per channel the K-weighted
   * energy of each 100 ms step and the sample peak, and the same for (L+R)/2 of a stereo file
   * (for 'sum'). levelsFor() turns it into loudness and peak for whatever gets imported.
   */
  levelStats(decoded) {
    if (!decoded || !decoded.frames) return null;
    const fs = decoded.sampleRate;
    const step = Math.max(1, Math.round(fs * 0.1));
    const steps = Math.ceil(decoded.frames / step);
    const [f1, f2] = StemLogic.kWeighting(fs);
    const chs = decoded.data;
    const sumToo = chs.length === 2;
    const outs = chs.map(() => ({ steps: new Float64Array(steps), peak: 0 }));
    const sum = sumToo ? { steps: new Float64Array(steps), peak: 0 } : null;
    const z = chs.map(() => [0, 0, 0, 0, 0, 0, 0, 0]); // x1 x2 y1 y2 (stage 1), then stage 2's
    const y = new Float64Array(chs.length);
    for (let i = 0; i < decoded.frames; i++) {
      const k = (i / step) | 0;
      for (let c = 0; c < chs.length; c++) {
        const x = chs[c][i];
        const a = x < 0 ? -x : x;
        if (a > outs[c].peak) outs[c].peak = a;
        const q = z[c];
        const s1 = f1[0] * x + f1[1] * q[0] + f1[2] * q[1] - f1[3] * q[2] - f1[4] * q[3];
        q[1] = q[0]; q[0] = x; q[3] = q[2]; q[2] = s1;
        const s2 = f2[0] * s1 + f2[1] * q[4] + f2[2] * q[5] - f2[3] * q[6] - f2[4] * q[7];
        q[5] = q[4]; q[4] = s1; q[7] = q[6]; q[6] = s2;
        y[c] = s2;
        outs[c].steps[k] += s2 * s2;
      }
      if (sumToo) {
        const m = (y[0] + y[1]) * 0.5;
        sum.steps[k] += m * m;
        const r = Math.abs((chs[0][i] + chs[1][i]) * 0.5);
        if (r > sum.peak) sum.peak = r;
      }
    }
    return { sampleRate: fs, step, channels: outs, sum };
  },

  /** Stats of two mono files as one stereo item (an L/R pair). */
  pairStats(left, right) {
    if (!left || !right) return null;
    return { sampleRate: left.sampleRate, step: left.step, channels: [left.channels[0], right.channels[0]], sum: null };
  },

  /**
   * Integrated loudness (LUFS, BS.1770: 400 ms blocks every 100 ms, gated at -70 LUFS and then
   * 10 LU under the mean) and sample peak (dBFS) of what an action brings in. `side` picks one
   * channel of a pair kept as two monos ('left' | 'right'). -> { lufs, peakDb } (-Infinity if
   * silent), or null with no stats.
   */
  levelsFor(stats, action = 'keep', side = null) {
    if (!stats) return null;
    const ch = stats.channels;
    let parts; // [[{ steps, peak }, weight], ...]
    if (side === 'left' || (action === 'left')) parts = [[ch[0], 1]];
    else if (side === 'right' || action === 'right') parts = [[ch[1] ?? ch[0], 1]];
    else if (action === 'sum') parts = [[stats.sum ?? ch[0], 1]];
    else if (action === 'stereo') parts = [[ch[0], 2]];
    else parts = ch.map((c) => [c, 1]);
    const n = Math.max(...parts.map(([p]) => p.steps.length));
    const blocks = [];
    for (let b = 0; b + 4 <= Math.max(n, 4); b++) {
      let e = 0;
      for (const [p, w] of parts) for (let j = b; j < b + 4; j++) e += w * (p.steps[j] ?? 0);
      blocks.push(e / (4 * stats.step));
    }
    const lk = (e) => -0.691 + 10 * Math.log10(e);
    const gated = (list, floor) => list.filter((e) => e > 0 && lk(e) > floor);
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    let pass = gated(blocks, -70);
    let lufs = -Infinity;
    if (pass.length) {
      const rel = lk(mean(pass)) - 10;
      pass = gated(pass, rel);
      if (pass.length) lufs = lk(mean(pass));
    }
    const peak = Math.max(...parts.map(([p]) => p.peak));
    return { lufs, peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
  },

  /** Targets per category: LUFS for 'loudness', dBFS sample peak for 'peak'. refs: left alone. */
  GAIN_TARGETS: {
    loudness: { drums: -20, perc: -24, bass: -20, guitars: -22, keys: -22, synths: -22, strings: -22, vocals: -20, fx: -26, other: -22 },
    peak: { drums: -6, perc: -10, bass: -8, guitars: -10, keys: -10, synths: -10, strings: -10, vocals: -8, fx: -12, other: -10 },
  },

  /**
   * The clip gain that takes `levels` to `target`: by loudness (never pushing the peak over
   * `ceiling` dBFS) or by peak. Never more than `maxBoost` up or `maxCut` down; under 0.1 dB is 0.
   * -> { gain, limit: null | 'ceiling' | 'boost' | 'cut' }, or null when it can't be measured.
   */
  gainFor(levels, target, { mode = 'loudness', ceiling = -1, maxBoost = 12, maxCut = 30 } = {}) {
    if (!levels || typeof target !== 'number') return null;
    const level = mode === 'peak' ? levels.peakDb : levels.lufs;
    if (!Number.isFinite(level)) return null;
    let gain = target - level;
    let limit = null;
    if (mode !== 'peak' && Number.isFinite(levels.peakDb) && levels.peakDb + gain > ceiling) {
      gain = ceiling - levels.peakDb;
      limit = 'ceiling';
    }
    if (gain > maxBoost) { gain = maxBoost; limit = 'boost'; }
    if (gain < -maxCut) { gain = -maxCut; limit = 'cut'; }
    gain = Math.round(gain * 10) / 10;
    return { gain: Math.abs(gain) < 0.1 ? 0 : gain, limit };
  },

  // ---- Conversion ---------------------------------------------------------------------------

  /**
   * Apply an action to decoded audio. 'sum' averages L and R (for fake stereo that is the
   * same audio at the same level); 'left'/'right' keep one side; 'stereo' copies a mono
   * channel to both sides. Returns new decoded audio, or the same one for 'keep'.
   */
  convert(decoded, action) {
    const d = decoded.data;
    const out = (data) => ({ ...decoded, channels: data.length, data });
    if (action === 'keep') return decoded;
    if (action === 'left') return out([d[0]]);
    if (action === 'right') return out([d[1] ?? d[0]]);
    if (action === 'stereo') return out([d[0], new Float32Array(d[0])]);
    if (action === 'sum') {
      const m = new Float32Array(decoded.frames);
      for (let i = 0; i < m.length; i++) m[i] = (d[0][i] + d[1][i]) * 0.5;
      return out([m]);
    }
    throw new Error(`unknown action ${action}`);
  },

  /** Two mono files -> one stereo file. Lengths may differ: the shorter is padded with silence. */
  mergePair(left, right) {
    if (left.sampleRate !== right.sampleRate) throw new Error('left and right files have different sample rates');
    const frames = Math.max(left.frames, right.frames);
    const pad = (a) => {
      if (a.length === frames) return a;
      const b = new Float32Array(frames);
      b.set(a);
      return b;
    };
    return { ...left, frames, channels: 2, bits: Math.max(left.bits, right.bits), float: left.float || right.float, data: [pad(left.data[0]), pad(right.data[0])] };
  },

  // ---- Encoding -----------------------------------------------------------------------------

  /**
   * Decoded audio -> WAV bytes. Keeps the bit depth: 16/24/32-bit integer or 32-bit float
   * (64-bit float and 8-bit are written as 32-bit float and 16-bit).
   */
  encodeWav(decoded) {
    const float = decoded.float || decoded.bits === 64;
    const bits = float ? 32 : decoded.bits === 8 ? 16 : decoded.bits;
    const bytesPer = bits / 8;
    const ch = decoded.channels;
    const frames = decoded.frames;
    const dataLen = frames * ch * bytesPer;
    const buf = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    dv.setUint32(4, 36 + dataLen, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, float ? 3 : 1, true);
    dv.setUint16(22, ch, true);
    dv.setUint32(24, decoded.sampleRate, true);
    dv.setUint32(28, decoded.sampleRate * ch * bytesPer, true);
    dv.setUint16(32, ch * bytesPer, true);
    dv.setUint16(34, bits, true);
    str(36, 'data');
    dv.setUint32(40, dataLen, true);
    const clamp = (x) => (x > 1 ? 1 : x < -1 ? -1 : x);
    let write;
    if (float) write = (o, x) => dv.setFloat32(o, x, true);
    else if (bits === 16) write = (o, x) => dv.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(clamp(x) * 32768))), true);
    else if (bits === 24)
      write = (o, x) => {
        const v = Math.max(-8388608, Math.min(8388607, Math.round(clamp(x) * 8388608)));
        dv.setUint8(o, v & 0xff);
        dv.setUint8(o + 1, (v >> 8) & 0xff);
        dv.setUint8(o + 2, (v >> 16) & 0xff);
      };
    else write = (o, x) => dv.setInt32(o, Math.max(-2147483648, Math.min(2147483647, Math.round(clamp(x) * 2147483648))), true);
    for (let i = 0, o = 44; i < frames; i++) for (let c = 0; c < ch; c++, o += bytesPer) write(o, decoded.data[c][i]);
    return new Uint8Array(buf);
  },

  // ---- Labels -------------------------------------------------------------------------------

  VERDICT_LABEL: {
    mono: 'Mono',
    fake: 'Stereo, same on both sides',
    left: 'Stereo, left side only',
    right: 'Stereo, right side only',
    stereo: 'True stereo',
    silent: 'Silent',
    multi: 'Multichannel',
    unknown: 'Not analyzed',
    pair: 'L/R pair',
  },

  ACTION_LABEL: {
    keep: 'Keep as is',
    sum: 'Mono (L+R)',
    left: 'Mono (left)',
    right: 'Mono (right)',
    stereo: 'Stereo (dual mono)',
    merge: 'Merge to stereo',
    split: 'Keep as two monos',
    skip: "Don't import",
  },
};

globalThis.StemLogic = StemLogic;
