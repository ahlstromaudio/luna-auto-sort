// Session Prep: engine logic with no DOM, so tests can run it against Luna.MockEngine.
//
// A track is first classified into a category (Drums, Vocals, ...):
//   1. a category you set (or a sort set), saved in the session, so it survives recoloring;
//   2. by color: LUNA colors tracks by the instrument it recognizes, and the add-on learns
//      which color means which category;
//   3. by name keywords ("Kick In", "BGV 2", "Rhodes") when the color is unknown.
// Then the active preset decides where it goes. A preset is an ordered list of rules, each
// with up to three conditions (category, name keywords, exact color; all given ones must
// hold) and a destination folder path such as "Vocals/BGVs". The first matching rule wins,
// so specific rules (BGVs, Doubles) sit above general ones (any vocal). A sorted track takes
// its folder's color, so a lead, a double and a BGV are all "vocals" but read apart.

const CATEGORIES = [
  { id: 'drums',   folder: 'Drums',   color: 0xFFD9534F },
  { id: 'perc',    folder: 'Perc',    color: 0xFFE8884A },
  { id: 'bass',    folder: 'Bass',    color: 0xFF8E5BD9 },
  { id: 'guitars', folder: 'Guitars', color: 0xFFE0B341 },
  { id: 'keys',    folder: 'Keys',    color: 0xFF4AA3DF },
  { id: 'synths',  folder: 'Synths',  color: 0xFF3FC1B0 },
  { id: 'strings', folder: 'Strings & Horns', color: 0xFFB08A5B },
  { id: 'vocals',  folder: 'Vocals',  color: 0xFF5CB85C },
  { id: 'fx',      folder: 'FX',      color: 0xFF9A9A9A },
  // Reference mixes (a rough mix, the client's mix, a master): kept out of the mix, in a muted folder.
  { id: 'refs',    folder: 'Reference', color: 0xFF6E6E6E },
];

// Reference mixes. Strong phrases win even over an instrument word ("Rough Mix Vocal Up");
// weak words decide only when nothing else in the name does ("Ref Vox" is a vocal).
const REF_STRONG = /\b(references?|ref mix|rough mix|client mix|full mix|stereo mix|2 ?mix|two ?track|pre ?master|mastered|mix ?down|(vocal|vox) (up|down))\b/;
const REF_WEAK = /\b(refs?|rough|demo|master|mix)\b/;
// A folder for reference mixes in a template: "Ref", "REFS", "Reference", "Reference Tracks".
const REF_FOLDER = /\b(refs?|references?)\b/;

// Checked in order; the first match wins. Patterns run on a normalized name: camelCase and
// digits split, punctuation turned to spaces, lower case ("KickIn_02" -> "kick in 02").
const NAME_RULES = [
  ['drums',   /\b(kick|kik|bd|snare|snr|sn|hi ?hats?|hh|hat|toms?|floor ?tom|rack ?tom|ft|oh|overheads?|ohs|rooms?|cymbals?|ride|crash|drums?|kit|clap|rim|trash|break)\b/],
  ['perc',    /\b(perc(ussion)?|shakers?|tamb(ourine)?|congas?|bongos?|cowbell|claves?|triangle|cabasa|timbales?|guiro|woodblock|djembe|cajon)\b/],
  ['bass',    /\b(bass|bs|sub|808|di bass|bass di|bass amp|upright|moog bass)\b/],
  ['guitars', /\b(gtrs?|guitars?|gtr|ac gtr|egtr|agtr|strat|tele|les ?paul|nylon|banjo|mandolin|uke|ukulele|pedal ?steel)\b/],
  ['keys',    /\b(keys?|piano|pno|pn|rhodes|wurli(tzer)?|organ|b3|hammond|epiano|ep|clav|celeste|harpsichord|mellotron)\b/],
  ['synths',  /\b(synths?|syn|pads?|arps?|arpeggio|plucks?|lead synth|saw|juno|prophet|moog|minimoog|poly|dx-?\d*|jupiter|serum|sylenth|omnisphere|ob-?x|op-?1|virus)\b/],
  ['strings', /\b(strings?|str|violins?|vln|viola|cello|vc|orch|orchestra|brass|horns?|trumpets?|tpt|trombones?|tbn|sax|saxophone|flutes?|clarinet|woodwinds?|harp)\b/],
  ['vocals',  /\b(vox|vocals?|voc|vx|lv|ld vox|lead vocal|bgvs?|bvs?|backing|background|harm(ony|onies|s)?|adlibs?|ad libs?|dbl|double|doubles|choir|chorus vox|talkbox|vocoder|verse vox|hook|oohs?|aahs?)\b/],
  ['fx',      /\b(fx|sfx|risers?|impacts?|sweeps?|downlifters?|uplifters?|whoosh|reverse|rev|noise|atmos|atmosphere|ambience|foley|vinyl)\b/],
];

// Descriptor words that say how something was played or recorded, not what it is. They decide
// only when no word in NAME_RULES does: "Acoustic Piano" is keys, "String Stab" is strings,
// but "Acoustic" alone is a guitar and "Stab" alone a synth.
const WEAK_NAME_RULES = [
  ['guitars', /\b(acoustic|elec|electric|amp|riff)\b/],
  ['synths',  /\b(stabs?|chords?)\b/],
];

// Sub-folders LUNA doesn't recognize on its own. Used to build a preset from a template's
// folder names ("BGVs" inside "Vocals" -> a rule: vocals + "bgv, bv, backing, ...").
const SUBTYPES = [
  { re: /\b(bgv|bv|bg|backing|background|bkg)s?\b|\bbacking vox\b/, category: 'vocals', keywords: 'bgv, bv, backing, background, bkg, oohs, aahs', color: 0xFF2BB5A0 },
  { re: /\bharm/, category: 'vocals', keywords: 'harm, harmony, harmonies', color: 0xFF8BD16A },
  { re: /\bad ?libs?\b/, category: 'vocals', keywords: 'adlib, ad lib', color: 0xFFC9D43A },
  { re: /\b(dbl|dbls|doubles?|dubs?)\b/, category: 'vocals', keywords: 'dbl, double, dub', color: 0xFF3E9E5A },
  // `catchAll`: with no plain folder for the category, its unnamed tracks go here (a vocal
  // stem called "Vocal 1" is a lead more often than anything else).
  { re: /\b(lead|leads|lv|main)\b/, category: 'vocals', keywords: 'lead, ld, lv, main', color: 0xFF5CB85C, catchAll: true },
  { re: /\bkicks?\b/, category: 'drums', keywords: 'kick, kik, bd, bass drum' },
  { re: /\bsnares?\b/, category: 'drums', keywords: 'snare, snr, sn' },
  { re: /\btoms?\b/, category: 'drums', keywords: 'tom, toms, ft, floor' },
  { re: /\b(oh|ohs|overheads?|cymbals?)\b/, category: 'drums', keywords: 'oh, overhead, cymbal, ride, crash' },
  { re: /\brooms?\b/, category: 'drums', keywords: 'room' },
  { re: /\b(hats?|hh|hi ?hats?)\b/, category: 'drums', keywords: 'hat, hh, hihat, hi hat' },
  { re: /\b(acoustic|ac|agtr)\b/, category: 'guitars', keywords: 'acoustic, ac, agtr, nylon' },
  { re: /\b(electric|elec|egtr)\b/, category: 'guitars', keywords: 'elec, electric, egtr, amp' },
];

// LUNA's instrument detection, both the track's `instrumentDetermined` and the file's
// `analysis.instrument`, uses these 14 names (measured in LUNA 3.1.2, 2026-12-02). Keys are
// lower case. `null` means LUNA had no answer: the track falls through to color and name.
// Settings can override any entry, and map labels this table doesn't know.
const INSTRUMENT_MAP = {
  bass: 'bass',
  drums: 'drums',
  'acoustic guitar': 'guitars',
  'electric guitar': 'guitars',
  guitar: 'guitars',
  organ: 'keys',
  'acoustic piano': 'keys',
  'electric piano': 'keys',
  keys: 'keys',
  strings: 'strings',
  synths: 'synths',
  vocal: 'vocals',
  misc: null,
  undefined: null,
};

