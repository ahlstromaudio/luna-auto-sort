// Session Prep: the song's tempo and key from LUNA's analysis of its stems. Pure functions, no
// DOM, no LUNA calls: analysis.js gathers the inputs, main.js applies the answer.
//
// Built on what LUNA 3.1.2 measurably gives (CLAUDE.md "LUNA's analysis, as measured"):
// - Tempo: every file has candidates { bpm, score, isConstant, ... }. Drums are reliable
//   (exactly 100 and 120, score ~5.8). Bass is not (112.5 at 100). Sustained stems answer a
//   fixed ~38 / ~43 / ~57 whatever the song, and that noise can score highest in its file.
//   So tempo is weighted heavily toward drums and perc, and the noise band is ignored.
// - Key: LUNA runs no key analysis. Detect Chords stores plain chord symbols per file ("Dm7",
//   "Am7♭5"), so the key is estimated from chord tones weighted by how long each chord lasts.

(() => {
  // ---- Notes and keys -------------------------------------------------------------------------

  const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const LETTER_FIFTHS = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
  const mod12 = (n) => ((n % 12) + 12) % 12;

  /** "C#", "Bb", "B♭", "f#" -> { letter, acc (+1 sharp, -1 flat), pc } or null. */
  function parseNote(text) {
    const m = /^([A-Ga-g])(##|bb|#|b|♯|♭|x)?$/.exec(String(text ?? '').trim());
    if (!m) return null;
    const letter = m[1].toUpperCase();
    const acc = { '#': 1, '♯': 1, '##': 2, x: 2, b: -1, '♭': -1, bb: -2 }[m[2] ?? ''] ?? 0;
    return { letter, acc, pc: mod12(LETTER_PC[letter] + acc) };
  }

  // Display spelling per pitch class: the one with fewer accidentals; a tie goes to sharps
  // (F# major over Gb major, D# minor over Eb minor), as the spec asks.
  const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MINOR_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const pretty = (s) => s.replace('#', '♯').replace(/([A-G])b/, '$1♭');

  /** A key as { pc, minor } -> "C♯ minor", "E♭ major". */
  function keyName(key, { ascii = false } = {}) {
    const root = (key.minor ? MINOR_NAMES : MAJOR_NAMES)[mod12(key.pc)];
    return `${ascii ? root : pretty(root)} ${key.minor ? 'minor' : 'major'}`;
  }

  /**
   * Parse a key name leniently: "C# minor", "C#m", "c#:min", "Db major", "Dbmaj", "A min",
   * "Am", "E♭". -> { pc, minor, letter, acc } or null.
   */
  function parseKey(text) {
    const s = String(text ?? '').trim();
    const m = /^([A-Ga-g](?:##|bb|#|b|♯|♭)?)\s*[:\s]?\s*(.*)$/.exec(s);
    if (!m) return null;
    const note = parseNote(m[1]);
    if (!note) return null;
    const raw = m[2].trim();
    const rest = raw.toLowerCase();
    let minor;
    if (raw === 'M' || rest === '' || /^(maj(or)?|ma|ion(ian)?)$/.test(rest)) minor = false;
    else if (/^(m|min(or)?|mi|-|aeolian)$/.test(rest)) minor = true;
    else return null;
    return { pc: note.pc, minor, letter: note.letter, acc: note.acc };
  }

  /**
   * The key signature LUNA's `setKeySignature` takes: { sharpsAndFlats (sharps > 0, flats < 0),
   * isMinor }. Follows the spelling given ("Gb major" -6, "F# major" 6), and respells a key
   * that would need more than 7 ("D# major" -> -3, as Eb major). Null for an unreadable name.
   */
  function keySignatureFor(name) {
    let k = typeof name === 'object' && name ? name : parseKey(name);
    if (!k) return null;
    // A key given by pitch class only takes its display spelling (Db major, C# minor).
    if (!k.letter) k = { ...parseNote(keyName(k, { ascii: true }).split(' ')[0]), minor: !!k.minor };
    let sf = LETTER_FIFTHS[k.letter] + 7 * k.acc - (k.minor ? 3 : 0);
    while (sf > 7) sf -= 12;
    while (sf < -7) sf += 12;
    return { sharpsAndFlats: sf, isMinor: k.minor };
  }

  /** The key a key signature names: { pc, minor }. */
  function keyFromSignature(sharpsAndFlats, isMinor) {
    const pcMajor = mod12(sharpsAndFlats * 7);
    return { pc: isMinor ? mod12(pcMajor - 3) : pcMajor, minor: !!isMinor };
  }

  const relativeOf = (k) => ({ pc: mod12(k.pc + (k.minor ? 3 : -3)), minor: !k.minor });
  const sameKey = (a, b) => !!a && !!b && a.pc === b.pc && a.minor === b.minor;

  // ---- Chords -----------------------------------------------------------------------------

  // Chord quality (what follows the root) -> intervals above the root. Checked in order.
  const QUALITIES = [
    [/^(m7b5|min7b5|-7b5|ø7?|half ?dim(inished)?)/, [0, 3, 6, 10]],
    [/^(dim7|°7|o7)/, [0, 3, 6, 9]],
    [/^(dim|°|o)(?!\w)/, [0, 3, 6]],
    [/^(aug|\+)/, [0, 4, 8]],
    [/^(mmaj7|mM7|m\(maj7\)|minmaj7)/, [0, 3, 7, 11]],
    [/^(maj9|M9|Δ9)/, [0, 4, 7, 11, 2]],
    [/^(maj7|M7|Δ7?|maj)(?!\w)/, [0, 4, 7, 11]],
    [/^(m9|min9|-9)/, [0, 3, 7, 10, 2]],
    [/^(m11|min11)/, [0, 3, 7, 10, 5]],
    [/^(m7|min7|-7)/, [0, 3, 7, 10]],
    [/^(m6|min6)/, [0, 3, 7, 9]],
    [/^(m|min|-)(?![a-z])/, [0, 3, 7]],
    [/^(sus2)/, [0, 2, 7]],
    [/^(7sus4|7sus)/, [0, 5, 7, 10]],
    [/^(sus4|sus)/, [0, 5, 7]],
    [/^(13|11|9)/, [0, 4, 7, 10, 2]],
    [/^7/, [0, 4, 7, 10]],
    [/^6/, [0, 4, 7, 9]],
    [/^5/, [0, 7]],
    [/^(add9|add2)/, [0, 4, 7, 2]],
    [/^$/, [0, 4, 7]],
  ];

  /**
   * A chord symbol as LUNA's Detect Chords writes it ("Am7♭5", "D#maj7", "C/E") ->
   * { root (pc), tones: [pcs], bass (pc|null) } or null for "N" (no chord) or unreadable text.
   * An unknown quality falls back to a major triad, a "m..." one to a minor triad.
   */
  function parseChord(text) {
    const s = String(text ?? '').trim().replace(/♭/g, 'b').replace(/♯/g, '#').replace(/\s+\(.*\)$/, '');
    if (!s || s === 'N' || s === 'X') return null;
    const m = /^([A-G](?:#|b)?)([^/]*)(?:\/([A-G](?:#|b)?))?$/.exec(s);
    if (!m) return null;
    const root = parseNote(m[1]).pc;
    const q = m[2].trim();
    let intervals = null;
    for (const [re, iv] of QUALITIES) {
      if (re.test(q)) {
        intervals = iv;
        break;
      }
    }
    if (!intervals) intervals = /^(m|min|-)/.test(q) ? [0, 3, 7] : [0, 4, 7];
    const tones = intervals.map((i) => mod12(root + i));
    if (/b9/.test(q)) tones.push(mod12(root + 1));
    if (/#9/.test(q)) tones.push(mod12(root + 3));
    if (/b13|#5/.test(q)) tones.push(mod12(root + 8));
    if (/#11|b5/.test(q) && !tones.includes(mod12(root + 6))) tones.push(mod12(root + 6));
    return { root, tones: [...new Set(tones)], bass: m[3] ? parseNote(m[3]).pc : null };
  }

  // Krumhansl-Kessler key profiles (C major, C minor).
  const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
  const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];

  function correlation(a, b) {
    const n = a.length;
    const ma = a.reduce((x, y) => x + y, 0) / n;
    const mb = b.reduce((x, y) => x + y, 0) / n;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i++) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return da && db ? num / Math.sqrt(da * db) : 0;
  }

  /** The largest share of a pitch-class histogram that one major scale holds (0-1). */
  function bestScaleFit(hist) {
    const total = hist.reduce((a, b) => a + b, 0);
    if (!total) return 0;
    let best = 0;
    for (let pc = 0; pc < 12; pc++) best = Math.max(best, MAJOR_SCALE.reduce((s, i) => s + hist[mod12(pc + i)], 0));
    return best / total;
  }

  /** How much each category's chords count toward the key. Drums, perc and fx say nothing. */
  const KEY_WEIGHTS = { keys: 2, guitars: 2, synths: 2, strings: 2, bass: 1.5, vocals: 1, drums: 0, perc: 0, fx: 0, refs: 0 };

  /**
   * Estimate the song's key from detected chords.
   * stems: [{ name, category, segments: [{ name, start, end }] }] (seconds).
   * -> null when there is nothing to go on, else {
   *      key: { pc, minor }, name, alternative (the relative key, offered when close),
   *      ranked: [{ key, name, score }] (24 keys), confidence (0-1), stems: [{ name, chords, seconds }]
   *    }
   * Chord tones are weighted by duration and category; the root counts half again, and a slash
   * chord's bass once more. The pitch-class profile is then correlated with the 24 keys.
   */
  function estimateKey(stems, { weights = KEY_WEIGHTS, relativeWithin = 0.2, scaleWeight = 2, rootWeight = 0.5 } = {}) {
    const hist = new Array(12).fill(0);
    const used = [];
    for (const st of stems ?? []) {
      const w = weights[st.category] ?? 1;
      if (!w) continue;
      const own = new Array(12).fill(0);
      let seconds = 0;
      let chords = 0;
      for (const seg of st.segments ?? []) {
        const c = parseChord(seg.name);
        const d = Math.max(0, (seg.end ?? 0) - (seg.start ?? 0));
        if (!c || !d) continue;
        for (const pc of c.tones) own[pc] += d;
        own[c.root] += d * rootWeight; // the root counts a little extra
        if (c.bass !== null) own[c.bass] += d * 0.5;
        seconds += d;
        chords++;
      }
      if (!chords) continue;
      // A stem whose chords fit no one scale is likely misdetected (round 4's electric piano:
      // Em, D#maj7, Am7♭5 in a C major song). It counts by how well it fits its best scale.
      const fit = bestScaleFit(own);
      const trust = fit ** 4;
      for (let i = 0; i < 12; i++) hist[i] += w * trust * own[i];
      used.push({ name: st.name, category: st.category, chords, seconds, fit });
    }
    if (!hist.some((v) => v > 0)) return null;
    const total = hist.reduce((a, b) => a + b, 0);
    const ranked = [];
    for (let pc = 0; pc < 12; pc++) {
      for (const minor of [false, true]) {
        const prof = minor ? MINOR_PROFILE : MAJOR_PROFILE;
        const rotated = hist.map((_, i) => hist[mod12(i + pc)]);
        // Profile correlation alone leans on which chord roots repeat most; a noisy stem's
        // repeated chord can pull it a fifth away. The share of the notes that sit in the key's
        // scale anchors it (C major and A minor share a scale; the profile picks between them).
        const inScale = (minor ? MINOR_SCALE : MAJOR_SCALE).reduce((s, i) => s + rotated[i], 0) / total;
        ranked.push({ key: { pc, minor }, score: correlation(rotated, prof) + scaleWeight * (inScale - 1) });
      }
    }
    ranked.sort((a, b) => b.score - a.score);
    for (const r of ranked) r.name = keyName(r.key);
    const best = ranked[0];
    const relative = relativeOf(best.key);
    const rel = ranked.find((r) => sameKey(r.key, relative));
    // Relative keys share every note, so they're often close: offer the other one when it is
    // within `relativeWithin` of the best (by correlation, mapped to 0-1).
    const to01 = (s) => (s + 1) / 2;
    const alternative = rel && to01(rel.score) >= to01(best.score) * (1 - relativeWithin) ? { key: rel.key, name: rel.name } : null;
    // Confidence: how far the best stands above the best key that isn't it or its relative.
    const other = ranked.find((r) => !sameKey(r.key, best.key) && !sameKey(r.key, relative));
    const confidence = Math.max(0, Math.min(1, (best.score - (other?.score ?? 0)) * 2));
    return { key: best.key, name: best.name, alternative, ranked, confidence, stems: used };
  }

  // ---- Tempo --------------------------------------------------------------------------------

  /** How much each category's tempo counts. Drums decide; bass and the rest only help. */
  // Reference mixes count for nothing: a demo or rough mix can be another tempo or key.
  const TEMPO_WEIGHTS = { drums: 6, perc: 4, bass: 1, guitars: 0.5, keys: 0.5, synths: 0.5, strings: 0.25, vocals: 0.5, fx: 0, refs: 0 };
  // Sustained stems answer these whatever the song's tempo (measured at 100 and 120 BPM).
  const NOISE_BANDS = [[36.5, 39.5], [41.5, 44.5], [55.5, 58.5]];
  const isNoise = (bpm) => NOISE_BANDS.some(([lo, hi]) => bpm >= lo && bpm <= hi);
  const fold = (bpm, min) => {
    let b = bpm;
    while (b < min) b *= 2;
    while (b >= min * 2) b /= 2;
    return b;
  };
  const roundBpm = (bpm) => (Math.abs(bpm - Math.round(bpm)) <= 0.05 ? Math.round(bpm) : Math.round(bpm * 100) / 100);

  /**
   * Estimate the song's tempo from each stem's tempo candidates.
   * stems: [{ name, category, candidates: [{ bpm, score, isConstant, clamped }] }]
   * -> null with nothing usable, else {
   *      bpm, half, double, agreement (0-1), uncertain, from: [category names that agree],
   *      rhythmic (true when drums or perc took part), changing (stems whose best guess isn't constant),
   *      stems: [{ name, category, bpm (its best usable guess), agrees }]
   *    }
   * Each candidate votes `categoryWeight × score / (sum of that stem's scores)`. Votes are
   * folded into one octave ([tempoMin, 2·tempoMin)) and clustered within 1%. The winning
   * cluster's bpm is its strongest vote's own, unfolded bpm, so the detector's octave choice
   * for the drums stands; half and double time are offered.
   */
  function estimateTempo(stems, { tempoMin = 70, weights = TEMPO_WEIGHTS, tolerance = 0.01 } = {}) {
    const votes = [];
    const per = [];
    let total = 0;
    let changing = 0;
    for (const st of stems ?? []) {
      const w = weights[st.category] ?? 0.5;
      const cands = (st.candidates ?? []).filter((c) => Number.isFinite(c.bpm) && c.bpm > 0 && !isNoise(c.bpm));
      if (!w || !cands.length) {
        per.push({ name: st.name, category: st.category, bpm: null, agrees: false });
        continue;
      }
      const sum = cands.reduce((s, c) => s + Math.max(0, c.score ?? 1), 0) || cands.length;
      for (const c of cands) {
        const v = (w * Math.max(0, c.score ?? 1)) / sum * (c.clamped ? 0.5 : 1);
        votes.push({ stem: st, bpm: c.bpm, folded: fold(c.bpm, tempoMin), v });
        total += v;
      }
      if (cands[0].isConstant === 0 || cands[0].isConstant === false) changing++;
      per.push({ name: st.name, category: st.category, bpm: cands[0].bpm, agrees: false });
    }
    if (!votes.length || !total) return null;
    // Cluster folded votes: each vote joins the first cluster within tolerance of its center.
    const clusters = [];
    for (const vote of [...votes].sort((a, b) => b.v - a.v)) {
      const c = clusters.find((k) => Math.abs(k.center - vote.folded) <= k.center * tolerance);
      if (c) {
        c.votes.push(vote);
        c.weight += vote.v;
      } else clusters.push({ center: vote.folded, votes: [vote], weight: vote.v });
    }
    clusters.sort((a, b) => b.weight - a.weight);
    const win = clusters[0];
    const top = win.votes[0]; // strongest vote: its own octave
    const bpm = roundBpm(top.bpm);
    const agreeing = new Set(win.votes.map((v) => v.stem));
    for (const p of per) p.agrees = [...agreeing].some((s) => s.name === p.name && s.category === p.category);
    const agreement = win.weight / total;
    const rhythmic = win.votes.some((v) => v.stem.category === 'drums' || v.stem.category === 'perc');
    const from = [...new Set(win.votes.map((v) => v.stem.category))];
    return {
      bpm,
      half: roundBpm(bpm / 2),
      double: roundBpm(bpm * 2),
      agreement,
      uncertain: agreement < 0.5 || !rhythmic,
      rhythmic,
      from,
      changing,
      stems: per,
    };
  }

  // ---- Keeping clips in place ------------------------------------------------------------------

  /**
   * Clips whose start moved in time across a tempo change, and where to put them back.
   * before: [{ id, startSec }] recorded before; now: [{ id, startSec }] after; tickAtSeconds:
   * the new tempo map's seconds -> tick. -> [{ id, toTick }] for those that moved more than
   * `toleranceSec`.
   */
  function clipFixes(before, now, tickAtSeconds, { toleranceSec = 0.001 } = {}) {
    const after = new Map(now.map((c) => [c.id, c.startSec]));
    const out = [];
    for (const c of before) {
      const s = after.get(c.id);
      if (s === undefined || Math.abs(s - c.startSec) <= toleranceSec) continue;
      out.push({ id: c.id, toTick: Math.round(tickAtSeconds(c.startSec)) });
    }
    return out;
  }

  /**
   * What to do with each clip after a tempo change, so the audio sounds as it did. `before`:
   * [{ id, startSec, endSec, srcSec, audio }] under the old tempo, where `srcSec` is the clip's
   * source span in seconds; `now`: [{ id, startSec, endSec }] under the new one.
   *
   * - An audio clip that played at its own speed (its length equalled its source span) and whose
   *   length in seconds changed was stretched by LUNA (its length follows beats, fact 73):
   *   `{ action: 'relength', startTick, stopTick }` puts it back at its old time and length.
   * - Any other clip whose start moved in time: `{ action: 'move', toTick }`.
   * - A clip that was already stretched and changed length is the user's own stretch:
   *   `{ action: 'stretched' }`, left alone and reported.
   */
  function clipRestores(before, now, tickAtSeconds, { toleranceSec = 0.002 } = {}) {
    const after = new Map(now.map((c) => [c.id, c]));
    const near = (a, b, len = 0) => Math.abs(a - b) <= Math.max(toleranceSec, len * 0.0005);
    const out = [];
    for (const c of before) {
      const n = after.get(c.id);
      if (!n) continue;
      const len = c.endSec - c.startSec;
      const lenChanged = Number.isFinite(c.endSec) && Number.isFinite(n.endSec) && !near(n.endSec - n.startSec, len, len);
      if (c.audio && lenChanged) {
        if (c.srcSec > 0 && near(len, c.srcSec, len)) {
          out.push({ id: c.id, action: 'relength', startTick: Math.round(tickAtSeconds(c.startSec)), stopTick: Math.round(tickAtSeconds(c.endSec)) });
        } else out.push({ id: c.id, action: 'stretched' });
        continue;
      }
      if (!near(n.startSec, c.startSec)) out.push({ id: c.id, action: 'move', toTick: Math.round(tickAtSeconds(c.startSec)) });
    }
    return out;
  }


  /**
   * What a sort could set, from the estimate and the session now: { bpm, key } (either may be
   * null), or null when there's nothing to offer. Nothing once Session Prep has applied a song to
   * this session (`applied`), and nothing it can't stand behind: an uncertain tempo, a session
   * with a built tempo map (more than one event), or a value the session already has.
   * `tempo` from estimateTempo, `key` from estimateKey, `now` from SongSession.current.
   */
  function offerAfterSort({ tempo = null, key = null, now = null, applied = null } = {}) {
    if (applied && (applied.tempo || applied.key)) return null;
    const bpm = tempo && !tempo.uncertain && (now?.tempoEvents ?? 1) <= 1 && !(now?.bpm && Math.abs(now.bpm - tempo.bpm) < 0.05) ? tempo.bpm : null;
    const k = key && !sameKey(now?.key, key.key) ? key : null;
    return bpm || k ? { bpm, key: k } : null;
  }

  globalThis.SongLogic = {
    offerAfterSort,
    clipRestores,
    parseNote,
    parseKey,
    keyName,
    keySignatureFor,
    keyFromSignature,
    relativeOf,
    sameKey,
    parseChord,
    estimateKey,
    KEY_WEIGHTS,
    estimateTempo,
    TEMPO_WEIGHTS,
    isNoise,
    roundBpm,
    clipFixes,
  };
})();