// The order tracks take inside a folder, per category: one line per category, slots separated
// by commas, alternatives within a slot by "/". A track takes the first slot its name matches;
// tracks matching none go after the rest. Ties keep the names' natural order (Tom 1, Tom 2,
// Tom 10). Editable in Settings ("Track order inside folders").
const TRACK_ORDER_TEXT = [
  'Drums: kick/kik/bd/bass drum, snare/snr/sn, rim, hat/hats/hh/hihat/hi hat, tom/toms/ft, oh/ohs/overhead/cymbal, ride, crash, room/rooms/amb, clap, loop/break, drums/kit',
  'Perc: shaker, tamb/tambourine, conga, bongo, cowbell, clap, perc',
  'Bass: di, amp, sub/808, synth, bass',
  'Guitars: acoustic/ac/agtr/nylon, electric/elec/egtr, lead/solo, amp, di',
  'Keys: piano/pno, rhodes/ep/epiano, wurli, organ/b3/hammond, clav, keys',
  'Synths: pad, lead, arp, pluck, bass, synth',
  'Strings: violin/vln, viola, cello/vc, bass, strings, brass, horns, woodwind',
  'Vocals: lead/lv/main/ld, dbl/double/dub, harm/harmony, bgv/bv/backing/background, oohs/aahs, adlib/ad lib, vox fx',
  'FX: riser, impact, sweep, reverse, noise, atmos',
].join('\n');

// Song sections, in song order: slots by comma, other names for a slot by "/". Inside a track
// order slot (all the leads, say), tracks naming a section sit in this order, so every chorus
// lead stays together. Names are whole words; "Pre Chorus" wins over the "Chorus" inside it.
// Editable in Settings ("Song sections").
const SECTION_ORDER_TEXT = 'intro, verse/vs/vrs/v, pre chorus/prechorus/pre/pc, chorus/chorous/hook/refrain/ch/chr/cho, post chorus/postchorus/post, bridge/br/middle 8, breakdown, outro/ending/tag';

const rid = () => Math.random().toString(36).slice(2, 10);

const DEFAULT_PRESET = {
  name: 'Default',
  createMissing: true,
  rules: [
    { category: 'vocals', keywords: 'bgv, bv, backing, background, bkg, oohs, aahs', color: null, dest: 'Vocals/BGVs' },
    { category: 'vocals', keywords: 'harm, harmony, harmonies', color: null, dest: 'Vocals/Harmonies' },
    { category: 'vocals', keywords: 'adlib, ad lib', color: null, dest: 'Vocals/Adlibs' },
    { category: 'vocals', keywords: 'dbl, double, dub', color: null, dest: 'Vocals/Doubles' },
    // No rule for reference mixes: they go to the session's Ref folder (Settings), see rows().
    ...CATEGORIES.filter((c) => c.id !== 'refs').map((c) => ({ category: c.id, keywords: '', color: null, dest: c.folder })),
  ],
};

const AddOnLogic = {
  INSTRUMENT_MAP,
  TRACK_ORDER_TEXT,
  SECTION_ORDER_TEXT,
  CATEGORIES,
  SUBTYPES,

  category(id) {
    return CATEGORIES.find((c) => c.id === id);
  },

  /** A fresh copy of the built-in preset, every rule with its own id. */
  defaultPreset() {
    return AddOnLogic.normalizePreset(structuredClone(DEFAULT_PRESET));
  },

  /** Fill in anything a stored or imported preset is missing. */
  normalizePreset(p) {
    return {
      name: String(p?.name || 'Untitled'),
      createMissing: p?.createMissing !== false,
      // 'deepest': of the rules that match, the deepest destination folder wins, then the one
      // with more conditions, then the higher one. 'top': the first match from the top.
      order: p?.order === 'top' ? 'top' : 'deepest',
      rules: (Array.isArray(p?.rules) ? p.rules : []).map((r) => ({
        id: r.id || rid(),
        category: r.category && AddOnLogic.category(r.category) ? r.category : null,
        keywords: String(r.keywords ?? ''),
        color: typeof r.color === 'number' ? r.color >>> 0 : null,
        dest: AddOnLogic.joinPath(AddOnLogic.splitPath(r.dest ?? '')),
      })),
    };
  },

  newRule(fields = {}) {
    return { id: rid(), category: null, keywords: '', color: null, dest: '', ...fields };
  },

  // ---- Names ----------------------------------------------------------------------------------

  /** "KickIn_02" -> "kick in 02". */
  normalizeName(name) {
    return String(name ?? '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Za-z])(\d)/g, '$1 $2')
      .replace(/(\d)([A-Za-z])/g, '$1 $2')
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim()
      .toLowerCase();
  },

  /** Category id from the track name, or null. */
  categoryFromName(name) {
    return AddOnLogic.nameCategory(name).category;
  },

  /**
   * Category from the track name, and whether the name clearly names an instrument (`strong`)
   * or only has a descriptor word such as "Acoustic" or "Stab" (WEAK_NAME_RULES).
   */
  nameCategory(name) {
    const n = AddOnLogic.normalizeName(name);
    if (!n) return { category: null, strong: false };
    if (REF_STRONG.test(n)) return { category: 'refs', strong: true };
    if (/\bbass ?drum\b/.test(n)) return { category: 'drums', strong: true }; // a drum part, not a bass
    for (const [id, re] of NAME_RULES) if (re.test(n)) return { category: id, strong: true };
    if (REF_WEAK.test(n)) return { category: 'refs', strong: true };
    for (const [id, re] of WEAK_NAME_RULES) if (re.test(n)) return { category: id, strong: false };
    return { category: null, strong: false };
  },

  /**
   * The category for one of LUNA's instrument labels. `overrides` ({ [lowercase label]:
   * categoryId or '' }) comes from Settings and wins over INSTRUMENT_MAP. `known` is false for
   * a label neither knows, so it can be listed for the user to map.
   */
  instrumentCategory(label, overrides = {}) {
    const k = typeof label === 'string' ? label.trim().toLowerCase() : '';
    if (!k) return { category: null, known: false };
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, k)) {
      const c = overrides[k];
      return { category: c && AddOnLogic.category(c) ? c : null, known: true };
    }
    if (Object.prototype.hasOwnProperty.call(INSTRUMENT_MAP, k)) return { category: INSTRUMENT_MAP[k], known: true };
    return { category: null, known: false };
  },

  /** "bgv, Ad Lib , harm" -> ["bgv", "ad lib", "harm"] */
  parseKeywords(text) {
    return String(text ?? '')
      .split(/[,;\n]/)
      .map((k) => AddOnLogic.normalizeName(k))
      .filter(Boolean);
  },

  /**
   * Does the name contain the keyword? A keyword matches at the start of a word, so "harm"
   * finds "Harmony 2" and "bgv" finds "BGVs". Keywords of 4+ letters also match with spaces
   * ignored, so "adlib" finds "Ad Lib" and "AdLib".
   */
  nameHasKeyword(name, keyword) {
    const n = AddOnLogic.normalizeName(name);
    const k = AddOnLogic.normalizeName(keyword);
    if (!n || !k) return false;
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}`).test(n)) return true;
    const compactK = k.replace(/ /g, '');
    if (compactK.length < 4) return false;
    // Spaces ignored, but still from the start of a word: "ad lib" yes, "charm" for "harm" no.
    for (let i = 0; i < n.length; i++) {
      if ((i === 0 || n[i - 1] === ' ') && n.slice(i).replace(/ /g, '').startsWith(compactK)) return true;
    }
    return false;
  },

  // ---- Colors ---------------------------------------------------------------------------------

  /** ARGB integer -> "#rrggbb". */
  hex(color) {
    if (typeof color !== 'number') return '';
    return '#' + ((color >>> 0) & 0xffffff).toString(16).padStart(6, '0');
  },

  /** Unsigned key for a color, so the same color always looks up the same entry. */
  colorKey(color) {
    return typeof color === 'number' ? String(color >>> 0) : '';
  },

  /**
   * What LUNA's own detection says about a track: the track's `instrumentDetermined` first
   * (set only by LUNA's own import of a new file), else its file's instrument analysis at or
   * above `minConfidence` (0-100). { category, label, known, via: 'luna'|'analysis' } or null.
   */
  lunaOpinion(track, { analysis = {}, instrumentMap = {}, minConfidence = 50 } = {}) {
    const label = track.instrumentDetermined?.value;
    if (label) return { ...AddOnLogic.instrumentCategory(label, instrumentMap), label, via: 'luna' };
    const a = analysis[track.id];
    if (a?.instrument && (a.confidence ?? 0) >= minConfidence) return { ...AddOnLogic.instrumentCategory(a.instrument, instrumentMap), label: a.instrument, via: 'analysis' };
    return null;
  },

  /**
   * Classify one track. First match wins:
   * 1. `saved`, { [trackId]: categoryId } from the session (your pick, or a sort's record);
   * 2. a name that clearly names an instrument (NAME_RULES);
   * 3. LUNA's detection (`lunaOpinion`: the track's label, else its file's analysis);
   * 4. the learned `colorMap`, { [colorKey]: categoryId };
   * 5. a descriptor-only name (WEAK_NAME_RULES).
   * Clear names beat LUNA because LUNA was confidently wrong on clearly named stems in testing
   * (synth -> Vocal, strings -> Keys); when the two disagree, `hint` carries LUNA's answer.
   * Returns { category, via, luna, hint } with via 'saved', 'name', 'luna', 'analysis',
   * 'color' or null.
   */
  classify(track, colorMap = {}, saved = {}, opts = {}) {
    const luna = AddOnLogic.lunaOpinion(track, opts);
    const done = (category, via) => ({
      category,
      via,
      luna,
      hint: via === 'name' && luna?.category && luna.category !== category ? { category: luna.category, label: luna.label } : null,
    });
    if (saved[track.id] && AddOnLogic.category(saved[track.id])) return { ...done(saved[track.id], 'saved'), hint: null };
    const name = AddOnLogic.nameCategory(track.name.value);
    if (name.category && name.strong) return done(name.category, 'name');
    if (luna?.category) return done(luna.category, luna.via);
    const fromColor = colorMap[AddOnLogic.colorKey(track.color.value)];
    if (fromColor && AddOnLogic.category(fromColor)) return done(fromColor, 'color');
    if (name.category) return done(name.category, 'name');
    return done(null, null);
  },

  /** LUNA labels on these rows that neither INSTRUMENT_MAP nor the user's mappings know. */
  unknownLabels(rows) {
    return [...new Set(rows.filter((r) => r.lunaLabel && !r.lunaKnown).map((r) => r.lunaLabel))].sort();
  },

  /**
   * Learn the color map from tracks LUNA labeled, else whose names say what they are. A color seen on
   * tracks of two different categories is left out and reported as a conflict. Tracks in
   * `skip` (ones the add-on has recolored) are ignored, so folder colors are never mistaken
   * for LUNA's instrument colors.
   */
  learnColors(session, colorMap = {}, { replace = false, skip = {}, instrumentMap = {} } = {}) {
    const seen = new Map();
    for (const t of session.visibleTracks) {
      if (skip[t.id]) continue;
      const key = AddOnLogic.colorKey(t.color.value);
      // LUNA colors a track by its own detection, so the track's LUNA label is what its color
      // means. A name only speaks for tracks LUNA didn't label.
      const label = t.instrumentDetermined?.value;
      const cat = label ? AddOnLogic.instrumentCategory(label, instrumentMap).category : AddOnLogic.categoryFromName(t.name.value);
      if (!key || !cat) continue;
      if (!seen.has(key)) seen.set(key, new Map());
      const counts = seen.get(key);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    const map = replace ? {} : { ...colorMap };
    const learned = [];
    const conflicts = [];
    for (const [key, counts] of seen) {
      if (counts.size > 1) {
        conflicts.push({ color: Number(key), categories: [...counts.keys()] });
        continue;
      }
      const [cat] = counts.keys();
      if (map[key] && map[key] !== cat && !replace) {
        conflicts.push({ color: Number(key), categories: [map[key], cat] });
        continue;
      }
      if (map[key] !== cat) learned.push({ color: Number(key), category: cat });
      map[key] = cat;
    }
    return { colorMap: map, learned, conflicts };
  },

  // ---- Folder paths ---------------------------------------------------------------------------

  splitPath(path) {
    return String(path ?? '').split('/').map((s) => s.trim()).filter(Boolean);
  },

  joinPath(segments) {
    return segments.join('/');
  },

  samePath(a, b) {
    return AddOnLogic.joinPath(AddOnLogic.splitPath(a)).toLowerCase() === AddOnLogic.joinPath(AddOnLogic.splitPath(b)).toLowerCase();
  },

  /** "Music/Vocals/BGVs" for a folder (by id), or null at the root. */
  pathOf(session, folderId) {
    const names = [];
    let id = folderId;
    for (let guard = 0; id && guard < 32; guard++) {
      const f = session.buses.byId(id);
      if (!f) break;
      names.unshift(f.name.value ?? '');
      id = f.folderUid.value;
    }
    return names.length ? AddOnLogic.joinPath(names) : null;
  },

  /** Every folder in the session with its path, in session order. */
  folderPaths(session) {
    const order = new Map(session.channelsInOrder.map((c, i) => [c.id, i]));
    return session.folders
      .map((f) => ({ folder: f, path: AddOnLogic.pathOf(session, f.id), depth: 0 }))
      .map((e) => ({ ...e, depth: AddOnLogic.splitPath(e.path).length }))
      .sort((a, b) => (order.get(a.folder.id) ?? 0) - (order.get(b.folder.id) ?? 0));
  },

  /**
   * The folder at `path`, or undefined. Case is ignored. A single name with no "/" also finds
   * a folder of that name nested anywhere, as long as only one folder has it.
   */
  resolvePath(session, path) {
    const all = AddOnLogic.folderPaths(session);
    const exact = all.find((e) => AddOnLogic.samePath(e.path, path));
    if (exact) return exact.folder;
    const segs = AddOnLogic.splitPath(path);
    if (segs.length !== 1) return undefined;
    const byLeaf = all.filter((e) => (e.folder.name.value ?? '').toLowerCase() === segs[0].toLowerCase());
    return byLeaf.length === 1 ? byLeaf[0].folder : undefined;
  },

  // ---- Presets --------------------------------------------------------------------------------

  /** Does this rule match? Every condition the rule sets must hold; a rule with none never matches. */
  ruleMatches(rule, track, info) {
    const hasCat = !!rule.category;
    const keywords = AddOnLogic.parseKeywords(rule.keywords);
    const hasColor = typeof rule.color === 'number';
    if (!hasCat && !keywords.length && !hasColor) return false;
    if (!AddOnLogic.splitPath(rule.dest).length) return false;
    if (hasCat && info.category !== rule.category) return false;
    if (hasColor && AddOnLogic.colorKey(track.color.value) !== AddOnLogic.colorKey(rule.color)) return false;
    // Keywords look in the name, and in LUNA's label when LUNA agrees on the category, so a
    // "Guitars/Acoustic" rule takes a track LUNA heard as "Acoustic Guitar" whatever its name.
    const texts = [track.name.value, info.luna?.category && info.luna.category === info.category ? info.luna.label : null].filter(Boolean);
    if (keywords.length && !keywords.some((k) => texts.some((t) => AddOnLogic.nameHasKeyword(t, k)))) return false;
    return true;
  },

  /**
   * The winning rule for a track: { rule, index } or null. With the preset's order 'top' it
   * is the first match. With 'deepest' (the default) it is the match whose destination folder
   * is deepest ("Vocals/BGVs" beats "Vocals", so rule order rarely matters), then the one
   * with more conditions, then the higher one. `depthOf(rule)` gives a rule's depth; pass one
   * that resolves folders, so a bare "BGVs" found at Vocals/BGVs counts as depth 2.
   */
  matchRule(preset, track, info, depthOf = (r) => AddOnLogic.splitPath(r.dest).length) {
    const rules = preset?.rules ?? [];
    if (preset?.order === 'top') {
      for (let i = 0; i < rules.length; i++) if (AddOnLogic.ruleMatches(rules[i], track, info)) return { rule: rules[i], index: i };
      return null;
    }
    let best = null;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!AddOnLogic.ruleMatches(rule, track, info)) continue;
      const score = [depthOf(rule), AddOnLogic.conditionCount(rule)];
      if (!best || score[0] > best.score[0] || (score[0] === best.score[0] && score[1] > best.score[1])) best = { rule, index: i, score };
    }
    return best ? { rule: best.rule, index: best.index } : null;
  },

  // ---- Learning keywords from corrections ----------------------------------------------------------

  // Words never worth learning: they say nothing about where a track goes.
  LEARN_SKIP: ['the', 'and', 'for', 'with', 'new', 'old', 'mix', 'take', 'comp', 'edit', 'edited', 'alt', 'version', 'ver', 'left', 'right', 'mono', 'stereo', 'bus', 'aux', 'dup', 'copy', 'part', 'clean', 'dry', 'wet', 'raw', 'tuned', 'main', 'song', 'bpm', 'mic', 'track'],

  /**
   * Words in a track name worth learning as a keyword, best first (at most `max`): not a number,
   * not 1-2 letters, not a word Session Prep already reads (an instrument or descriptor from the name
   * and sub-type rules, a bounce word, a song section, LEARN_SKIP). Words that fewer of `otherNames` use come
   * first, so "Little Diddys" offers "diddys" before "little" when other tracks say "little".
   */
  learnableWords(name, { sections = [], otherNames = [], max = 3 } = {}) {
    const sectionWords = new Set(sections.flat().filter((w) => w.length === 1).map((w) => w[0]));
    const bounce = new Set(AddOnLogic.BOUNCE_WORDS);
    const words = [...new Set(AddOnLogic.normalizeName(name).split(' '))].filter((w) =>
      w.length > 2 && !/^\d+$/.test(w) && !bounce.has(w) && !sectionWords.has(w) && !AddOnLogic.LEARN_SKIP.includes(w) && !AddOnLogic.nameCategory(w).category && !SUBTYPES.some((t) => t.re.test(w)));
    const uses = (w) => otherNames.filter((n) => AddOnLogic.nameHasKeyword(n, w)).length;
    return words
      .map((w, i) => ({ w, i, n: uses(w) }))
      .sort((a, b) => a.n - b.n || a.i - b.i)
      .slice(0, max)
      .map((x) => x.w);
  },

  /**
   * The preset after teaching `word` for `track`, which the user put in `dest`:
   * { preset, ruleId, made, movedFrom: [dest, ...] }, or null when the word wouldn't send it
   * there. The word leaves rules that send it somewhere else (so learning can also move a
   * keyword), then joins the first rule for `dest` that would then take the track (one that
   * already has keywords first); if none would, a new keyword-only rule for `dest` is made.
   * `sameDest(a, b)` compares destinations (pass one that resolves folders); `depthOf` as in
   * matchRule.
   */
  learnKeyword(preset, track, info, word, dest, { depthOf, sameDest = (a, b) => AddOnLogic.samePath(a, b) } = {}) {
    const w = AddOnLogic.normalizeName(word);
    if (!w || !dest) return null;
    const p = structuredClone(preset);
    const kw = (r) => AddOnLogic.parseKeywords(r.keywords);
    const movedFrom = [];
    for (const r of p.rules) {
      if (sameDest(r.dest, dest) || !kw(r).includes(w)) continue;
      r.keywords = kw(r).filter((k) => k !== w).join(', ');
      movedFrom.push(r.dest);
    }
    const lands = (q, id) => AddOnLogic.matchRule(q, track, info, depthOf)?.rule.id === id;
    const withWord = (r) => ({ ...r, keywords: [...kw(r), w].join(', ') });
    const candidates = p.rules.filter((r) => sameDest(r.dest, dest)).sort((a, b) => (kw(b).length > 0) - (kw(a).length > 0));
    for (const r of candidates) {
      const q = { ...p, rules: p.rules.map((x) => (x.id === r.id ? withWord(x) : x)) };
      if (lands(q, r.id)) return { preset: q, ruleId: r.id, made: false, movedFrom };
    }
    const made = AddOnLogic.newRule({ keywords: w, dest });
    // 'top' presets take the first match, so the new rule goes first; otherwise next to its folder's rules.
    const near = p.rules.findIndex((r) => sameDest(r.dest, dest));
    const at = p.order === 'top' ? 0 : near === -1 ? p.rules.length : near;
    const q = { ...p, rules: [...p.rules.slice(0, at), made, ...p.rules.slice(at)] };
    return lands(q, made.id) ? { preset: q, ruleId: made.id, made: true, movedFrom } : null;
  },

  /**
   * What to offer after the user put track `trackId` in `dest`: [{ word, preset, ruleId, made,
   * movedFrom }], best word first, empty when the rules already send it there or no word would.
   * `opts` is what rows() takes (categories, analysis, instrumentMap, minConfidence), plus
   * `sections` (parseSectionOrder) to skip section words.
   */
  suggestKeywords(session, preset, trackId, dest, colorMap = {}, { sections = [], ...opts } = {}) {
    const track = session.tracks.byId(trackId);
    if (!track || !dest) return [];
    const depthOf = AddOnLogic.depthIn(session);
    const sameDest = (a, b) => {
      if (AddOnLogic.samePath(a, b)) return true;
      const fa = AddOnLogic.resolvePath(session, a);
      return !!fa && fa === AddOnLogic.resolvePath(session, b);
    };
    const info = AddOnLogic.classify(track, colorMap, opts.categories ?? {}, opts);
    const now = AddOnLogic.matchRule(preset, track, info, depthOf);
    if (now && sameDest(now.rule.dest, dest)) return [];
    const otherNames = session.visibleTracks.filter((t) => t.id !== trackId).map((t) => t.name.value ?? '');
    return AddOnLogic.learnableWords(track.name.value, { sections, otherNames })
      .map((word) => ({ word, ...AddOnLogic.learnKeyword(preset, track, info, word, dest, { depthOf, sameDest }) }))
      .filter((x) => x.preset);
  },

  conditionCount(rule) {
    return (rule.category ? 1 : 0) + (AddOnLogic.parseKeywords(rule.keywords).length ? 1 : 0) + (typeof rule.color === 'number' ? 1 : 0);
  },

  /** A rule-depth function for a session: resolves each destination once. */
  depthIn(session) {
    const cache = new Map();
    return (rule) => {
      if (!cache.has(rule.dest)) {
        const f = AddOnLogic.resolvePath(session, rule.dest);
        cache.set(rule.dest, AddOnLogic.splitPath(f ? AddOnLogic.pathOf(session, f.id) : rule.dest).length);
      }
      return cache.get(rule.dest);
    };
  },

  /** Every visible track inside the folder at `path`, or in any folder below it. */
  tracksInFolder(session, path) {
    const folder = AddOnLogic.resolvePath(session, path);
    if (!folder) return [];
    const inside = (id) => {
      for (let guard = 0; id && guard < 32; guard++) {
        if (id === folder.id) return true;
        id = session.buses.byId(id)?.folderUid.value;
      }
      return false;
    };
    return session.visibleTracks.filter((t) => inside(t.folderUid.value)).map((t) => t.id);
  },

  /**
   * Build a preset from a template session's folders. Each folder whose name says what it
   * holds becomes a rule: sub-folders like "BGVs" or "Kick" get a category plus keywords,
   * folders like "Drums" or "Vocals" get a category alone. Specific rules go first, and for a
   * category with several plain folders the outermost wins. Folders it can't read are listed
   * in `unmatched` so you can add rules for them by hand.
   */
  presetFromSession(session, name = 'From session') {
    const specific = [];
    const general = [];
    const catchAll = [];
    const unmatched = [];
    for (const { folder, path, depth } of AddOnLogic.folderPaths(session)) {
      const leaf = AddOnLogic.normalizeName(folder.name.value);
      const sub = SUBTYPES.find((s) => s.re.test(leaf));
      if (sub) {
        if (!specific.some((r) => r.category === sub.category && r.keywords === sub.keywords)) {
          specific.push({ ...AddOnLogic.newRule({ category: sub.category, keywords: sub.keywords, dest: path }), rank: SUBTYPES.indexOf(sub) });
          if (sub.catchAll) catchAll.push({ rule: AddOnLogic.newRule({ category: sub.category, dest: path }), depth });
        }
        continue;
      }
      let cat = AddOnLogic.categoryFromName(folder.name.value);
      if (cat === 'refs' && !REF_FOLDER.test(leaf)) cat = null; // "MIX BUS", "MASTER" aren't for reference mixes
      if (cat) general.push({ rule: AddOnLogic.newRule({ category: cat, dest: path }), depth });
      else unmatched.push(path);
    }
    const seenCat = new Set();
    const generalRules = general
      .sort((a, b) => a.depth - b.depth)
      .filter(({ rule }) => (seenCat.has(rule.category) ? false : (seenCat.add(rule.category), true)))
      .map(({ rule }) => rule);
    // A category with only sub-folders (Lead / BGVs / Dbls, no "Vocals") still needs a rule for
    // tracks whose names say nothing more than "vocal": its catch-all sub-folder takes them.
    // The keyword rules have more conditions, so they still win for "BGV 2".
    for (const { rule } of catchAll.sort((a, b) => a.depth - b.depth)) {
      if (!seenCat.has(rule.category)) {
        seenCat.add(rule.category);
        generalRules.push(rule);
      }
    }
    // Specific rules in a fixed order, so "Lead Vox Dbl" reaches Doubles before Lead.
    const specificRules = specific.sort((a, b) => a.rank - b.rank).map(({ rank, ...r }) => r);
    return { preset: { name, createMissing: false, rules: [...specificRules, ...generalRules] }, unmatched };
  },

  // ---- Remembering a preset in the session ----------------------------------------------------
  // Saved inside the session itself, so a template remembers its preset and every session
  // made from the template opens with it.

  STORE_CONTEXT: 'com.ahlstromaudio.auto_sort',

  async sessionStore(session) {
    const store = session.storage.context(AddOnLogic.STORE_CONTEXT);
    await store.load();
    return store;
  },

  /** The preset name saved in this session, or null. */
  async rememberedPreset(session) {
    const store = await AddOnLogic.sessionStore(session);
    const v = store.value('session', 'preset').value;
    return typeof v === 'string' && v ? v : null;
  },

  async rememberPreset(session, name) {
    const store = await AddOnLogic.sessionStore(session);
    if (store.value('session', 'preset').value === undefined) await store.add('session', 'preset', name);
    else await store.set('session', 'preset', name);
  },

  /**
   * The artist and song this session is for, saved by New Mix, so stems imported later get their
   * names cleaned the same way (cleanName drops the artist and song). -> { artist, song } ('' when
   * unknown).
   */
  async mixInfo(session) {
    const store = await AddOnLogic.sessionStore(session);
    const get = (f) => {
      const v = store.value('session', f).value;
      return typeof v === 'string' ? v : '';
    };
    return { artist: get('artist'), song: get('song') };
  },

  async rememberMixInfo(session, { artist = '', song = '' } = {}) {
    const store = await AddOnLogic.sessionStore(session);
    for (const [f, v] of [['artist', String(artist ?? '').trim()], ['song', String(song ?? '').trim()]]) {
      if (!v) continue;
      if (store.value('session', f).value === undefined) await store.add('session', f, v);
      else await store.set('session', f, v);
    }
  },

  /**
   * Which template New Mix made this session from, for Group Manager (it applies the template's
   * group preset): record `newMix`, fields `templateUid`, `templateName`, and `at` (ISO text),
   * written last, once the run is over. A template saved from an earlier mix carries that mix's
   * record, so starting one empties `at`.
   */
  async rememberTemplate(session, { uid, name = '' }) {
    const store = await AddOnLogic.sessionStore(session);
    const put = async (f, v) => {
      const now = store.value('newMix', f).value;
      if (now === undefined) await store.add('newMix', f, v);
      else if (now !== v) await store.set('newMix', f, v);
    };
    await put('at', '');
    await put('templateUid', String(uid));
    await put('templateName', String(name ?? ''));
  },

  /** New Mix is over: stamp `at`, once per mix. */
  async markMixDone(session, at = new Date().toISOString()) {
    const store = await AddOnLogic.sessionStore(session);
    const done = !Number.isNaN(Date.parse(store.value('newMix', 'at').value)); // anything else is "not yet"
    if (store.value('newMix', 'templateUid').value && !done) await store.set('newMix', 'at', at);
  },

  // ---- Planning and sorting -------------------------------------------------------------------

  /**
   * Rows for the table: what each visible track is and where it would go.
   * `overrides` maps a track id to a destination path you picked by hand ('' skips it).
   * `categories` maps a track id to a saved category (see classify).
   */
  rows(session, preset, colorMap = {}, { overrides = {}, categories = {}, analysis = {}, instrumentMap = {}, minConfidence = 50, referenceDest = null } = {}) {
    const depthOf = AddOnLogic.depthIn(session);
    return session.visibleTracks.map((t) => {
      const info = AddOnLogic.classify(t, colorMap, categories, { analysis, instrumentMap, minConfidence });
      const match = AddOnLogic.matchRule(preset, t, info, depthOf);
      const manual = Object.prototype.hasOwnProperty.call(overrides, t.id);
      // A reference mix no rule takes goes to the reference folder (`referenceDest`, Settings).
      const reference = info.category === 'refs' && !manual && !match && !!referenceDest;
      const dest = manual ? AddOnLogic.joinPath(AddOnLogic.splitPath(overrides[t.id])) || null : match ? match.rule.dest : reference ? referenceDest : null;
      return {
        id: t.id,
        name: t.name.value ?? t.id,
        color: t.color.value,
        hex: AddOnLogic.hex(t.color.value),
        category: info.category,
        via: info.via,
        hint: info.hint,
        // What LUNA heard, whether or not it decided: the track label, else the file's class.
        lunaLabel: info.luna?.label ?? analysis[t.id]?.instrument ?? null,
        lunaKnown: info.luna ? info.luna.known : AddOnLogic.instrumentCategory(analysis[t.id]?.instrument, instrumentMap).known,
        rule: manual ? null : (match?.index ?? null),
        manual,
        reference,
        dest,
        ...(() => {
          const folder = dest ? AddOnLogic.resolvePath(session, dest) : undefined;
          // destPath: the folder's real path ("Drums" found nested -> "Music/Drums").
          return { destExists: !!folder, destPath: folder ? AddOnLogic.pathOf(session, folder.id) : dest };
        })(),
        currentPath: AddOnLogic.pathOf(session, t.folderUid.value),
      };
    });
  },

  /**
   * The moves a sort would make. Tracks already in their destination are skipped. Tracks in
   * some other folder are left alone unless `includeFoldered`. Destinations that don't exist
   * are skipped unless the preset creates missing folders.
   */
  plan(session, preset, colorMap = {}, { includeFoldered = false, ...opts } = {}) {
    return AddOnLogic.rows(session, preset, colorMap, opts).filter((r) => AddOnLogic.rowStatus(r, preset, { includeFoldered }) === 'move');
  },

  /**
   * Where reference mixes go: the session's folder named like "Ref", "Refs" or "Reference"
   * (the shallowest), else `fallback` (made, and muted, by the sort).
   */
  referenceFolder(session, fallback = 'Reference') {
    const found = AddOnLogic.folderPaths(session)
      .filter(({ folder }) => REF_FOLDER.test(AddOnLogic.normalizeName(folder.name.value)))
      .sort((a, b) => a.depth - b.depth)[0];
    return found ? found.path : fallback;
  },

  /** 'move', 'there' (already in place), 'kept' (in another folder), 'missing', or 'none'. */
  rowStatus(row, preset, { includeFoldered = false } = {}) {
    if (!row.dest) return 'none';
    if (row.currentPath) {
      if (AddOnLogic.samePath(row.currentPath, row.dest)) return 'there';
      // A bare name like "Vocals" also counts as in place when it names the track's folder.
      const leaf = AddOnLogic.splitPath(row.currentPath).pop();
      if (AddOnLogic.splitPath(row.dest).length === 1 && leaf?.toLowerCase() === row.dest.toLowerCase()) return 'there';
      if (!includeFoldered && !row.manual) return 'kept';
    }
    if (!row.destExists && !preset?.createMissing && !row.reference) return 'missing'; // the reference folder is always made
    return 'move';
  },

  /** Make every missing folder along `path`, outermost first. Returns the last one. */
  async ensurePath(session, path, { folderMode = 'summing', colorFolders = true, created = [] } = {}) {
    const segs = AddOnLogic.splitPath(path);
    let parent = null;
    for (let i = 0; i < segs.length; i++) {
      const sub = AddOnLogic.joinPath(segs.slice(0, i + 1));
      let folder = AddOnLogic.folderPaths(session).find((e) => AddOnLogic.samePath(e.path, sub))?.folder;
      if (!folder && i === 0 && segs.length === 1) folder = AddOnLogic.resolvePath(session, sub);
      if (!folder) {
        folder = await session.newFolder({ name: segs[i], mode: folderMode, ...(parent ? { folderUid: parent.id } : {}) });
        created.push(sub);
        if (colorFolders) {
          const color = AddOnLogic.colorForFolderName(segs[i]);
          if (color !== null) await folder.color.set(color);
        }
      }
      parent = folder;
    }
    return parent;
  },

  // ---- Track order inside folders ---------------------------------------------------------------

  /**
   * "Drums: kick/kik, snare" -> { drums: [['kick', 'kik'], ['snare']] }. A line's label is a
   * category id or folder name (case ignored); unknown labels and empty slots are dropped.
   */
  parseTrackOrder(text) {
    const out = {};
    for (const line of String(text ?? '').split(/\n/)) {
      const m = line.match(/^\s*([^:]+):(.*)$/);
      if (!m) continue;
      const label = m[1].trim().toLowerCase();
      const cat = CATEGORIES.find((c) => c.id === label || c.folder.toLowerCase() === label);
      if (!cat) continue;
      out[cat.id] = m[2].split(',').map((slot) => slot.split('/').map((k) => AddOnLogic.normalizeName(k)).filter(Boolean)).filter((alts) => alts.length);
    }
    return out;
  },

  /** Lines a user wrote that name no category, for Settings to point out. */
  trackOrderProblems(text) {
    return String(text ?? '').split(/\n/).map((l) => l.trim()).filter((l) => l && !Object.keys(AddOnLogic.parseTrackOrder(l)).length);
  },

  /**
   * A name's slot in its category's order: the index of the first slot it matches, or the slot
   * count when none does. Keywords of 1 or 2 letters ("di", "sn", "oh") must be a whole word, so
   * "Bass Dist" isn't a DI; longer ones match the start of a word ("overhead" finds "Overheads").
   */
  orderRank(name, category, order) {
    const slots = order?.[category] ?? [];
    const words = AddOnLogic.normalizeName(name).split(' ');
    const has = (k) => (k.length <= 2 && !k.includes(' ') ? words.includes(k) : AddOnLogic.nameHasKeyword(name, k));
    const i = slots.findIndex((alts) => alts.some(has));
    return i === -1 ? slots.length : i;
  },

  /** "intro, verse/vs" -> [[['intro']], [['verse'], ['vs']]]: each name as its words. */
  parseSectionOrder(text) {
    return String(text ?? '')
      .split(/[,\n]/)
      .map((slot) => slot.split('/').map((k) => AddOnLogic.normalizeName(k)).filter(Boolean).map((k) => k.split(' ')))
      .filter((alts) => alts.length);
  },

  /**
   * The song section a name mentions: { rank, num } (rank in `sections`, num the number after
   * it, as in "Verse 2" or "V2", else 0), or null. The earliest match in the name wins, then
   * the longer one, so "Pre Chorus Lead" is a pre-chorus and "Lead Chorus Pre FX" a chorus.
   */
  sectionOf(name, sections) {
    if (!sections?.length) return null;
    const words = AddOnLogic.normalizeName(name).split(' ');
    let best = null;
    sections.forEach((alts, rank) => {
      for (const alt of alts) {
        for (let i = 0; i + alt.length <= words.length; i++) {
          if (!alt.every((w, j) => words[i + j] === w)) continue;
          if (!best || i < best.at || (i === best.at && alt.length > best.len)) {
            const next = words[i + alt.length];
            best = { rank, num: /^\d+$/.test(next ?? '') ? Number(next) : 0, at: i, len: alt.length };
          }
          break;
        }
      }
    });
    return best && { rank: best.rank, num: best.num };
  },

  /**
   * Plan rows (or { id, name, category }) in the order they should sit in a folder: by category
   * (CATEGORIES order, unknown last), then slot, then song section (with `sections` from
   * parseSectionOrder: tracks naming no section first, then sections in song order and their
   * numbers), then natural name order, then as given.
   */
  orderRows(rows, order, sections = null) {
    const cmp = AddOnLogic.orderCompare(order, sections);
    return rows
      .map((r, i) => ({ r, i }))
      .sort((a, b) => cmp(a.r, b.r) || a.i - b.i)
      .map((x) => x.r);
  },

  /**
   * The comparison orderRows sorts by, for two { name, category }: category, slot, song
   * section and its number, then natural name order. 0 when they tie.
   */
  orderCompare(order, sections = null) {
    const catIndex = (c) => {
      const i = CATEGORIES.findIndex((x) => x.id === c);
      return i === -1 ? CATEGORIES.length : i;
    };
    const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
    const keyOf = (r) => {
      const sec = AddOnLogic.sectionOf(r.name, sections);
      return { c: catIndex(r.category), k: AddOnLogic.orderRank(r.name, r.category, order), s: sec ? sec.rank : -1, n: sec ? sec.num : 0 };
    };
    return (ra, rb) => {
      const a = keyOf(ra);
      const b = keyOf(rb);
      return a.c - b.c || a.k - b.k || a.s - b.s || a.n - b.n || natural(ra.name, rb.name);
    };
  },

  /**
   * Where each new track goes among a folder's tracks, which stay where they are. `kids` is the
   * folder's contents in order (ids), `existing` the ones that are stems to place among
   * ([{ id, name, category }]), `incoming` the new tracks already in order (orderRows). Each new
   * track goes after the last stem that comes before it in that order (a late "Snare 2" after
   * the snares); one that comes before them all goes just before the first stem. With no stems
   * there, they go after the folder's last item, as before. -> [[id, afterId|null]] in the
   * order to move them; null = first in the folder.
   */
  placeAmong(kids, existing, incoming, order, sections = null) {
    const cmp = AddOnLogic.orderCompare(order, sections);
    const stems = kids.map((id) => existing.find((e) => e.id === id)).filter(Boolean);
    if (!stems.length) {
      let after = kids.length ? kids[kids.length - 1] : null;
      return incoming.map((r) => {
        const pair = [r.id, after];
        after = r.id;
        return pair;
      });
    }
    // Each new track's anchor: the last stem that sorts at or before it, else what precedes
    // the first stem in the folder (null = nothing: first in the folder).
    const firstAt = kids.indexOf(stems[0].id);
    const lead = firstAt > 0 ? kids[firstAt - 1] : null;
    const lastAfter = new Map(); // anchor -> the last new track placed after it
    const out = [];
    for (const r of incoming) {
      const before = stems.filter((e) => cmp({ ...e, category: e.category ?? r.category }, r) <= 0);
      const anchor = before.length ? before[before.length - 1].id : lead;
      const key = anchor ?? '';
      out.push([r.id, lastAfter.has(key) ? lastAfter.get(key) : anchor]);
      lastAfter.set(key, r.id);
    }
    return out;
  },

  /**
   * Run a plan. Missing folders are created first, each its own undo step: LUNA holds back
   * new folders inside a transaction, so they can't be made and filled in one. Then every
   * move happens in a single undo step ("Session Prep"). Tracks go after whatever the folder
   * already holds, so a template's own tracks keep their place. With `colorTracks`, each
   * moved track also takes its folder's color, in the same undo step. With `trackOrder` (from
   * parseTrackOrder) and `sectionOrder` (parseSectionOrder), the tracks moved into each folder
   * go in that order (orderRows); tracks
   * already in the folder stay where they are. With `amongExisting` too, new tracks go among the
   * folder's stems (`isStem(id)`, `categoryOf(id)`) by the same order instead of after them.
   * Returns { moved, created, recolored }.
   */
  async apply(session, plan, { folderMode = 'summing', colorFolders = true, colorTracks = true, trackOrder = null, sectionOrder = null, muteNewReference = true, amongExisting = false, isStem = () => true, categoryOf = () => null } = {}) {
    if (plan.length === 0) return { moved: 0, created: [], recolored: 0 };
    const groups = new Map(); // lower-case dest -> { dest, ids }
    for (const r of trackOrder ? AddOnLogic.orderRows(plan, trackOrder, sectionOrder) : plan) {
      const key = AddOnLogic.joinPath(AddOnLogic.splitPath(r.dest)).toLowerCase();
      if (!groups.has(key)) groups.set(key, { dest: r.dest, ids: [], reference: false });
      groups.get(key).ids.push(r.id);
      if (r.reference) groups.get(key).reference = true;
    }

    const created = [];
    for (const g of groups.values()) {
      g.folder = AddOnLogic.resolvePath(session, g.dest);
      if (g.folder) continue;
      g.folder = await AddOnLogic.ensurePath(session, g.dest, { folderMode, colorFolders, created });
      // A reference folder Session Prep just made starts muted, so a rough mix never plays along.
      if (g.reference && muteNewReference) {
        await g.folder.loadStrip?.();
        await g.folder.mute.real.set(true);
      }
    }
    // Read the existing contents before the transaction: inside it LUNA holds back updates.
    // With `amongExisting`, new tracks go among the stems already there (placeAmong); else
    // after the folder's last item.
    const byId = new Map(plan.map((r) => [r.id, r]));
    for (const g of groups.values()) {
      const kids = session.folderContents(g.folder).map((c) => c.id ?? c).filter((id) => !byId.has(id));
      const existing = amongExisting && trackOrder
        ? kids.filter((id) => session.tracks.byId(id) && isStem(id)).map((id) => ({ id, name: session.tracks.byId(id).name.value, category: categoryOf(id) }))
        : [];
      g.moves = AddOnLogic.placeAmong(kids, existing, g.ids.map((id) => byId.get(id)), trackOrder ?? {}, sectionOrder);
    }

    let recolored = 0;
    await session.transaction('Session Prep', async () => {
      for (const g of groups.values()) {
        // One move per track, each after the one before, so the order holds whatever order
        // LUNA would give a batch. The undo step is still one: the transaction's.
        for (const [id, after] of g.moves) await session.moveToFolder([id], g.folder, { after: after ?? g.folder.id });
      }
      if (colorTracks) {
        for (const g of groups.values()) {
          const color = g.folder.color.value;
          if (typeof color !== 'number') continue;
          for (const id of g.ids) {
            const t = session.tracks.byId(id);
            if (t && t.color.value >>> 0 !== color >>> 0) {
              await t.color.set(color);
              recolored++;
            }
          }
        }
      }
    });
    return { moved: plan.length, created, recolored };
  },

  /**
   * Recolor every track that sits in a folder to that folder's color, as one undo step.
   * `ids` limits it to those tracks. Returns the ids it changed.
   */
  async matchFolderColors(session, { ids = null } = {}) {
    const changes = [];
    for (const t of session.visibleTracks) {
      if (ids && !ids.includes(t.id)) continue;
      const folder = t.folderUid.value ? session.buses.byId(t.folderUid.value) : null;
      const color = folder?.color.value;
      if (typeof color === 'number' && t.color.value >>> 0 !== color >>> 0) changes.push([t, color]);
    }
    if (!changes.length) return [];
    await session.transaction('Session Prep: match folder colors', async () => {
      for (const [t, color] of changes) await t.color.set(color);
    });
    return changes.map(([t]) => t.id);
  },

  /** Set tracks' colors as one undo step: [[trackId, color], ...]. */
  async recolor(session, pairs, label = 'Session Prep: recolor') {
    const todo = pairs
      .map(([id, color]) => [session.tracks.byId(id), color])
      .filter(([t, color]) => t && typeof color === 'number' && t.color.value >>> 0 !== color >>> 0);
    if (!todo.length) return 0;
    await session.transaction(label, async () => {
      for (const [t, color] of todo) await t.color.set(color);
    });
    return todo.length;
  },

  /**
   * Colors that can safely be taught as meaning `categoryId` after you set these tracks to it.
   * A color qualifies only if it isn't learned yet, the tracks weren't recolored by the add-on,
   * and no other track wearing that color looks like a different instrument (by saved category
   * or by name). That keeps one correction from relabeling LUNA's color for unrecognized
   * tracks, or a color shared by several instruments.
   */
  teachableColors(session, ids, categoryId, colorMap = {}, saved = {}) {
    const keys = new Set();
    for (const id of ids) {
      const t = session.tracks.byId(id);
      const key = t ? AddOnLogic.colorKey(t.color.value) : '';
      if (key && !saved[id] && colorMap[key] === undefined) keys.add(key);
    }
    for (const t of session.visibleTracks) {
      if (ids.includes(t.id)) continue;
      const key = AddOnLogic.colorKey(t.color.value);
      if (!keys.has(key)) continue;
      const other = saved[t.id] ?? AddOnLogic.categoryFromName(t.name.value);
      if (other !== categoryId) keys.delete(key);
    }
    return [...keys];
  },

  /** Color for a new folder from its name: a sub-folder type ("BGVs"), else a category. */
  colorForFolderName(name) {
    const n = AddOnLogic.normalizeName(name);
    const cat = CATEGORIES.find((c) => c.folder.toLowerCase() === String(name).toLowerCase());
    if (cat) return cat.color;
    const sub = SUBTYPES.find((s) => s.color && s.re.test(n));
    if (sub) return sub.color;
    const id = AddOnLogic.categoryFromName(name);
    if (id === 'refs' && !REF_FOLDER.test(n)) return null;
    const byName = CATEGORIES.find((c) => c.id === id);
    return byName ? byName.color : null;
  },

  /**
   * The color to give a track of this category: the color LUNA uses for it (the first one
   * learned), else the add-on's own color for the category.
   */
  categoryColor(categoryId, colorMap = {}) {
    for (const [key, cat] of Object.entries(colorMap)) if (cat === categoryId) return Number(key);
    return AddOnLogic.category(categoryId)?.color ?? null;
  },

  // ---- Grouping for the table -------------------------------------------------------------

  /**
   * Where each row will be after a sort, for grouping the table: its destination when it
   * moves or is already there, else its current folder, else null (unsorted).
   */
  landingPath(row, preset, opts = {}) {
    const status = AddOnLogic.rowStatus(row, preset, opts);
    if (status === 'move' || status === 'there') return row.destPath ?? row.dest;
    return row.currentPath ?? null;
  },

  /**
   * Rows grouped by where they will land: the session's folders in session order, then new
   * folders a sort would create (in preset order), then "Unsorted". Empty folders are left
   * out. Each group: { path, folder, color, rows: [{ ...row, status }] }.
   */
  groupRows(session, rows, preset, opts = {}) {
    const groups = new Map();
    const add = (path, folder) => {
      const key = path === null ? '' : path.toLowerCase();
      if (!groups.has(key)) groups.set(key, { path, folder, color: folder?.color.value ?? (path ? AddOnLogic.colorForFolderName(AddOnLogic.splitPath(path).pop()) : null), rows: [] });
      return groups.get(key);
    };
    for (const { folder, path } of AddOnLogic.folderPaths(session)) add(path, folder);
    for (const r of preset?.rules ?? []) if (r.dest && !AddOnLogic.resolvePath(session, r.dest)) add(r.dest, null);
    add(null, null);
    for (const r of rows) {
      const status = AddOnLogic.rowStatus(r, preset, opts);
      const path = AddOnLogic.landingPath(r, preset, opts);
      const g = groups.get(path === null ? '' : path.toLowerCase()) ?? add(path, null);
      g.rows.push({ ...r, status });
    }
    return [...groups.values()].filter((g) => g.rows.length);
  },

  // ---- Waiting for LUNA's detection ---------------------------------------------------------

  /**
   * Tracks new tracks until LUNA is done with them. A new track counts as detected when its
   * `instrumentDetermined` arrives or every file it uses has an instrument analysis (the
   * caller reports both with `detected`). With `colorChange`, a color change from the
   * arrival color, or arriving in a learned LUNA color, also counts (0.4's inference). Sorting waits until every new track is detected and nothing
   * has changed for `quietMs`, or until `maxMs` after the first new track, whichever is first.
   */
  createDetector({ quietMs = 3000, maxMs = 20000, colorChange = true } = {}) {
    const pending = new Map(); // id -> { since, color0, detected }
    let last = 0;
    return {
      pending,
      /** `detected`: LUNA's label or the file's analysis is already there. */
      added(id, color, now, colorMap = {}, { detected = false } = {}) {
        if (pending.has(id)) return;
        pending.set(id, { since: now, color0: color >>> 0, detected: detected || !!colorMap[AddOnLogic.colorKey(color)] });
        last = now;
      },
      /** LUNA's detection finished for this track: its label arrived, or its files' analysis. */
      detected(id, now) {
        const p = pending.get(id);
        if (p && !p.detected) {
          p.detected = true;
          last = now;
        }
      },
      /** A color change counts as detection only with `colorChange` (the 0.4 inference). */
      changed(id, color, now) {
        last = now;
        const p = pending.get(id);
        if (colorChange && p && typeof color === 'number' && color >>> 0 !== p.color0) p.detected = true;
      },
      activity(now) {
        last = now;
      },
      remove(ids) {
        for (const id of ids) pending.delete(id);
      },
      status(now) {
        const all = [...pending.values()];
        const detected = all.filter((p) => p.detected).length;
        const oldest = all.length ? Math.min(...all.map((p) => p.since)) : now;
        const quiet = now - last >= quietMs;
        const timedOut = now - oldest >= maxMs;
        return {
          total: all.length,
          detected,
          ready: all.length > 0 && quiet && (detected === all.length || timedOut),
          timedOut: all.length > 0 && timedOut && detected < all.length,
          waitMs: Math.max(0, quietMs - (now - last)),
        };
      },
    };
  },

  // ---- Saved per-track categories -------------------------------------------------------------

  TRACKS_CONTEXT: 'com.ahlstromaudio.auto_sort.tracks',

  async trackStore(session) {
    const store = session.storage.context(AddOnLogic.TRACKS_CONTEXT);
    await store.load();
    return store;
  },

  /** { trackId: categoryId } saved in this session. */
  async loadSavedCategories(session) {
    const store = await AddOnLogic.trackStore(session);
    const out = {};
    for (const t of session.tracks.items) {
      const v = store.value(t.id, 'category').value;
      if (typeof v === 'string' && AddOnLogic.category(v)) out[t.id] = v;
    }
    return out;
  },

  /** Save categories for tracks: { trackId: categoryId | null }. null forgets it. */
  async saveCategories(session, entries) {
    const store = await AddOnLogic.trackStore(session);
    for (const [id, cat] of Object.entries(entries)) {
      const prop = store.value(id, 'category');
      if (cat === null) {
        if (prop.value !== undefined) await store.remove(id, 'category');
      } else if (prop.value === undefined) await store.add(id, 'category', cat);
      else if (prop.value !== cat) await store.set(id, 'category', cat);
    }
  },

  // ---- A LUNA group per folder (0.5) -------------------------------------------------------------

  GROUP_ATTRIBUTES: ['edit', 'mix', 'plugin', 'send'],

  /**
   * For each folder that got tracks in a sort (`plan` rows with a `dest`), make a LUNA group
   * named after the folder holding the tracks directly inside it, or add them to a group of
   * that name that's already there. Each group is its own undo step: LUNA's group commands
   * wait to show their result, so they can't join the sort's transaction.
   * A moved track also leaves any group named after another folder (a folder it was in before):
   * only groups whose name is a folder's name, so the user's own groups are never touched.
   * -> { made: [names], updated: [names], left: [names of groups tracks were taken out of] }
   */
  async groupFolders(session, plan, { attributes = ['mix', 'edit'] } = {}) {
    await session.groups.load();
    const folders = new Map();
    for (const r of plan) {
      const f = r.dest ? AddOnLogic.resolvePath(session, r.dest) : null;
      if (f) folders.set(f.id, f);
    }
    const made = [];
    const updated = [];
    for (const f of folders.values()) {
      const name = f.name.value ?? '';
      if (!name) continue;
      const inside = session.tracks.items.filter((t) => t.folderUid.value === f.id).map((t) => t.id);
      if (!inside.length) continue;
      const existing = session.groups.items.find((g) => (g.name.value ?? '').toLowerCase() === name.toLowerCase());
      if (existing) {
        // LUNA lets a member in twice (fact 216): add only the ones not there yet.
        const have = new Set(existing.members.value ?? []);
        const add = inside.filter((id) => !have.has(id));
        if (!add.length) continue;
        await existing.addMembers(add);
        updated.push(name);
      } else {
        await session.groups.add({ attributes, name, members: inside, makeNameUnique: false });
        made.push(name);
      }
    }
    // Take moved tracks out of the groups of folders they're no longer directly in.
    const moved = new Set(plan.map((r) => r.id));
    const folderNames = new Map(); // lower-case folder name -> ids of folders with that name
    for (const b of session.buses.items) {
      if (!b.isFolder) continue;
      const k = (b.name.value ?? '').toLowerCase();
      if (k) folderNames.set(k, [...(folderNames.get(k) ?? []), b.id]);
    }
    const left = [];
    for (const g of session.groups.items) {
      const ids = folderNames.get((g.name.value ?? '').toLowerCase());
      if (!ids) continue;
      const out = (g.members.value ?? []).filter((id) => moved.has(id) && !ids.includes(session.tracks.byId(id)?.folderUid.value));
      if (!out.length) continue;
      await g.removeMembers([...new Set(out)]);
      left.push(g.name.value);
    }
    return { made, updated, left };
  },

  // ---- Name cleanup (0.5) ------------------------------------------------------------------------

  // Words a bounce adds that say nothing about the part. Whole words only, case ignored.
  BOUNCE_WORDS: ['bounce', 'bounced', 'stem', 'stems', 'export', 'exported', 'copy of', 'audio', 'track', 'final', 'master', 'mastered', 'mixdown', 'print', 'printed', 'consolidated', 'render', 'rendered'],
  // Kept in capitals when casing is fixed.
  NAME_ACRONYMS: ['BGV', 'BGVS', 'BV', 'BVS', 'DBL', 'DI', 'OH', 'OHS', 'FX', 'SFX', 'LV', 'HH', 'BD', 'SN', 'VOX', 'GTR', 'EP', 'AC', 'DX', 'L', 'R', 'MS', 'M/S', 'SUB', 'NYC', 'TB', 'GV'],

  /**
   * A tidier track name: no file extension, leading track numbers, bounce words, song or
   * artist names, tempo ("120bpm") or session numbering; underscores become spaces; an all
   * capitals or all lower case name gets title case (acronyms such as BGV and OH stay).
   * Returns the original when nothing would be left.
   *
   * cleanName('03_MySong_Lead Vox_BOUNCE.wav', { song: 'My Song' }) -> 'Lead Vox'
   */
  cleanName(name, { artist = '', song = '', words = [] } = {}) {
    const original = String(name ?? '');
    let s = original.replace(/\.(wav|wave|aif|aiff|aifc|flac|mp3|m4a|caf)$/i, '');
    s = s.replace(/[_]+/g, ' ');
    const esc = (w) => w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]*');
    // Song, artist and extra words (as typed, also run together: "My Song" finds "MySong").
    for (const w of [song, artist, ...words].map((x) => String(x ?? '').trim()).filter(Boolean)) {
      s = s.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1 ');
    }
    // On a reference mix, "Master" and "Mixdown" are what it is, not bounce words.
    const isRef = AddOnLogic.categoryFromName(original) === 'refs';
    for (const w of AddOnLogic.BOUNCE_WORDS.filter((x) => !isRef || !/^(master|mastered|mixdown)$/.test(x))) s = s.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${esc(w)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1 ');
    s = s.replace(/\b\d{2,3}(\.\d+)?\s*bpm\b/gi, ' '); // "120bpm", "98.5 BPM"
    s = s.replace(/^\s*[\[(]?\d{1,3}[\])]?(?:[\s.\-]+|$)/, ''); // leading track number "03 ", "(12)", "7."
    s = s.replace(/[\s\-–—|.]+$/, '').replace(/^[\s\-–—|.]+/, ''); // separators left at the ends
    s = s.replace(/\s*[-–—]\s*[-–—]\s*/g, ' - ').replace(/\(\s*\)|\[\s*\]/g, '').replace(/\s+/g, ' ').trim();
    const letters = s.replace(/[^\p{L}]/gu, '');
    if (letters && (letters === letters.toUpperCase() || letters === letters.toLowerCase())) {
      const keep = new Set(AddOnLogic.NAME_ACRONYMS);
      s = s
        .split(' ')
        .map((w) => (keep.has(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ');
    }
    return s || original;
  },

  /** For the tracks `ids` (default: every track), the names cleanup would change: [{ id, from, to }]. */
  nameChanges(session, ids = null, ctx = {}) {
    const out = [];
    for (const t of session.tracks.items) {
      if (ids && !ids.includes(t.id)) continue;
      const from = t.name.value ?? '';
      const to = AddOnLogic.cleanName(from, ctx);
      if (to && to !== from) out.push({ id: t.id, from, to });
    }
    return out;
  },

  /**
   * Rename as LUNA's own rename does (`track.rename`, so a preset loaded later keeps the
   * name). One undo step per track: a rename waits to show, so it can't go in a transaction.
   * -> number renamed
   */
  async renameTracks(session, changes) {
    let n = 0;
    for (const c of changes) {
      const t = session.tracks.byId(c.id);
      if (!t || !c.to) continue;
      await t.rename(c.to);
      n++;
    }
    return n;
  },

  /**
   * LUNA's error for a file or session write, in words a user can act on. LUNA says
   * `filesystem_error` when it can't write a file into the session's folder; seen 2026-12-03
   * for 11 stems and the save at the end of a New Mix, with the disk full (2 more stems said
   * `missing_field`, and the save `invalid_property`). The code is kept at the end.
   */
  explainError(error, what = 'file') {
    const msg = error?.message ?? String(error);
    const code = error?.code ?? (msg.match(/\b(?:uasrv|device)\.[a-z_]+/) ?? [])[0] ?? '';
    const tail = code ? ` (LUNA: ${code})` : ` (${msg})`;
    if (/filesystem_error|database_error/.test(code)) {
      return what === 'save'
        ? `LUNA couldn't write the session to disk. Check there's free space, then save it in LUNA${tail}`
        : `LUNA couldn't copy the file into the session folder. Check there's free space and that the file still exists${tail}`;
    }
    if (what === 'save' && /invalid_property|missing_field/.test(code)) return `LUNA refused to save the session; it may be out of disk space. Save it in LUNA with File > Save${tail}`;
    if (/missing_field/.test(code)) return `LUNA stopped partway through taking the file; it may be out of disk space${tail}`;
    return msg;
  },
};

globalThis.AddOnLogic = AddOnLogic;
