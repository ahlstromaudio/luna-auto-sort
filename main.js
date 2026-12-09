// Session Prep: DOM wiring. Connects to LUNA, follows the focused session, shows every track
// grouped under the folder it will land in, edits categories and destinations for one or many
// tracks, runs the sort, and edits presets.

const $ = (id) => document.getElementById(id);
const L = () => globalThis.AddOnLogic;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let luna;
let session;
let releases = [];
const keep = (u) => releases.push(u);
const release = () => {
  for (const u of releases) u();
  releases = [];
};

// ---- Settings, kept between sessions in LUNA's preferences (prefs.js) ----------------------
// Web storage is read first so the window has settings before LUNA answers; once connected,
// LUNA's preferences win (or are filled from web storage once, see AddOnPrefs.load).
const STORE_KEY = 'autosort.v2';
const settings = loadSettings();
let prefsSaver = null; // set once LUNA's preferences are loaded; until then saves stay local
function loadSettings() {
  const base = {
    colorMap: {}, instrumentMap: {}, auto: false, includeFoldered: false, folderMode: 'summing', teach: true,
    colorTracks: true, recolorOnCategory: true, syncSelection: true, quietSec: 3, maxSec: 20,
    presets: [], active: 'Default', collapsed: {},
    // Import
    method: 'direct', detectConverted: true, fake: 'sum', hard: 'mono', mono: 'keep', pairs: 'merge',
    placeAt: 'start', sortAfterImport: true,
    // LUNA's detection (0.5)
    minInstrumentConfidence: 50, colorAlsoDetects: true,
    // Song (0.5)
    keepChords: false,
    // Gain staging on import (off by default): see GAIN_DEFAULTS.
    gain: null,
    tutorialSeen: false, // the first-run tour (tutorial.js) was shown
    songAfterSort: 'ask', // after a sort: 'ask' | 'always' | 'never' (New Mix has its own)
    // New Mix (0.5)
    newMix: {},
    // Groups and names (0.5)
    groupPerFolder: false, groupAttributes: ['mix', 'edit'], cleanOnImport: false, cleanWords: '',
    // Track order inside folders. `trackOrder` null = the built-in order (AddOnLogic.TRACK_ORDER_TEXT).
    orderTracks: true, placeAmong: true, trackOrder: null, sectionOrder: null,
    // Reference mixes into the session's Ref folder, else a new muted one with this name.
    references: true, referenceFolder: 'Reference',
  };
  let s = base;
  try {
    const old = JSON.parse(localStorage.getItem('autosort.v1') || 'null'); // carry over learned colors
    s = { ...base, ...(old ? { colorMap: old.colorMap ?? {} } : {}), ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') };
  } catch {
    /* storage unavailable: start fresh */
  }
  s.presets = (s.presets ?? []).map(L().normalizePreset);
  if (!s.presets.length) s.presets = [L().defaultPreset()];
  return s;
}
function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    /* web storage unavailable: preferences still get them */
  }
  prefsSaver?.schedule(settings);
}
async function loadPreferences() {
  let storage = null;
  try {
    storage = localStorage;
  } catch {
    /* no web storage: nothing to migrate */
  }
  try {
    const { settings: stored, source } = await AddOnPrefs.load(luna, { storage });
    if (stored) {
      Object.assign(settings, stored);
      settings.presets = (settings.presets ?? []).map(L().normalizePreset);
      if (!settings.presets.length) settings.presets = [L().defaultPreset()];
      settings.colorMap ??= {};
      settings.instrumentMap ??= {};
    }
    prefsSaver = AddOnPrefs.createSaver(luna, { onError: (e) => say(`Couldn't save settings in LUNA: ${e.message}`, 'warn') });
    if (source === 'none') prefsSaver.schedule(settings); // first run: store the defaults
    if (source === 'migrated') say('Moved your settings and presets into LUNA\'s preferences.', 'ok');
    addEventListener('pagehide', () => prefsSaver.flush());
  } catch (e) {
    say(`Couldn't read settings from LUNA's preferences (${e.message}). Using this window's copy.`, 'warn');
  }
}
const activePreset = () => settings.presets.find((p) => p.name === settings.active) ?? settings.presets[0];

// Per-session state.
let overrides = {}; // track id -> destination path you picked ('' = don't move)
let saved = {}; // track id -> category saved in the session
let selected = new Set(); // selected track ids
let anchor = null; // last clicked track, for Shift-click ranges
let displayOrder = []; // track ids in the order the table shows them
let learnFor = new Map(); // track id -> destination the user chose (here or by moving it in LUNA), to learn a keyword from
let placed = new Map(); // track id -> folder id where Session Prep last left it (or saw it), to notice moves made in LUNA

function say(text, kind = '') {
  const el = $('message');
  el.textContent = text;
  el.className = kind;
}
const rowOpts = () => ({
  includeFoldered: settings.includeFoldered,
  overrides,
  categories: saved,
  analysis: tracker?.analysis() ?? {},
  instrumentMap: settings.instrumentMap ?? {},
  minConfidence: settings.minInstrumentConfidence ?? 50,
  referenceDest: settings.references !== false && session ? L().referenceFolder(session, (settings.referenceFolder || '').trim() || 'Reference') : null,
});

// ---- Header: preset picker ------------------------------------------------------------------
function renderPresetPicker() {
  for (const sel of [$('preset'), $('editPreset')]) {
    sel.innerHTML = settings.presets.map((p) => `<option>${esc(p.name)}</option>`).join('');
    sel.value = activePreset().name;
  }
  renderNmPreset();
}

async function choosePreset(name, { remember = true } = {}) {
  if (!settings.presets.some((p) => p.name === name)) return;
  settings.active = name;
  overrides = {};
  saveSettings();
  renderPresetPicker();
  render();
  if (remember && session) {
    try {
      await L().rememberPreset(session, name);
      $('remembered').textContent = 'saved in this session';
    } catch {
      $('remembered').textContent = '';
    }
  }
}

// ---- Tracks tab -----------------------------------------------------------------------------
const STATUS = {
  move: (r) => `${r.currentPath ?? 'root'} → ${r.destPath ?? r.dest}${r.destExists ? '' : ' (new)'}`,
  there: () => 'in place',
  kept: (r) => `kept in ${r.currentPath}`,
  missing: (r) => `no folder "${r.dest}"`,
  none: (r) => (r.currentPath ? 'no rule' : 'no rule matches'),
};
// Where a row's category came from: tag text and its tooltip.
const VIA = {
  saved: ['saved', () => 'Set by you, or recorded by a sort, and saved in the session'],
  name: ['name', () => 'From the track name'],
  luna: ['LUNA', (r) => `LUNA labeled this track "${r.lunaLabel}"`],
  analysis: ['LUNA', (r) => `LUNA's analysis of the file says "${r.lunaLabel}"`],
  color: ['color', () => "From a learned LUNA color (Settings > Colors)"],
};
const categoryName = (id) => L().category(id)?.folder ?? id;

function destinationOptionsHtml(preset, { batch = false } = {}) {
  const existing = L().folderPaths(session).map((e) => e.path);
  const fromRules = [...new Set(preset.rules.map((r) => r.dest).filter(Boolean))].filter((d) => !L().resolvePath(session, d));
  return (
    (batch ? `<option value="__none">Set destination…</option>` : '') +
    `<option value="__rule">${batch ? 'Use preset rules' : ''}</option><option value="">Don't move</option>` +
    `<optgroup label="Folders in this session">${existing.map((p) => `<option>${esc(p)}</option>`).join('')}</optgroup>` +
    (fromRules.length ? `<optgroup label="New (from preset)">${fromRules.map((p) => `<option>${esc(p)}</option>`).join('')}</optgroup>` : '')
  );
}
const categoryOptionsHtml = (first) => `<option value="">${first}</option>` + L().CATEGORIES.map((c) => `<option value="${c.id}">${esc(c.folder)}</option>`).join('');

function render() {
  renderRules();
  renderBatch();
  renderCleanPanel();
  if (!session) return;
  const preset = activePreset();
  const opts = rowOpts();
  noticeMovesInLuna();
  const rows = L().rows(session, preset, settings.colorMap, opts);
  const groups = L().groupRows(session, rows, preset, opts);
  const destHtml = destinationOptionsHtml(preset);
  const catHtml = categoryOptionsHtml('?');
  const body = $('rows');
  body.innerHTML = '';
  displayOrder = [];
  let moving = 0;
  for (const g of groups) {
    const ids = g.rows.map((r) => r.id);
    const head = document.createElement('tr');
    head.className = 'group';
    const allSel = ids.every((id) => selected.has(id));
    const key = (g.path ?? '').toLowerCase();
    const collapsed = !!settings.collapsed[key];
    head.innerHTML = `<td><input type="checkbox" class="gsel"></td><td colspan="5"><button class="twisty" title="Collapse or expand"></button><span class="swatch"></span><span class="gname"></span> <span class="gcount"></span><button class="gselect" title="Select every track in this folder and its sub-folders, here and in LUNA (for example to make a LUNA group)">Select folder's tracks</button></td>`;
    head.querySelector('.twisty').textContent = collapsed ? '▸' : '▾';
    head.querySelector('.twisty').onclick = () => {
      if (collapsed) delete settings.collapsed[key];
      else settings.collapsed[key] = true;
      saveSettings();
      render();
    };
    if (g.folder) head.querySelector('.gselect').onclick = () => selectFolderTracks(g.path);
    else head.querySelector('.gselect').remove();
    head.querySelector('.gsel').checked = allSel;
    head.querySelector('.gsel').onchange = (e) => {
      for (const id of ids) e.target.checked ? selected.add(id) : selected.delete(id);
      selectionChanged();
    };
    head.querySelector('.swatch').style.background = g.color === null || g.color === undefined ? 'transparent' : L().hex(g.color);
    head.querySelector('.gname').textContent = g.path ?? 'Unsorted';
    head.querySelector('.gcount').textContent = `${g.rows.length}${g.path && !g.folder ? ' · new folder' : ''}`;
    body.appendChild(head);

    for (const r of g.rows) {
      if (r.status === 'move') moving++;
      if (collapsed) continue;
      displayOrder.push(r.id);
      const tr = document.createElement('tr');
      tr.className = `track ${r.status}${selected.has(r.id) ? ' sel' : ''}`;
      tr.dataset.id = r.id;
      tr.innerHTML = `
        <td><input type="checkbox" class="tsel"></td>
        <td><span class="swatch"></span></td>
        <td class="name"></td>
        <td class="catcell"><select class="cat"></select><span class="via" hidden></span><button class="luna-hint" hidden></button></td>
        <td class="destcell"><select class="dest"></select><span class="learn" hidden></span></td>
        <td class="where"></td>`;
      tr.querySelector('.tsel').checked = selected.has(r.id);
      tr.querySelector('.tsel').onchange = (e) => {
        e.target.checked ? selected.add(r.id) : selected.delete(r.id);
        anchor = r.id;
        selectionChanged();
      };
      tr.querySelector('.swatch').style.background = r.hex || 'transparent';
      tr.querySelector('.swatch').title = r.hex;
      tr.querySelector('.name').textContent = r.name;
      const cat = tr.querySelector('.cat');
      cat.innerHTML = catHtml;
      cat.value = r.category ?? '';
      cat.onchange = () => setCategory(targetIds(r.id), cat.value || null);
      const via = tr.querySelector('.via');
      if (r.via) {
        via.hidden = false;
        via.textContent = VIA[r.via][0];
        via.className = `via ${r.via}`;
        via.title = VIA[r.via][1](r) + (r.lunaLabel && r.via !== 'luna' && r.via !== 'analysis' ? `. LUNA heard "${r.lunaLabel}".` : '');
      } else {
        cat.title = r.lunaLabel ? `Not recognized. LUNA heard "${r.lunaLabel}", which has no category yet (Settings > Troubleshooting).` : 'Not recognized';
      }
      if (r.hint) {
        // The name decided, and LUNA heard something else: one click takes LUNA's answer.
        const hint = tr.querySelector('.luna-hint');
        hint.hidden = false;
        hint.textContent = `LUNA: ${r.hint.label}`;
        hint.title = `LUNA thinks this is ${r.hint.label}. Click to use ${categoryName(r.hint.category)} and save it.`;
        hint.onclick = (e) => {
          e.stopPropagation();
          setCategory([r.id], r.hint.category);
        };
      }
      const dest = tr.querySelector('.dest');
      dest.innerHTML = destHtml;
      dest.options[0].textContent = r.rule !== null ? `Rule ${r.rule + 1}: ${r.dest}` : r.reference ? `Reference mix: ${r.dest}` : 'No rule';
      dest.value = r.manual ? (r.dest ?? '') : '__rule';
      dest.onchange = () => setDestination(targetIds(r.id), dest.value);
      if (learnFor.has(r.id)) renderLearn(tr.querySelector('.learn'), r, preset, opts);
      tr.querySelector('.where').textContent = STATUS[r.status](r);
      tr.onclick = (e) => {
        if (e.target.closest('select, input')) return;
        clickRow(r.id, e);
      };
      body.appendChild(tr);
    }
  }
  renderUnknownLabels(rows);
  $('sort').textContent = moving ? `Sort ${plural(moving, 'track')}` : 'Nothing to sort';
  $('sort').disabled = moving === 0;
  $('mapCount').textContent = `${plural(Object.keys(settings.colorMap).length, 'color')} learned`;
}

// Settings > Troubleshooting: LUNA labels with no category yet, each with a category to map it to.
function renderUnknownLabels(rows) {
  const labels = L().unknownLabels(rows);
  $('unknownLabels').hidden = !labels.length;
  const box = $('unknownLabelRows');
  box.innerHTML = '';
  for (const label of labels) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<code></code> → <select></select>`;
    row.querySelector('code').textContent = label;
    const sel = row.querySelector('select');
    sel.innerHTML = categoryOptionsHtml('Pick a category…') + `<option value="__none">No category (use names)</option>`;
    sel.onchange = () => {
      if (!sel.value) return;
      settings.instrumentMap = { ...(settings.instrumentMap ?? {}), [label.toLowerCase()]: sel.value === '__none' ? '' : sel.value };
      saveSettings();
      say(`LUNA's "${label}" now means ${sel.value === '__none' ? 'no category' : categoryName(sel.value)}.`, 'ok');
      render();
    };
    box.appendChild(row);
  }
}

// Editing a selected row's category or destination applies to the whole selection.
const targetIds = (id) => (selected.has(id) && selected.size > 1 ? [...selected] : [id]);

// Select what is in a folder now (and its sub-folders), here and in LUNA, whatever the sync setting.
async function selectFolderTracks(path) {
  const ids = L().tracksInFolder(session, path);
  if (!ids.length) return say(`Nothing is in ${path} yet. Sort first.`, 'warn');
  selected = new Set(ids);
  anchor = ids[0];
  render();
  pushedSelection = ids.slice().sort().join('|');
  try {
    await session.selectTimeline({ tracks: ids });
    say(`Selected ${plural(ids.length, 'track')} in ${path}. Use LUNA's group command to group them.`, 'ok');
  } catch (e) {
    say(`Couldn't select them in LUNA: ${e.message}`, 'err');
  }
}

function setAllCollapsed(collapse) {
  if (!session) return;
  const preset = activePreset();
  const groups = L().groupRows(session, L().rows(session, preset, settings.colorMap, rowOpts()), preset, rowOpts());
  for (const g of groups) {
    const key = (g.path ?? '').toLowerCase();
    if (collapse) settings.collapsed[key] = true;
    else delete settings.collapsed[key];
  }
  saveSettings();
  render();
}

// ---- Selection ------------------------------------------------------------------------------
function clickRow(id, e) {
  if (e.shiftKey && anchor && displayOrder.includes(anchor)) {
    const [a, b] = [displayOrder.indexOf(anchor), displayOrder.indexOf(id)].sort((x, y) => x - y);
    if (!(e.metaKey || e.ctrlKey)) selected.clear();
    for (const t of displayOrder.slice(a, b + 1)) selected.add(t);
  } else if (e.metaKey || e.ctrlKey) {
    selected.has(id) ? selected.delete(id) : selected.add(id);
    anchor = id;
  } else {
    selected = new Set([id]);
    anchor = id;
  }
  selectionChanged();
}

let pushedSelection = '';
let pushTimer = null;
function selectionChanged() {
  render();
  if (!settings.syncSelection || !session) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    const ids = displayOrder.filter((id) => selected.has(id));
    if (!ids.length) return;
    pushedSelection = ids.slice().sort().join('|');
    try {
      await session.selectTimeline({ tracks: ids });
    } catch {
      /* selection is a convenience */
    }
  }, 150);
}

// LUNA's selection -> the add-on's.
function followLunaSelection() {
  if (!settings.syncSelection || !session) return;
  const ids = (session.context.selectionTracks.value ?? []).filter((id) => session.tracks.byId(id));
  const key = ids.slice().sort().join('|');
  if (!ids.length || key === pushedSelection || key === [...selected].sort().join('|')) return;
  selected = new Set(ids);
  anchor = ids[0];
  render();
}

function renderBatch() {
  const n = selected.size;
  $('batchCount').textContent = n ? `${plural(n, 'track')} selected` : 'Select tracks to edit them together';
  for (const id of ['batchCat', 'batchDest', 'sortSelected', 'selectNone', 'inspect']) $(id).disabled = n === 0;
  if (session) {
    $('batchDest').innerHTML = destinationOptionsHtml(activePreset(), { batch: true });
    $('batchDest').value = '__none';
  }
  $('batchCat').value = '';
}

// ---- Editing --------------------------------------------------------------------------------
/**
 * Set the category of tracks. It's saved in the session, the track's LUNA color is taught to
 * the color map (first time only), and the track is recolored in LUNA: to its folder's color
 * when it already sits in its destination, else to the category's color.
 */
async function setCategory(ids, categoryId) {
  if (!session) return;
  const entries = {};
  const taught = categoryId && settings.teach ? L().teachableColors(session, ids, categoryId, settings.colorMap, saved) : [];
  for (const key of taught) settings.colorMap[key] = categoryId;
  for (const id of ids) {
    const t = session.tracks.byId(id);
    if (!t) continue;
    entries[id] = categoryId;
    if (categoryId) saved[id] = categoryId;
    else delete saved[id];
  }
  saveSettings();
  render();
  try {
    await L().saveCategories(session, entries);
  } catch (e) {
    say(`Couldn't save the category in the session: ${e.message}`, 'err');
  }
  if (categoryId && settings.recolorOnCategory) {
    const preset = activePreset();
    const rows = L().rows(session, preset, settings.colorMap, rowOpts()).filter((r) => ids.includes(r.id));
    const pairs = rows.map((r) => {
      const status = L().rowStatus(r, preset, rowOpts());
      const folder = status === 'there' && settings.colorTracks ? L().resolvePath(session, r.dest) : null;
      return [r.id, typeof folder?.color.value === 'number' ? folder.color.value : L().categoryColor(categoryId, settings.colorMap)];
    });
    try {
      await L().recolor(session, pairs, 'Session Prep: set category');
    } catch (e) {
      say(`Couldn't recolor: ${e.message}`, 'err');
    }
  }
  say(`${plural(ids.length, 'track')} set to ${categoryId ? L().category(categoryId).folder : 'no category'}.`, 'ok');
}

// ---- Learning keywords from corrections ---------------------------------------------------------
// A track the user puts somewhere the rules don't (with the Destination menu, or by dragging it
// to another folder in LUNA after Session Prep placed it) gets "Learn:" buttons, one per word of its
// name worth remembering. A click adds that word to the preset (moving it out of any rule that
// sent the track elsewhere). Nothing is learned without a click; Presets edits or removes it.

/** Tracks moved to another folder in LUNA since Session Prep last placed or saw them. */
function noticeMovesInLuna() {
  if (busy || importing || newMixRunning) return; // Session Prep's own moves aren't corrections
  for (const t of session.tracks.items) {
    const now = t.folderUid.value ?? null;
    if (!placed.has(t.id)) {
      placed.set(t.id, now);
      continue;
    }
    if (placed.get(t.id) === now) continue;
    placed.set(t.id, now);
    if (now) learnFor.set(t.id, L().pathOf(session, now));
    else learnFor.delete(t.id);
  }
}

function renderLearn(el, row, preset, opts) {
  const dest = learnFor.get(row.id);
  const offers = L().suggestKeywords(session, preset, row.id, dest, settings.colorMap, { ...opts, sections: L().parseSectionOrder(sectionOrderText()) });
  if (!offers.length) {
    learnFor.delete(row.id); // the rules already send it there, or no word in its name would help
    return;
  }
  el.hidden = false;
  el.innerHTML = '<span class="learn-label">Learn:</span>';
  for (const o of offers) {
    const b = document.createElement('button');
    b.className = 'learn-word';
    b.textContent = o.word;
    b.title = `Add "${o.word}" as a keyword for ${dest} in the preset "${preset.name}", so tracks named with it go there${o.movedFrom.length ? `. It leaves the rule for ${o.movedFrom.join(', ')}` : ''}. Edit or remove it on the Presets tab.`;
    b.onclick = (e) => {
      e.stopPropagation();
      learnKeyword(row.id, o, dest);
    };
    el.appendChild(b);
  }
  const x = document.createElement('button');
  x.className = 'learn-dismiss';
  x.textContent = '×';
  x.title = "Don't learn from this track";
  x.onclick = (e) => {
    e.stopPropagation();
    learnFor.delete(row.id);
    render();
  };
  el.appendChild(x);
}

function learnKeyword(id, offer, dest) {
  const i = settings.presets.findIndex((p) => p.name === activePreset().name);
  if (i < 0) return;
  settings.presets[i] = L().normalizePreset(offer.preset);
  learnFor.delete(id);
  saveSettings();
  const n = settings.presets[i].rules.findIndex((r) => r.id === offer.ruleId) + 1;
  const where = offer.made ? `a new rule ${n} for ${dest}` : `rule ${n} (${dest})`;
  say(`Learned "${offer.word}": added to ${where}${offer.movedFrom.length ? `, and taken out of the rule for ${offer.movedFrom.join(', ')}` : ''}. Edit or remove it on the Presets tab.`, 'ok');
  render();
}

function setDestination(ids, value) {
  if (value === '__none') return;
  for (const id of ids) {
    if (value === '__rule') {
      delete overrides[id];
      learnFor.delete(id);
    } else {
      overrides[id] = value;
      if (value) learnFor.set(id, value); // '' = don't move: nothing to learn
      else learnFor.delete(id);
    }
  }
  render();
}

// ---- Sorting --------------------------------------------------------------------------------
let busy = false;
async function sortNow({ ids = null, reason = 'manual', groups = settings.groupPerFolder, song: songStep = true } = {}) {
  if (!session || busy) return 0;
  const preset = activePreset();
  let plan = L().plan(session, preset, settings.colorMap, rowOpts());
  if (ids) plan = plan.filter((r) => ids.includes(r.id));
  if (plan.length === 0) {
    if (reason === 'manual') say('Nothing to sort.');
    return 0;
  }
  busy = true;
  say(`Sorting ${plural(plan.length, 'track')}…`);
  try {
    // Record each track's category before its color changes, so it's still known afterwards.
    if (settings.colorTracks) {
      const entries = {};
      for (const r of plan) if (r.category && !saved[r.id]) entries[r.id] = saved[r.id] = r.category;
      await L().saveCategories(session, entries).catch(() => {});
    }
    // Categories of the tracks already in folders, for placing new ones among them.
    const cats = Object.fromEntries(L().rows(session, preset, settings.colorMap, rowOpts()).map((r) => [r.id, r.category]));
    const { moved, created, recolored } = await L().apply(session, plan, { folderMode: settings.folderMode, colorTracks: settings.colorTracks, trackOrder: settings.orderTracks ? trackOrder() : null, sectionOrder: settings.orderTracks ? L().parseSectionOrder(sectionOrderText()) : null, amongExisting: !!settings.placeAmong, isStem: (id) => tracker?.hasFiles(id) ?? true, categoryOf: (id) => saved[id] ?? cats[id] ?? null });
    for (const r of plan) delete overrides[r.id];
    // Where each track was sent, not where LUNA says it is yet: its updates may still be on the way.
    for (const r of plan) placed.set(r.id, L().resolvePath(session, r.dest)?.id ?? null);
    const made = created.length ? ` Created ${created.join(', ')}.` : '';
    const colored = recolored ? ` Recolored ${plural(recolored, 'track')} to match.` : '';
    let grouped = '';
    if (groups && moved) {
      try {
        const g = await L().groupFolders(session, plan, { attributes: groupAttributes() });
        const parts = [g.made.length ? `made group${g.made.length === 1 ? '' : 's'} ${g.made.join(', ')}` : '', g.updated.length ? `added to ${g.updated.join(', ')}` : '', g.left.length ? `took moved tracks out of ${g.left.join(', ')}` : ''].filter(Boolean);
        if (parts.length) grouped = ` Groups: ${parts.join('; ')}.`;
      } catch (e) {
        grouped = ` Couldn't make groups: ${e.message}.`;
      }
    }
    say(`${reason === 'auto' ? 'Auto-sorted' : 'Moved'} ${plural(moved, 'track')}.${made}${colored}${grouped} Cmd+Z undoes the sort.`, grouped.startsWith(" Couldn't") ? 'warn' : 'ok');
    if (songStep && moved) queueMicrotask(() => songAfterSort());
    return moved;
  } catch (e) {
    say(`Sort failed: ${e.message}`, 'err');
    return 0;
  } finally {
    busy = false;
    render();
  }
}

function learn() {
  if (!session) return;
  const { colorMap, learned, conflicts } = L().learnColors(session, settings.colorMap, { skip: saved, instrumentMap: settings.instrumentMap ?? {} });
  settings.colorMap = colorMap;
  saveSettings();
  const parts = [`Learned ${plural(learned.length, 'color')}.`];
  if (conflicts.length) parts.push(`Skipped ${conflicts.map((c) => `${L().hex(c.color)} (${c.categories.join(' / ')})`).join(', ')}: same color on different instruments.`);
  say(parts.join(' '), conflicts.length ? 'warn' : 'ok');
  render();
}

async function matchColors() {
  if (!session) return;
  const ids = selected.size ? [...selected] : null;
  const entries = {};
  for (const r of L().rows(session, activePreset(), settings.colorMap, rowOpts())) {
    if ((!ids || ids.includes(r.id)) && r.currentPath && r.category && !saved[r.id]) entries[r.id] = saved[r.id] = r.category;
  }
  await L().saveCategories(session, entries).catch(() => {});
  const changed = await L().matchFolderColors(session, { ids });
  say(changed.length ? `Recolored ${plural(changed.length, 'track')} to their folder colors.` : 'Every track already matches its folder.', 'ok');
}

// Developer aid: every property LUNA keeps on the selected tracks, to look for a detection
// state the SDK doesn't wrap. Run it on a track right after import and again a few seconds later.
async function inspect() {
  const ids = displayOrder.filter((id) => selected.has(id)).slice(0, 4);
  const out = {};
  for (const id of ids) {
    const t = session.tracks.byId(id);
    try {
      const props = await luna.raw.get(t.path, { properties: true, children: false, commands: false });
      // The clips too, for what a tempo change does to them (length_follows, render_state).
      const lane = session.playlistFor(t);
      const clips = [];
      if (lane) {
        await lane.clips.load?.();
        for (const c of lane.clips.items.slice(0, 8)) {
          clips.push(await luna.raw.get(c.path, { properties: true, children: false, commands: false }).catch((e) => ({ error: e.message })));
        }
      }
      out[t.name.value ?? id] = { ...props, clips };
    } catch (e) {
      out[t.name.value ?? id] = { error: e.message };
    }
  }
  showInBox(out);
}
function showInBox(data) {
  const box = $('inspectBox');
  box.hidden = false;
  box.value = `// ${new Date().toLocaleTimeString()}\n` + JSON.stringify(data, null, 2);
  box.select();
}

// LUNA's own instrument detection and its files' analysis (0.5 spec, 7.1 checks 1 to 4): the
// labels INSTRUMENT_MAP needs, the confidence scale, and the key and tempo result formats.
async function showLabels() {
  if (!session) return say('Open a session first.', 'warn');
  const ids = selected.size ? displayOrder.filter((id) => selected.has(id)) : null;
  const btn = $('showLabels');
  btn.disabled = true;
  say("Reading LUNA's analysis…");
  try {
    const r = await AddOnAnalysis.instrumentReport(session, { ids });
    showInBox(r);
    const detected = r.tracks.filter((t) => t.instrumentDetermined).length;
    const analyzed = r.tracks.filter((t) => t.files.some((f) => f.instrument?.instrument)).length;
    say(`${detected} of ${plural(r.trackCount, 'track')} have a LUNA label, ${analyzed} have an instrument analysis. ${plural(r.labels.length, 'distinct label')}, ${r.classes.length} detector ${r.classes.length === 1 ? 'class' : 'classes'}. Copy the text below.`, 'ok');
  } catch (e) {
    say(`Couldn't read LUNA's analysis: ${e.message}`, 'warn');
  } finally {
    btn.disabled = false;
  }
}

// ---- Auto-sort: wait for LUNA's detection ---------------------------------------------------
let detector = null;
let tick = null;
let tracker = null; // AddOnAnalysis tracker for the bound session: LUNA's per-file instrument analysis
const detectorOpts = () => ({ quietMs: settings.quietSec * 1000, maxMs: settings.maxSec * 1000, colorChange: settings.colorAlsoDetects !== false });
function resetDetector() {
  detector = L().createDetector(detectorOpts());
}
/** LUNA is done with this track: it labeled it, or analyzed every file it uses. */
function isDetected(id) {
  return !!session?.tracks.byId(id)?.instrumentDetermined.value || !!tracker?.isDone(id);
}
/** Mark every pending track LUNA has finished with, in `d` (default: auto-sort's detector). */
function markDetected(d = detector) {
  if (!d) return;
  const now = Date.now();
  for (const id of d.pending.keys()) if (isDetected(id)) d.detected(id, now);
}
function trackArrived(t) {
  // The importer and New Mix sort their own tracks. (Before 2026-12-03 New Mix wasn't excluded:
  // auto-sort sorted its stems after its 20 s wait, and New Mix's own sort found nothing left.)
  if (!settings.auto || !detector || importing || newMixRunning || converting) return;
  detector.added(t.id, t.color.value, Date.now(), settings.colorAlsoDetects !== false ? settings.colorMap : {}, { detected: isDetected(t.id) });
  startTicking();
}
function startTicking() {
  if (tick) return;
  tick = setInterval(async () => {
    if (!detector || !settings.auto) return stopTicking();
    markDetected();
    const st = detector.status(Date.now());
    if (!st.total) return stopTicking();
    if (!st.ready) {
      $('autoStatus').textContent = `Waiting for LUNA: ${st.detected} of ${plural(st.total, 'new track')} detected`;
      return;
    }
    if (session?.transport.playing.value) {
      $('autoStatus').textContent = 'Waiting for playback to stop';
      return;
    }
    const ids = [...detector.pending.keys()];
    detector.remove(ids);
    $('autoStatus').textContent = st.timedOut ? `Sorted after ${settings.maxSec} s; ${plural(st.total - st.detected, 'track')} LUNA never finished with` : '';
    // Stems LUNA brought in get the same name cleanup as Session Prep's imports, before the sort
    // reads their names. Only tracks whose clips use a file: a template's aux tracks keep theirs.
    if (settings.cleanOnImport) {
      const stems = ids.filter((id) => session?.tracks.byId(id) && (tracker?.hasFiles?.(id) ?? true));
      if (stems.length) await cleanImported(stems, {}, (t) => { $('autoStatus').textContent = t; }).catch(() => {});
      $('autoStatus').textContent = '';
    }
    await sortNow({ ids, reason: 'auto' });
    await afterArrivals(ids);
  }, 400);
}

/**
 * After auto-sort sorted stems that came in through LUNA (File > Import, a drag onto the
 * timeline): each is measured from the session's copy of its file. Gain staging sets their clip
 * gain (when on), and fake stereo or one-sided files are offered a convert to mono in the
 * pop-up, never done without a click. Only tracks whose clips use a file.
 */
async function afterArrivals(ids) {
  const stems = ids.filter((id) => session?.tracks.byId(id) && (tracker?.hasFiles?.(id) ?? true));
  if (!stems.length) return;
  const status = (text) => { $('autoStatus').textContent = text; };
  status(`Checking ${plural(stems.length, 'stem')}`);
  try {
    const measured = await StemImport.measureTracks(session, stems, { read: (path) => StemImport.read(luna, path) });
    const convert = measured
      .map((m) => ({ trackId: m.trackId, name: session.tracks.byId(m.trackId)?.name.value || m.item.name, verdict: m.item.verdict, action: m.item.channels === 2 ? StemLogic.defaultAction(m.item.verdict, settings) : 'keep' }))
      .filter((c) => ['sum', 'left', 'right'].includes(c.action));
    let g = null;
    if (gainSettings().enabled) {
      g = await gainStage(measured, status);
      if (g?.error) say(`Couldn't set clip gain: ${g.error}`, 'warn');
    }
    warnAfterImport({ gain: g, convert });
  } catch (e) {
    say(`Couldn't check the new stems: ${e.message}`, 'warn');
  } finally {
    status('');
  }
}

let converting = false;
/** The pop-up's "Convert to mono": each stem gets a mono track in its place, sorted and gain staged like a new stem. */
async function convertArrivals(list) {
  if (converting || !session) return;
  converting = true;
  working({ title: `Converting ${plural(list.length, 'stem')} to mono` });
  const made = [];
  const failed = [];
  try {
    for (const c of list) {
      if (!session.tracks.byId(c.trackId)) continue;
      working({ step: `Converting ${c.name}` });
      try {
        const cat = saved[c.trackId];
        const t = await StemImport.convertTrack(session, c.trackId, { read: (path) => StemImport.read(luna, path), action: c.action, raw: luna.raw });
        if (cat) {
          saved[t.id] = cat;
          await L().saveCategories(session, { [t.id]: cat }).catch(() => {});
        }
        made.push(t.id);
      } catch (e) {
        failed.push(`${c.name}: ${e.message}`);
      }
    }
    if (made.length) {
      await sortNow({ ids: made, reason: 'import', song: false });
      if (gainSettings().enabled) await gainStage(await StemImport.measureTracks(session, made, { read: (path) => StemImport.read(luna, path) }), () => {});
    }
    say(`Converted ${plural(made.length, 'stem')} to mono.${failed.length ? ` Couldn't convert ${failed.join('; ')}.` : ''}`, failed.length ? 'warn' : 'ok');
  } finally {
    converting = false;
    working(null);
  }
}

function stopTicking() {
  clearInterval(tick);
  tick = null;
}

// ---- Presets tab ----------------------------------------------------------------------------
function uniqueName(base) {
  let name = base;
  for (let i = 2; settings.presets.some((p) => p.name === name); i++) name = `${base} ${i}`;
  return name;
}
function addPreset(p) {
  p = L().normalizePreset(p);
  p.name = uniqueName(p.name);
  settings.presets.push(p);
  choosePreset(p.name);
  return p;
}
function changed() {
  saveSettings();
  render();
}

function colorChoices(current) {
  const seen = new Map();
  const add = (c, label) => {
    const k = L().colorKey(c);
    if (k && !seen.has(k)) seen.set(k, label);
  };
  if (typeof current === 'number') add(current, L().hex(current));
  if (session) for (const t of session.visibleTracks) add(t.color.value, `${L().hex(t.color.value)} (${t.name.value})`);
  for (const [k, cat] of Object.entries(settings.colorMap)) add(Number(k), `${L().hex(Number(k))} (${L().category(cat)?.folder})`);
  return [...seen];
}

function renderRules() {
  // Don't rebuild under someone typing in a rule (a track change would steal the focus).
  if ($('rules').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const preset = activePreset();
  $('createMissing').checked = preset.createMissing;
  $('ruleOrder').value = preset.order ?? 'deepest';
  $('folderList').innerHTML = (session ? L().folderPaths(session).map((e) => e.path) : []).map((p) => `<option value="${esc(p)}">`).join('');
  const body = $('rules');
  body.innerHTML = '';
  preset.rules.forEach((rule, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="num">${i + 1}</td>
      <td><select class="r-cat"><option value="">Any</option>${L().CATEGORIES.map((c) => `<option value="${c.id}">${esc(c.folder)}</option>`).join('')}</select></td>
      <td><input class="r-kw" placeholder="any name" spellcheck="false"></td>
      <td class="r-colcell"><span class="swatch"></span><select class="r-col"><option value="">Any</option></select></td>
      <td><input class="r-dest" list="folderList" placeholder="Folder/Sub-folder" spellcheck="false"></td>
      <td class="r-btns"><button class="up" title="Move up">↑</button><button class="down" title="Move down">↓</button><button class="del" title="Delete rule">✕</button></td>`;
    const cat = tr.querySelector('.r-cat');
    cat.value = rule.category ?? '';
    cat.onchange = () => { rule.category = cat.value || null; changed(); };
    const kw = tr.querySelector('.r-kw');
    kw.value = rule.keywords;
    kw.onchange = () => { rule.keywords = kw.value; changed(); };
    const col = tr.querySelector('.r-col');
    col.innerHTML += colorChoices(rule.color).map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join('');
    col.value = rule.color === null ? '' : L().colorKey(rule.color);
    tr.querySelector('.swatch').style.background = rule.color === null ? 'transparent' : L().hex(rule.color);
    col.onchange = () => { rule.color = col.value ? Number(col.value) : null; changed(); };
    const dest = tr.querySelector('.r-dest');
    dest.value = rule.dest;
    if (session && rule.dest && !L().resolvePath(session, rule.dest)) dest.classList.add('absent');
    dest.onchange = () => { rule.dest = L().joinPath(L().splitPath(dest.value)); changed(); };
    const move = (d) => {
      const j = i + d;
      if (j < 0 || j >= preset.rules.length) return;
      [preset.rules[i], preset.rules[j]] = [preset.rules[j], preset.rules[i]];
      changed();
    };
    tr.querySelector('.up').onclick = () => move(-1);
    tr.querySelector('.down').onclick = () => move(1);
    tr.querySelector('.del').onclick = () => { preset.rules.splice(i, 1); changed(); };
    body.appendChild(tr);
  });
}

function bindPresetControls() {
  $('preset').onchange = () => choosePreset($('preset').value);
  $('editPreset').onchange = () => choosePreset($('editPreset').value);
  $('addRule').onclick = () => { activePreset().rules.push(L().newRule()); changed(); };
  $('ruleOrder').onchange = () => { activePreset().order = $('ruleOrder').value; changed(); };
  $('createMissing').onchange = () => { activePreset().createMissing = $('createMissing').checked; changed(); };
  $('newPreset').onclick = () => addPreset({ name: 'New preset', createMissing: false, rules: [] });
  $('dupPreset').onclick = () => addPreset({ ...structuredClone(activePreset()), name: `${activePreset().name} copy`, rules: activePreset().rules.map((r) => ({ ...r, id: undefined })) });
  $('renamePreset').onclick = () => {
    const p = activePreset();
    const name = $('presetName').value.trim();
    if (!name || name === p.name) return;
    const was = p.name;
    p.name = uniqueName(name);
    nm().presetByTemplate = NewMix.renameAttached(nm().presetByTemplate, was, p.name);
    choosePreset(p.name);
    $('presetName').value = '';
  };
  $('deletePreset').onclick = () => {
    if (settings.presets.length === 1) return say('Keep at least one preset.', 'warn');
    if ($('deletePreset').dataset.armed !== '1') {
      $('deletePreset').dataset.armed = '1';
      $('deletePreset').textContent = 'Click again to delete';
      setTimeout(() => { $('deletePreset').dataset.armed = ''; $('deletePreset').textContent = 'Delete'; }, 3000);
      return;
    }
    nm().presetByTemplate = NewMix.renameAttached(nm().presetByTemplate, activePreset().name, null);
    settings.presets = settings.presets.filter((p) => p !== activePreset());
    $('deletePreset').dataset.armed = '';
    $('deletePreset').textContent = 'Delete';
    choosePreset(settings.presets[0].name);
  };
  $('fromSession').onclick = () => {
    if (!session) return;
    const { preset, unmatched } = L().presetFromSession(session, session.name.value || 'Template');
    if (!preset.rules.length) return say("No folder names I could read in this session. Add rules by hand with Add rule.", 'warn');
    const p = addPreset(preset);
    say(`Built "${p.name}" with ${plural(p.rules.length, 'rule')} from this session's folders.${unmatched.length ? ` No rule for: ${unmatched.join(', ')}.` : ''} Check the rules, then save the template so it remembers this preset.`, 'ok');
    showTab('presets');
  };
  $('exportPresets').onclick = () => {
    const box = $('presetBox');
    box.hidden = false;
    box.value = JSON.stringify({ presets: settings.presets.map(({ rules, ...p }) => ({ ...p, rules: rules.map(({ id, ...r }) => r) })), colorMap: settings.colorMap }, null, 2);
    box.select();
    $('importPresets').hidden = false;
  };
  $('importPresets').onclick = () => {
    try {
      const data = JSON.parse($('presetBox').value);
      const list = Array.isArray(data) ? data : (data.presets ?? [data]);
      for (const p of list) {
        const n = L().normalizePreset(p);
        const i = settings.presets.findIndex((x) => x.name === n.name);
        if (i >= 0) settings.presets[i] = n;
        else settings.presets.push(n);
      }
      if (data.colorMap) settings.colorMap = { ...settings.colorMap, ...data.colorMap };
      saveSettings();
      renderPresetPicker();
      render();
      say(`Imported ${plural(list.length, 'preset')}.`, 'ok');
    } catch (e) {
      say(`Couldn't read that: ${e.message}`, 'err');
    }
  };
  $('resetDefault').onclick = () => {
    const i = settings.presets.findIndex((p) => p.name === 'Default');
    const d = L().defaultPreset();
    if (i >= 0) settings.presets[i] = d;
    else settings.presets.unshift(d);
    choosePreset('Default');
    say('Default preset restored.', 'ok');
  };
}

function showTab(name) {
  for (const t of ['newmix', 'sort', 'import', 'presets', 'settings']) {
    $(`tab-${t}`).classList.toggle('on', t === name);
    $(`tab-${t}`).setAttribute('aria-pressed', String(t === name));
    $(`view-${t}`).hidden = t !== name;
  }
}

// ---- Import tab ------------------------------------------------------------------------------
let importItems = [];
let importing = false;
const droppedFiles = new Map(); // pseudo-path -> File, for files dropped as bytes (browser)
const stemSettings = () => ({ fake: settings.fake, hard: settings.hard, mono: settings.mono, pairs: settings.pairs });
const readStem = async (path) => (droppedFiles.has(path) ? new Uint8Array(await droppedFiles.get(path).arrayBuffer()) : StemImport.read(luna, path));

async function choosePaths(kind) {
  if (!luna) return;
  try {
    const paths = kind === 'folder'
      ? await luna.gui.chooseFolders({ title: 'Choose a folder of stems', allowMultiple: true })
      : await luna.gui.chooseFiles({ title: 'Choose stems', allowMultiple: true, filters: ['*.wav;*.aif;*.aiff;*.aifc;*.flac;*.mp3;*.m4a;*.caf'] });
    if (paths?.length) await scanPaths(paths);
  } catch (e) {
    say(`Couldn't open the file dialog: ${e.message}`, 'err');
  }
}

async function scanPaths(paths) {
  droppedFiles.clear();
  importStatus('Looking for audio files…');
  const files = await StemImport.expand(luna, paths);
  await analyzeFiles(files);
}

async function scanDroppedFiles(fileList) {
  droppedFiles.clear();
  const files = [...fileList].filter((f) => StemLogic.AUDIO_EXT.test(f.name));
  files.forEach((f, i) => droppedFiles.set(`drop:${i}/${f.name}`, f));
  await analyzeFiles([...droppedFiles.keys()]);
}

async function analyzeFiles(paths) {
  if (!paths.length) {
    importItems = [];
    renderImport();
    return importStatus('No audio files there.', 'warn');
  }
  importItems = await StemImport.analyze(paths, {
    read: readStem,
    settings: stemSettings(),
    onProgress: (n, total, path) => importStatus(`Analyzing ${n} of ${total}: ${StemLogic.baseName(path).replace(/^drop:\d+\//, '')}`),
  });
  for (const it of importItems) it.name = it.name.replace(/^drop:\d+\//, '');
  importStatus('');
  renderImport();
}

// ---- Working overlay ------------------------------------------------------------------------
// Covers the window while a long job runs, so it's clear Session Prep is busy (and the window's
// controls can't start a second job). working({ title, step?, hint? }) opens or updates it,
// working('text') sets the detail line, working(null) closes it.
let busyState = null;
let busyTimer = null;
function working(arg) {
  const el = $('busy');
  if (arg === null) {
    busyState = null;
    clearInterval(busyTimer);
    busyTimer = null;
    el.hidden = true;
    return;
  }
  if (typeof arg === 'string') {
    if (busyState) busyState.detail = arg;
  } else {
    busyState = { started: busyState?.started ?? Date.now(), detail: '', ...busyState, ...arg };
    if (!busyTimer) busyTimer = setInterval(renderBusy, 1000);
  }
  renderBusy();
}
function renderBusy() {
  if (!busyState) return;
  const secs = Math.round((Date.now() - busyState.started) / 1000);
  const time = secs >= 5 ? ` · ${secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} s` : `${secs} s`}` : '';
  $('busyTitle').textContent = busyState.title ?? 'Working…';
  $('busyStep').textContent = (busyState.step ?? '') + time;
  $('busyDetail').textContent = busyState.detail ?? '';
  $('busyHint').textContent = busyState.hint ?? '';
  $('busy').hidden = false;
}

function importStatus(text, kind = '') {
  $('importStatus').textContent = text;
  $('importStatus').className = kind;
  if (!newMixRunning) $('nmStatus').textContent = text; // choosing stems on New Mix shows progress there too
  if (busyState && kind !== 'err') working(text);
}

const fmtInfo = (it) => {
  if (!it.channels) return StemLogic.baseName(it.paths[0]).split('.').pop().toUpperCase();
  const ch = it.kind === 'pair' ? '2 × mono' : it.channels === 1 ? 'mono' : it.channels === 2 ? 'stereo' : `${it.channels} ch`;
  return `${ch} · ${Math.round(it.sampleRate / 100) / 10} kHz · ${it.bits}-bit · ${it.seconds >= 60 ? `${Math.floor(it.seconds / 60)}:${String(Math.round(it.seconds % 60)).padStart(2, '0')}` : `${it.seconds.toFixed(1)} s`}`;
};

const khz = (rate) => `${Math.round(rate / 100) / 10} kHz`;

/** The Import tab's warnings for one stem: no audio, same audio as another, an odd sample rate. */
function stemWarnings(it, rate) {
  return [
    it.silent ? '⚠ No audio' : null,
    it.duplicateOf ? `⚠ Same audio as ${it.duplicateOf}` : null,
    it.rateOff && rate ? `⚠ ${khz(it.sampleRate)}, the others are ${khz(rate)}` : null,
  ].filter(Boolean);
}

/** Stems that will be imported (not set to "Don't import"). */
const toImport = () => importItems.filter((it) => it.action !== 'skip');

function renderImport() {
  const body = $('importRows');
  body.innerHTML = '';
  const chk = StemImport.markChecks(importItems); // idempotent; marks duplicates and odd rates
  for (const it of importItems) {
    const tr = document.createElement('tr');
    const warn = stemWarnings(it, chk.rate);
    tr.className = it.action === 'skip' ? 'skipped' : warn.length ? 'silent' : StemImport.converts(it) ? 'converts' : '';
    tr.innerHTML = `<td class="name"></td><td class="fmt"></td><td class="verdict"></td><td><select class="act"></select></td><td class="guess"></td>`;
    tr.querySelector('.name').textContent = it.name;
    tr.querySelector('.name').title = it.paths.join('\n');
    tr.querySelector('.fmt').textContent = fmtInfo(it);
    tr.querySelector('.verdict').textContent = it.error ? `Couldn't read: ${it.error}` : (it.silent ? warn : [StemLogic.VERDICT_LABEL[it.verdict], ...warn]).join(' · ');
    const act = tr.querySelector('.act');
    act.innerHTML = it.actions.map((a) => `<option value="${a}">${StemLogic.ACTION_LABEL[a]}</option>`).join('');
    act.value = it.action;
    act.disabled = it.actions.length < 2;
    act.onchange = () => { it.action = act.value; renderImport(); };
    tr.querySelector('.guess').textContent = it.category ? L().category(it.category).folder : '';
    body.appendChild(tr);
  }
  const n = toImport().length;
  const conv = importItems.filter(StemImport.converts).length;
  $('importGo').disabled = !n || importing || !session;
  $('importGo').textContent = n ? `Import ${plural(n, 'stem')}` : 'Import';
  $('importSummary').textContent = importItems.length ? `${plural(n, 'stem')}${conv ? `, ${conv} converted` : ''}${checkCounts(chk)}. ${importRouteText()}` : '';
  $('importEmpty').hidden = importItems.length > 0;
  renderNewMix();
}

/** ", 1 with no audio, 1 duplicate not imported, 2 at 44.1 kHz" for the stem counts. */
function checkCounts(chk) {
  const silentN = importItems.filter((it) => it.silent && it.action !== 'skip').length;
  const dupes = chk.duplicates.filter((it) => it.action === 'skip').length;
  const skipped = importItems.filter((it) => it.action === 'skip').length - dupes;
  const odd = chk.rateOff.filter((it) => it.action !== 'skip');
  const rates = [...new Set(odd.map((it) => khz(it.sampleRate)))].join(' / ');
  return [
    silentN ? `, ⚠ ${silentN} with no audio` : '',
    dupes ? `, ${plural(dupes, 'duplicate')} not imported` : '',
    skipped ? `, ${skipped} set to not import` : '',
    odd.length ? `, ⚠ ${odd.length} at ${rates}` : '',
  ].join('');
}

function importRouteText() {
  const how = droppedFiles.size || settings.method === 'direct' ? 'Placed by the add-on' : "Through LUNA's import, so LUNA can detect instruments";
  const where = settings.placeAt === 'playhead' ? 'at the playhead' : 'at the session start';
  return `${how}, ${where}${settings.cleanOnImport ? ', names cleaned up' : ''}${settings.sortAfterImport ? `, then sorted${settings.groupPerFolder ? ' and grouped' : ''}` : ''}.`;
}

/** Import `items` into the bound session. -> { ids, silent: [{ name, trackId }], rateOff: { rate, tracks }, failed: [{ name, error }] } */
// ---- Gain staging ----------------------------------------------------------------------------

/** Settings > Gain staging: the switch, the mode, and a target per category for that mode. */
function bindGain() {
  const save = (change) => {
    const g = gainSettings();
    change(g);
    settings.gain = g;
    saveSettings();
    renderGain();
  };
  $('gainOn').onchange = () => save((g) => { g.enabled = $('gainOn').checked; });
  // New Mix's switch is the same setting (it used to be its own; an old "on" carries over).
  if (settings.newMix?.gain && !gainSettings().enabled) {
    settings.gain = { ...gainSettings(), enabled: true };
    saveSettings();
  }
  if (settings.newMix) delete settings.newMix.gain;
  $('nmGain').onchange = () => save((g) => { g.enabled = $('nmGain').checked; });
  $('gainMode').onchange = () => save((g) => { g.mode = $('gainMode').value; });
  $('gainCeiling').onchange = () => save((g) => { const v = Number($('gainCeiling').value); if (Number.isFinite(v)) g.ceiling = Math.min(0, v); });
  $('gainMaxBoost').onchange = () => save((g) => { const v = Number($('gainMaxBoost').value); if (Number.isFinite(v)) g.maxBoost = Math.max(0, v); });
  $('gainReset').onclick = () => save((g) => { g.targets = { ...g.targets, [g.mode]: {} }; });
  renderGain();
}
function renderGain() {
  const g = gainSettings();
  $('gainOn').checked = !!g.enabled;
  $('nmGain').checked = !!g.enabled;
  $('gainMode').value = g.mode;
  $('gainCeiling').value = g.ceiling;
  $('gainCeiling').disabled = g.mode === 'peak';
  $('gainMaxBoost').value = g.maxBoost;
  $('gainReset').disabled = !Object.keys(g.targets[g.mode] ?? {}).length;
  const box = $('gainTargets');
  if (box.contains(document.activeElement)) return;
  box.innerHTML = '';
  const t = gainTargets(g.mode);
  const unit = g.mode === 'peak' ? 'dBFS' : 'LUFS';
  const cats = [...L().CATEGORIES.filter((c) => c.id !== 'refs').map((c) => [c.id, c.folder]), ['other', 'Anything else']];
  for (const [id, label] of cats) {
    const l = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'number';
    input.step = '0.5';
    input.min = '-60';
    input.max = '0';
    input.value = t[id];
    input.setAttribute('aria-label', `${label} target in ${unit}`);
    input.onchange = () => {
      const v = Number(input.value);
      if (!Number.isFinite(v)) return;
      const s2 = gainSettings();
      s2.targets = { ...s2.targets, [s2.mode]: { ...(s2.targets[s2.mode] ?? {}), [id]: Math.min(0, v) } };
      settings.gain = s2;
      saveSettings();
      $('gainReset').disabled = false;
    };
    l.append(`${label} `, input, ` ${unit}`);
    box.appendChild(l);
  }
}


const GAIN_DEFAULTS = { enabled: false, mode: 'loudness', targets: { loudness: {}, peak: {} }, ceiling: -1, maxBoost: 12 };
let lastImportTracks = []; // StemImport.run()'s tracks from the latest import: { item, trackId, side }
let lastGain = null; // the latest gain staging, for the after-import pop-up
const gainSettings = () => ({ ...GAIN_DEFAULTS, ...(settings.gain ?? {}), targets: { ...GAIN_DEFAULTS.targets, ...(settings.gain?.targets ?? {}) } });
/** The targets in use for a mode: the built-in ones with the user's changes on top. */
const gainTargets = (mode = gainSettings().mode) => ({ ...StemLogic.GAIN_TARGETS[mode], ...(gainSettings().targets[mode] ?? {}) });

/**
 * Set clip gain on the tracks the latest import made (after the sort, so categories are
 * known), one undo step. -> { plan, mode, changed } or { error }, or null with nothing to do.
 */
async function gainStage(tracks = lastImportTracks, onStatus = importStatus) {
  const g = gainSettings();
  let live = (tracks ?? []).filter((t) => session?.tracks.byId(t.trackId));
  if (!live.length) return null;
  // Stems Session Prep couldn't decode (MP3s) are measured from the session's copy, which LUNA
  // keeps as WAV.
  const unread = live.filter((t) => !t.item?.levels && !t.side);
  if (unread.length) {
    onStatus(`Measuring ${plural(unread.length, 'stem')} from the session's copy`);
    const again = new Map((await StemImport.measureTracks(session, unread.map((t) => t.trackId), { read: (path) => StemImport.read(luna, path) }).catch(() => [])).map((m) => [m.trackId, m]));
    live = live.map((t) => (again.get(t.trackId)?.item.levels ? { ...t, item: { ...t.item, levels: again.get(t.trackId).item.levels, action: 'keep' } } : t));
  }
  onStatus('Setting clip gain');
  const cats = songCategories();
  const plan = StemImport.gainPlan(live, { categoryOf: (id) => saved[id] ?? cats[id] ?? null, mode: g.mode, targets: gainTargets(g.mode), ceiling: g.ceiling, maxBoost: g.maxBoost });
  for (const p of plan) p.name = session.tracks.byId(p.trackId)?.name.value || p.name;
  try {
    const { clips, missed } = await StemImport.applyGain(session, plan, { raw: luna.raw });
    // Tracks whose clips never showed keep their gain at 0: list them, not as done.
    for (const p of plan) if (!p.skip && missed.includes(p.name)) p.skip = 'no clips';
    return { plan, mode: g.mode, changed: clips, missed };
  } catch (e) {
    return { plan, mode: g.mode, error: e.message };
  }
}

/**
 * Name cleanup for just-imported stems (`clean`: { artist?, song? }, else the ones New Mix
 * saved in this session), the same for Session Prep's imports and stems LUNA brought in.
 */
async function cleanImported(ids, clean = {}, onStatus = importStatus) {
  const info = await L().mixInfo(session).catch(() => ({ artist: '', song: '' }));
  const ctx = { ...cleanContext(), ...clean, artist: clean.artist || info.artist, song: clean.song || info.song };
  const changes = L().nameChanges(session, ids, ctx);
  if (!changes.length) return 0;
  onStatus(`Cleaning up ${plural(changes.length, 'name')}`);
  await L().renameTracks(session, changes).catch((e) => say(`Couldn't rename every stem: ${e.message}`, 'warn'));
  return changes.length;
}

async function importStems(items, { onStatus = importStatus, clean = settings.cleanOnImport ? {} : null } = {}) {
  const startTick = settings.placeAt === 'playhead' ? (session.transport.playStart.value ?? 0) : 0;
  const { tracks, failed } = await StemImport.run(session, items, {
    method: settings.method,
    detectConverted: settings.detectConverted,
    startTick,
    read: readStem,
    upload: droppedFiles.size > 0,
    colorMap: settings.colorMap,
    quietMs: settings.quietSec * 1000,
    maxMs: settings.maxSec * 1000,
    colorChange: settings.colorAlsoDetects !== false,
    isDetected,
    onEvent: (e) => {
      if (e.type === 'file') onStatus(`Importing ${e.index + 1} of ${e.total}: ${e.item.name}`);
      if (e.type === 'detecting') onStatus(`Waiting for LUNA to detect ${plural(e.total, 'track')} before converting`);
      if (e.type === 'convert') onStatus(`Converting ${e.item.name}`);
    },
  });
  const ids = [...new Set(tracks.map((t) => t.trackId))].filter((id) => session.tracks.byId(id));
  // Names are tidied before LUNA's detection and the sort read them.
  if (clean) await cleanImported(ids, clean, onStatus);
  const silent = StemImport.silentTracks(tracks)
    .filter((x) => session.tracks.byId(x.trackId))
    .map((x) => ({ ...x, name: session.tracks.byId(x.trackId).name.value || x.name }));
  // Stems whose sample rate differs from the session's, when LUNA tells us the session's.
  const sessionRate = await StemImport.sessionSampleRate(luna, session);
  const rateOff = {
    rate: sessionRate,
    tracks: sessionRate ? tracks.filter((t) => t.item.sampleRate && t.item.sampleRate !== sessionRate && session.tracks.byId(t.trackId)).map((t) => ({ trackId: t.trackId, name: session.tracks.byId(t.trackId).name.value || t.item.name, rate: t.item.sampleRate })) : [],
  };
  lastImportTracks = tracks;
  // Converts that failed on LUNA's route: the track is in, as LUNA imported it (still stereo).
  const unconverted = failed.filter((f) => f.kept && session.tracks.byId(f.trackId)).map((f) => ({ trackId: f.trackId, name: session.tracks.byId(f.trackId).name.value || f.item.name, reason: L().explainError(f.error) }));
  return { ids, silent, rateOff, unconverted, failed: failed.map((f) => ({ name: f.item.name, error: L().explainError(f.error), item: f.kept ? null : f.item })) };
}

/** Wait until LUNA has analyzed (or recolored) the tracks `ids`, or the wait runs out. Both import routes. */
async function waitForDetection(ids, { onStatus = importStatus } = {}) {
  const d = L().createDetector(detectorOpts());
  const t0 = Date.now();
  for (const id of ids) d.added(id, session.tracks.byId(id).color.value, t0, settings.colorAlsoDetects !== false ? settings.colorMap : {}, { detected: isDetected(id) });
  const offs = ids.map((id) => session.tracks.byId(id).color.onChange(() => d.changed(id, session.tracks.byId(id)?.color.value, Date.now())));
  try {
    await new Promise((resolve) => {
      const iv = setInterval(() => {
        markDetected(d);
        const st = d.status(Date.now());
        onStatus(`Waiting for LUNA: ${st.detected} of ${plural(st.total, 'track')} detected`);
        if (st.ready) { clearInterval(iv); resolve(); }
      }, 300);
    });
  } finally {
    offs.forEach((off) => off());
  }
}

async function runImport() {
  if (!session || importing || !toImport().length) return;
  importing = true;
  renderImport();
  working({ title: `Importing ${plural(toImport().length, 'stem')}`, step: settings.sortAfterImport ? 'Import, wait for LUNA\'s analysis, then sort' : 'Import' });
  try {
    const { ids, failed, silent, rateOff, unconverted } = await importStems(importItems);
    const retry = failed.filter((f) => f.item).map((f) => f.item);
    const failedText = failed.length ? ` ${plural(failed.length, 'stem')} failed: ${failed.map((f) => `${f.name}: ${f.error}`).join('; ')}.${retry.length ? ` ${retry.length === 1 ? "It's" : "They're"} still listed on the Import tab to try again.` : ''}` : '';
    lastGain = null;
    if (settings.sortAfterImport && ids.length) {
      // Let LUNA finish analyzing what it imported (both routes), then sort just those tracks.
      await waitForDetection(ids);
      importStatus('');
      const moved = await sortNow({ ids, reason: 'import' });
      const left = ids.length - moved;
      const leftText = left ? ` ${plural(left, 'stem')} had no matching folder and ${left === 1 ? 'is' : 'are'} under Unsorted.` : '';
      say(`Imported ${plural(ids.length, 'stem')} and sorted ${moved}.${leftText}${failedText}`, failed.length ? 'warn' : 'ok');
    } else {
      importStatus('');
      say(`Imported ${plural(ids.length, 'stem')}.${failedText}`, failed.length ? 'warn' : 'ok');
    }
    if (gainSettings().enabled && ids.length) {
      lastGain = await gainStage();
      importStatus('');
      if (lastGain?.error) say(`Couldn't set clip gain: ${lastGain.error}`, 'warn');
    }
    importItems = retry; // what didn't make it in stays listed, to try again
    if (!retry.length) droppedFiles.clear();
    renderImport();
    renderNewMix();
    showTab('sort');
    warnAfterImport({ silent, rateOff, gain: lastGain, unconverted });
  } catch (e) {
    importStatus(`Import failed: ${e.message}`, 'err');
  } finally {
    working(null);
    importing = false;
    renderImport();
  }
}

function bindImport() {
  $('chooseFolder').onclick = () => choosePaths('folder');
  $('chooseFiles').onclick = () => choosePaths('files');
  $('importGo').onclick = runImport;
  $('importClear').onclick = () => { importItems = []; droppedFiles.clear(); renderImport(); };
  const zone = $('dropZone');
  // In LUNA, drops arrive as paths (LUNA claims file drags while this is registered).
  try {
    // bindControls runs again once preferences load; register the drop handler only once.
    if (Luna.canDropPaths?.() && !bindImport.pathDrop) {
      bindImport.pathDrop = true;
      Luna.onPathDrop({
        drop: ({ paths }) => { showTab('import'); scanPaths(paths); },
        enter: () => zone.classList.add('over'),
        leave: () => zone.classList.remove('over'),
      });
    }
  } catch {
    /* not in LUNA */
  }
  // Elsewhere (and older LUNA), drops are ordinary HTML drops carrying File objects.
  zone.ondragover = (e) => { e.preventDefault(); zone.classList.add('over'); };
  zone.ondragleave = () => zone.classList.remove('over');
  zone.ondrop = (e) => {
    e.preventDefault();
    zone.classList.remove('over');
    if (e.dataTransfer?.files?.length) scanDroppedFiles(e.dataTransfer.files);
  };
  renderImport();
}

// ---- Session wiring --------------------------------------------------------------------------
async function bindSession() {
  release();
  overrides = {};
  learnFor = new Map();
  placed = new Map();
  saved = {};
  selected = new Set();
  anchor = null;
  resetDetector();
  song = { tempo: null, key: null, inputs: null, now: null };
  closeSongDialog();
  session = luna.sessions.current();
  $('remembered').textContent = '';
  $('autoStatus').textContent = '';
  if (!session) {
    $('status').textContent = 'no session open';
    $('rows').innerHTML = '';
    return;
  }
  const bound = session;
  try {
    await NewMix.readySession(session, { onWait: () => { $('status').textContent = 'waiting for LUNA to finish loading…'; } });
  } catch (e) {
    if (session === bound) $('status').textContent = `couldn't read the session: ${e.message}`;
    return;
  }
  if (session !== bound) return; // another session took focus meanwhile
  await session.buses.load();
  $('status').textContent = session.name.value ?? session.uid;
  renderImport();
  try {
    saved = await L().loadSavedCategories(session);
  } catch {
    saved = {};
  }
  // A session (or the template it came from) can carry its own preset.
  try {
    const name = await L().rememberedPreset(session);
    if (name && settings.presets.some((p) => p.name === name)) {
      settings.active = name;
      renderPresetPicker();
      $('remembered').textContent = 'saved in this session';
    } else if (name) {
      say(`This session uses preset "${name}", which isn't on this computer. Import it from Presets.`, 'warn');
    }
  } catch {
    /* storage unavailable */
  }
  // LUNA's instrument analysis of each track's files, followed live.
  tracker = null;
  try {
    const bound = session;
    const t = await AddOnAnalysis.createTracker(session, { onChange: () => { markDetected(); render(); refreshSongSoon(); } });
    if (session !== bound) t.dispose(); // the session changed while this loaded
    else {
      tracker = t;
      keep(() => { t.dispose(); if (tracker === t) tracker = null; });
    }
  } catch (e) {
    say(`Couldn't follow LUNA's analysis in this session (${e.message}). Sorting uses names and colors.`, 'warn');
  }
  render();

  // Tracks there when the session opened are not "new"; auto-sort only handles arrivals.
  const known = new Set(session.tracks.items.map((t) => t.id));
  const watched = new Set();
  const watchTrack = (t) => {
    keep(t.instrumentDetermined.onChange(() => { if (t.instrumentDetermined.value) detector?.detected(t.id, Date.now()); render(); }));
    keep(t.name.onChange(() => { detector?.activity(Date.now()); render(); }));
    keep(t.color.onChange(() => { detector?.changed(t.id, t.color.value, Date.now()); render(); }));
    keep(t.folderUid.onChange(render));
  };
  const watchAll = () => {
    for (const t of session.tracks.items) {
      if (!watched.has(t.id)) { watched.add(t.id); watchTrack(t); }
      if (!known.has(t.id)) { known.add(t.id); trackArrived(t); }
    }
    for (const b of session.buses.items) {
      if (!watched.has(b.id)) { watched.add(b.id); keep(b.name.onChange(render)); keep(b.folderUid.onChange(render)); keep(b.color.onChange(render)); }
    }
  };
  watchAll();
  keep(session.tracks.onChange(() => {
    watchAll();
    for (const id of [...selected]) if (!session.tracks.byId(id)) selected.delete(id);
    render();
  }));
  keep(session.buses.onChange(() => { watchAll(); render(); }));
  keep(session.context.selectionTracks.onChange(followLunaSelection));
  refreshSong({ force: true }); // the summary line shows even while the box is closed
}

// ---- Song: tempo and key -------------------------------------------------------------------------

let song = { tempo: null, key: null, inputs: null, now: null, applied: null }; // the latest estimate
let songBusy = false;
let songTimer = null;

function songCategories() {
  const rows = session ? L().rows(session, activePreset(), settings.colorMap, rowOpts()) : [];
  return Object.fromEntries(rows.map((r) => [r.id, r.category]));
}

/** Read LUNA's analysis again and re-estimate. Quietly does nothing while the box is closed. */
async function refreshSong({ force = false } = {}) {
  if (!session || (!force && !$('song').open && !songDialogOpen)) return;
  const bound = session;
  try {
    const cats = songCategories();
    const inputs = await AddOnAnalysis.songInputs(session, { categoryOf: (id) => cats[id] ?? null });
    const now = await SongSession.current(session);
    const applied = await SongSession.remembered(session).catch(() => null);
    if (session !== bound) return;
    song = { tempo: SongLogic.estimateTempo(inputs.tempo), key: SongLogic.estimateKey(inputs.chords), inputs, now, applied };
    renderSong();
  } catch (e) {
    $('songNow').textContent = `Couldn't read LUNA's analysis: ${e.message}`;
  }
}
const refreshSongSoon = () => {
  clearTimeout(songTimer);
  songTimer = setTimeout(() => refreshSong(), 1000);
};

/** " · Applied 90 BPM, G minor on Dec 3": what Session Prep last set in this session, if anything. */
function appliedText(a) {
  const what = [a?.tempo ? `${a.tempo} BPM` : null, a?.key ?? null].filter(Boolean).join(', ');
  if (!what) return '';
  const d = a.appliedAt ? new Date(a.appliedAt) : null;
  const when = d && !Number.isNaN(d.getTime()) ? ` on ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : '';
  return ` · Applied ${what}${when}`;
}

function renderSong() {
  const { tempo, key, inputs, now } = song;
  // Tempo
  if (tempo) {
    $('songBpm').value = tempo.bpm;
    const pct = Math.round(tempo.agreement * 100);
    $('songTempoNote').textContent = tempo.uncertain
      ? tempo.rhythmic ? `uncertain: only ${pct}% of the weight agrees` : 'uncertain: no drums or percussion to go on'
      : `from ${tempo.from.join(', ')} (${pct}% agree)`;
  } else {
    $('songBpm').value = '';
    $('songTempoNote').textContent = 'LUNA has no tempo analysis for these stems yet.';
  }
  // Key: the best first, then its relative, then the rest by score.
  const sel = $('songKey');
  sel.innerHTML = '';
  if (key) {
    const order = [key.ranked[0], ...(key.alternative ? [key.ranked.find((r) => SongLogic.sameKey(r.key, key.alternative.key))] : []), ...key.ranked.slice(1)];
    const seen = new Set();
    for (const r of order) {
      const id = `${r.key.pc}${r.key.minor ? 'm' : ''}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const o = document.createElement('option');
      o.value = SongLogic.keyName(r.key, { ascii: true });
      o.textContent = r === key.ranked[0] ? `${r.name} (best)` : key.alternative && SongLogic.sameKey(r.key, key.alternative.key) ? `${r.name} (relative, close)` : r.name;
      sel.appendChild(o);
    }
    const n = key.stems.length;
    $('songKeyNote').textContent = `from the chords of ${plural(n, 'stem')}${key.alternative ? '. Relative keys share their notes; pick by ear.' : ''}`;
  } else {
    const o = document.createElement('option');
    o.value = '';
    o.textContent = 'no chords yet';
    sel.appendChild(o);
    const can = inputs?.needChords.length ?? 0;
    $('songKeyNote').textContent = can ? `LUNA doesn't find keys on import. Detect key runs Detect Chords on ${plural(Math.min(3, can), 'stem')}.` : 'No harmonic stems (bass, keys, guitars, synths, strings) to detect chords on.';
  }
  $('songDetect').disabled = songBusy || !(inputs?.needChords.length);
  // Summary and the session now
  const nowText = now ? `Session now: ${now.bpm ?? '?'} BPM${now.tempoEvents > 1 ? ' (with tempo changes)' : ''}, ${now.key ? now.key.name : 'no key set'}${appliedText(song.applied)}` : '';
  $('songNow').textContent = nowText;
  const parts = [];
  if (tempo) parts.push(`${tempo.bpm} BPM${tempo.uncertain ? '?' : ''}`);
  if (key) parts.push(key.alternative ? `${key.name} or ${key.alternative.name}` : key.name);
  $('songSummary').textContent = parts.length ? parts.join(' · ') : "tempo and key from LUNA's analysis";
  for (const id of ['songApply', 'songApplyTempo', 'songApplyKey']) $(id).disabled = songBusy;
  $('songApplyTempo').disabled ||= !(Number($('songBpm').value) > 0);
  $('songApplyKey').disabled ||= !sel.value;
  $('songApply').disabled ||= !(Number($('songBpm').value) > 0) && !sel.value;
  // Per stem
  const body = $('songStemRows');
  body.innerHTML = '';
  if (!inputs) return;
  const byTrack = new Map();
  const add = (trackId, name, category) => byTrack.get(trackId) ?? byTrack.set(trackId, { name, category, tempo: [], chords: null }).get(trackId);
  for (const t of inputs.tempo) add(t.trackId, t.name, t.category).tempo.push(...t.candidates);
  for (const c of inputs.chords) {
    const e = add(c.trackId, c.name, c.category);
    e.chords = [...new Set(c.segments.map((x) => x.name).filter((x) => x !== 'N'))];
  }
  for (const n of inputs.needChords) add(n.trackId, n.name, n.category);
  const agrees = new Set((tempo?.stems ?? []).filter((x) => x.agrees).map((x) => x.name));
  for (const e of byTrack.values()) {
    const tr = document.createElement('tr');
    const guesses = e.tempo.slice(0, 3).map((c) => `<span class="${SongLogic.isNoise(c.bpm) ? 'noise' : ''}" title="score ${Number(c.score).toFixed(2)}">${SongLogic.roundBpm(c.bpm)}</span>`).join(', ');
    tr.innerHTML = `<td class="${agrees.has(e.name) ? 'agree' : ''}">${esc(e.name)}</td><td>${esc(e.category ? categoryName(e.category) : '?')}</td><td>${guesses || '—'}</td><td>${e.chords ? esc(e.chords.slice(0, 8).join(' ')) + (e.chords.length > 8 ? ' …' : '') : '—'}</td>`;
    body.appendChild(tr);
  }
}

async function detectKey() {
  if (!session || songBusy || !song.inputs?.needChords.length) return;
  songBusy = true;
  renderSong();
  working({ title: 'Detecting the key', hint: "LUNA's Detect Chords can take a while on long stems." });
  try {
    const r = await SongSession.detectChords(session, song.inputs.needChords, {
      keepChords: !!settings.keepChords,
      onProgress: ({ index, count, name }) => {
        $('songKeyNote').textContent = `Detecting chords on ${name} (${index + 1} of ${count})…`;
        working({ step: `${name} (${index + 1} of ${count})` });
      },
    });
    const failed = r.failed.length ? ` Failed on ${r.failed.map((f) => f.name).join(', ')}: ${r.failed[0].error}` : '';
    say(`Detected chords on ${r.ran.join(', ') || 'nothing'}.${r.restored ? ' The chord ruler was put back as it was.' : ''}${failed}`, r.failed.length ? 'warn' : 'ok');
  } catch (e) {
    say(`Detect key failed: ${e.message}`, 'err');
  } finally {
    working(null);
    songBusy = false;
    await refreshSong({ force: true });
  }
}

/** What Apply did to clips, for the status line. */
function clipNote(r) {
  const parts = [];
  if (r.unstretched) parts.push(`Kept ${plural(r.unstretched, 'stem')} at ${r.unstretched === 1 ? 'its' : 'their'} own speed.`);
  if (r.movedBack) parts.push(`Moved ${plural(r.movedBack, 'clip')} back to where they were in time.`);
  if (r.stretched) parts.push(`${plural(r.stretched, 'clip')} you had stretched now ${r.stretched === 1 ? 'follows' : 'follow'} the new tempo.`);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

async function applySong({ tempo = true, key = true } = {}) {
  if (!session || songBusy) return;
  const bpm = tempo ? Number($('songBpm').value) : 0;
  const keyName = key ? $('songKey').value : '';
  if (!(bpm > 0) && !keyName) return;
  songBusy = true;
  renderSong();
  try {
    const r = await SongSession.apply(session, { bpm: bpm > 0 ? bpm : null, key: keyName || null });
    await SongSession.remember(session, { tempo: r.tempo, key: r.key }).catch(() => {});
    const done = [r.tempo ? `tempo ${r.tempo} BPM` : null, r.key ? `key ${r.key}` : null].filter(Boolean).join(' and ');
    say(`${done ? `Set ${done}.` : 'Nothing changed.'}${clipNote(r)} ${r.skipped.join(' ')}`.trim(), r.skipped.length || r.stretched ? 'warn' : 'ok');
    closeSongDialog();
  } catch (e) {
    say(`Apply failed: ${e.message}`, 'err');
  } finally {
    songBusy = false;
    await refreshSong({ force: true });
  }
}

// ---- Tempo and key after a sort ----------------------------------------------------------------

const songAlways = new Set(); // session uids Always has already set (or tried), in this window
const songDeclined = new Map(); // session uid -> the offer turned down ("Not now"), not asked again
let songDialogOpen = false;
let songAskAfterNewMix = null; // New Mix's "ask": the pop-up's text, shown when the run ends

/** "100 BPM and G minor (or B♭ major)": what an offer (SongLogic.offerAfterSort) would set. */
const offerText = (o) => [o.bpm ? `${o.bpm} BPM` : null, o.key ? (o.key.alternative ? `${o.key.name} (or ${o.key.alternative.name})` : o.key.name) : null].filter(Boolean).join(' and ');
const offerId = (o) => `${o.bpm ?? ''}|${o.key?.name ?? ''}`;

/**
 * The Song bar as a pop-up: its controls (tempo with ½× and 2×, the key list, Detect key, Apply)
 * move into the dialog while it's open and back into the bar when it closes.
 */
function openSongDialog(text) {
  const body = document.querySelector('#song .song-body');
  if (body) $('songDialogBody').appendChild(body);
  $('songDialogText').textContent = text;
  // Bound here, not at startup: the dialog's markup comes after the scripts in index.html.
  $('songDialogNo').onclick = closeSongDialog;
  $('songDialog').onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      $('songDialogNo').click();
    }
  };
  $('songDialog').hidden = false;
  songDialogOpen = true;
  renderSong();
  $('songApply').focus();
}
function closeSongDialog() {
  if (!songDialogOpen) return;
  const body = document.querySelector('#songDialogBody .song-body');
  if (body) $('song').appendChild(body);
  $('songDialog').hidden = true;
  songDialogOpen = false;
}

/**
 * After a sort that moved tracks, per Settings > Song:
 *   Ask: when the stems' tempo or key differs from the session's, pop up the Song controls to
 *        check (½×, 2×, another key) and apply. Not again for an offer turned down.
 *   Always: set them, once per session, and only until Session Prep has set a song there.
 */
async function songAfterSort() {
  const mode = settings.songAfterSort ?? 'ask';
  if (!session || mode === 'never' || newMixRunning || songBusy || songDialogOpen) return;
  const bound = session;
  try {
    await refreshSong({ force: true });
    if (session !== bound) return;
    if (mode === 'always') {
      if (songAlways.has(bound.uid) || (song.applied && (song.applied.tempo || song.applied.key))) return;
      songAlways.add(bound.uid);
      songBusy = true;
      try {
        const r = await newMixSong('always', (step) => say(`${step}…`));
        say(`Tempo and key after the sort: ${r.note}`, 'ok');
      } finally {
        songBusy = false;
        await refreshSong({ force: true });
      }
      return;
    }
    // Ask: compare with the session as it is now, whatever set it before.
    const offer = SongLogic.offerAfterSort({ ...song, applied: null });
    if (!offer || songDeclined.get(bound.uid) === offerId(offer)) return;
    const now = song.now ? [song.now.bpm ? `${SongLogic.roundBpm(song.now.bpm)} BPM` : null, song.now.key?.name ?? 'no key'].filter(Boolean).join(', ') : 'unknown';
    const keyHint = !offer.key && !song.key && song.inputs?.needChords.length ? ' Detect key can find the key from the chords.' : '';
    const tempoHint = offer.bpm ? ' Use ½× or 2× if the drums are in half or double time.' : '';
    openSongDialog(`The stems say ${offerText(offer)}; the session is at ${now}.${tempoHint}${keyHint}`);
    $('songDialogNo').onclick = () => {
      songDeclined.set(bound.uid, offerId(offer));
      closeSongDialog();
    };
  } catch (e) {
    say(`Couldn't read the tempo and key after the sort: ${e.message}`, 'warn');
  }
}

function bindSongControls() {
  $('song').ontoggle = () => { if ($('song').open) refreshSong(); };
  $('songRefresh').onclick = () => refreshSong({ force: true });
  $('songDetect').onclick = detectKey;
  $('songApply').onclick = () => applySong();
  $('songApplyTempo').onclick = () => applySong({ key: false });
  $('songApplyKey').onclick = () => applySong({ tempo: false });
  const scale = (f) => {
    const v = Number($('songBpm').value);
    if (v > 0) $('songBpm').value = SongLogic.roundBpm(v * f);
    renderSongButtons();
  };
  $('songHalf').onclick = () => scale(0.5);
  $('songDouble').onclick = () => scale(2);
  $('songBpm').oninput = renderSongButtons;
  $('songKey').onchange = renderSongButtons;
}
function renderSongButtons() {
  const okBpm = Number($('songBpm').value) > 0;
  $('songApplyTempo').disabled = songBusy || !okBpm;
  $('songApplyKey').disabled = songBusy || !$('songKey').value;
  $('songApply').disabled = songBusy || (!okBpm && !$('songKey').value);
}

// ---- New Mix ---------------------------------------------------------------------------------

const NM_DEFAULTS = { groups: false, pattern: NewMix.DEFAULT_PATTERN, version: 'Mix', defaultTemplate: null, lastDir: null, dirByArtist: {}, presetByTemplate: {}, song: 'always', saveOpen: true, saveWhenDone: true };
// One object, filled in with defaults in place: a fresh copy per call lost writes like
// `nm().x = nm().x ? …` (the left side's copy was replaced by the right side's).
const nm = () => {
  const o = (settings.newMix ??= {});
  for (const [k, v] of Object.entries(NM_DEFAULTS)) if (!(k in o)) o[k] = structuredClone(v);
  return o;
};
let nmTemplates = [];
let nmDir = null; // chosen folder for this mix; null = LUNA's default
let nmDirTouched = false; // the user picked a folder by hand for this mix
let newMixRunning = false;
let nmStopped = null; // a stopped run, for Continue

const nmParts = () => ({ artist: $('nmArtist').value, song: $('nmSong').value, version: $('nmVersion').value });
const nmName = () => NewMix.formatName(nm().pattern, nmParts());

async function loadTemplates() {
  if (!luna) return;
  try {
    nmTemplates = NewMix.sortTemplates(await luna.workspace.templates({ factory: false }), { defaultUid: nm().defaultTemplate });
  } catch (e) {
    nmTemplates = [];
    $('nmStatus').textContent = `Couldn't list templates: ${e.message}`;
  }
  const sel = $('nmTemplate');
  const keep = sel.value;
  sel.innerHTML = '';
  const group = (label, rows) => {
    if (!rows.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const t of rows) {
      const o = document.createElement('option');
      o.value = t.uid;
      o.textContent = `${t.uid === nm().defaultTemplate ? '★ ' : ''}${t.name}`;
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group('Your mix templates', nmTemplates.filter((t) => t.tagged));
  group(nmTemplates.some((t) => t.tagged) ? 'Other templates' : 'Templates', nmTemplates.filter((t) => !t.tagged));
  const pick = nmTemplates.find((t) => t.uid === keep) ?? NewMix.pickTemplate(nmTemplates, nm().defaultTemplate);
  if (pick) sel.value = pick.uid;
  if (sel.value !== keep) templatePicked();
  renderNewMix();
}

const presetNames = () => settings.presets.map((p) => p.name);
const nmAttached = (uid = $('nmTemplate')?.value) => NewMix.attachedPreset(nm().presetByTemplate, uid, presetNames());

/** A template was picked: its attached preset becomes the active one (the header's too). */
function templatePicked() {
  const name = nmAttached();
  if (name && name !== settings.active) choosePreset(name, { remember: false });
}

/** Attach a preset to a template (null: detach), so picking the template picks the preset. */
function attachPreset(uid, name) {
  if (!uid) return;
  const by = { ...(nm().presetByTemplate ?? {}) };
  if (name) by[uid] = name;
  else delete by[uid];
  nm().presetByTemplate = by;
  saveSettings();
}

/**
 * New Mix's preset menu shows the active preset, the same as the header's, when the template
 * has one attached; with none attached, "Build from its folders" until one is picked.
 */
function renderNmPreset() {
  const sel = $('nmPreset');
  if (!sel || !settings) return;
  const uid = $('nmTemplate').value;
  const attached = nmAttached(uid);
  sel.innerHTML = `<option value="__build">Build one from the template's folders</option>` + settings.presets.map((p) => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('');
  sel.value = attached ? settings.active : '__build';
  $('nmPresetNote').textContent = !uid
    ? ''
    : !attached
      ? "This template has no preset yet. Pick one to attach it, or Create mix builds one from the template's folders and attaches that."
      : attached === settings.active
        ? 'Attached to this template: picking the template picks this preset.'
        : `Create mix uses ${settings.active} and attaches it to this template (now ${attached}).`;
}

function guessDir() {
  if (nmDirTouched) return;
  const artist = $('nmArtist').value.trim().toLowerCase();
  nmDir = (artist && nm().dirByArtist[artist]) || nm().lastDir || null;
}

function renderNewMix() {
  if (!$('nmPreview')) return;
  const t = nmTemplates.find((x) => x.uid === $('nmTemplate').value);
  const isDefault = !!t && nm().defaultTemplate === t.uid;
  $('nmStar').textContent = isDefault ? '★ Default' : '☆ Default';
  $('nmStar').classList.toggle('on', isDefault);
  $('nmStar').setAttribute('aria-pressed', String(isDefault));
  $('nmStar').title = isDefault ? 'This template is preselected every time. Click to stop.' : 'Preselect this template every time';
  $('nmTag').disabled = !t || t.tagged;
  $('nmTag').textContent = t?.tagged ? 'Tagged for Session Prep' : 'Use with Session Prep';
  const name = nmName();
  $('nmPreview').textContent = name || '(type a song name)';
  $('nmDir').textContent = nmDir ?? "LUNA's default session folder";
  $('nmDefaultDir').disabled = !nmDir;
  const n = toImport().length;
  const conv = importItems.filter(StemImport.converts).length;
  $('nmStems').textContent = importItems.length ? `${plural(n, 'stem')}${conv ? `, ${conv} to convert` : ''}${checkCounts(StemImport.markChecks(importItems))}` : 'none chosen';
  $('nmReview').disabled = !importItems.length;
  renderNmPreset();
  const why = nmStopped ? '' : !t ? 'Pick a template.' : !name ? 'Give the song a name.' : !n ? 'Choose stems.' : '';
  $('nmCreate').disabled = newMixRunning || !!why || !luna;
  // After a stop, the button carries on from the failed step; making a second session takes Start over.
  const failed = nmStopped?.steps.find((x) => x.id === nmStopped.failedStep);
  $('nmCreate').textContent = nmStopped ? `Continue from "${failed?.label ?? 'the failed step'}"` : 'Create mix';
  $('nmStartOver').hidden = !nmStopped;
  $('nmStartOver').disabled = newMixRunning;
  for (const id of ['nmTemplate', 'nmArtist', 'nmSong', 'nmVersion', 'nmPattern', 'nmChooseDir', 'nmDefaultDir']) $(id).disabled = newMixRunning || !!nmStopped?.state?.sessionUid;
  if (nmStopped?.state?.sessionUid) $('nmDefaultDir').disabled = true;
  $('nmCreate').title = why;
  if (!newMixRunning && !$('importStatus').textContent) $('nmStatus').textContent = why;
}

function renderSteps(steps) {
  const ol = $('nmSteps');
  ol.hidden = false;
  const mark = { pending: '·', running: '…', done: '✓', skipped: '–', failed: '✕' };
  ol.innerHTML = steps.map((s) => `<li class="${s.status}">${mark[s.status]} ${esc(s.label)}${s.detail ? `<span class="detail">${esc(s.detail)}</span>` : ''}</li>`).join('');
  if (newMixRunning) {
    const i = steps.findIndex((s) => s.status === 'running');
    if (i >= 0) {
      const hint = steps[i].id === 'create' || steps[i].id === 'bind' ? 'A big template can take a few minutes to load, and LUNA may look frozen meanwhile.' : '';
      working({ step: `Step ${i + 1} of ${steps.length}: ${steps[i].label}`, detail: '', hint });
    }
  }
}

/** Resolves once the window shows `target` (bindSession runs on LUNA's focus change). */
async function waitForBind(target) {
  const until = Date.now() + 20000;
  let nudged = false;
  while (Date.now() < until) {
    if (session?.uid === target.uid && tracker) return;
    if (!nudged && Date.now() > until - 17000 && session?.uid !== target.uid) {
      nudged = true;
      await bindSession(); // the focus change hasn't arrived: bind now
      continue;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (session?.uid !== target.uid) throw new Error("Session Prep didn't switch to the new session");
}

/** Tempo and key for New Mix: 'always' applies what the stems say, 'ask' leaves it in the Song bar. */
async function newMixSong(mode, onStatus) {
  await refreshSong({ force: true });
  if (!song.key && song.inputs?.needChords.length) {
    onStatus('Detecting chords for the key');
    await SongSession.detectChords(session, song.inputs.needChords, { keepChords: !!settings.keepChords });
    await refreshSong({ force: true });
  }
  const { tempo, key } = song;
  if (mode === 'ask') {
    await refreshSong({ force: true });
    const what = [tempo ? `${tempo.bpm} BPM${tempo.uncertain ? ' (uncertain)' : ''}` : null, key ? (key.alternative ? `${key.name} or ${key.alternative.name}` : key.name) : null].filter(Boolean).join(', ');
    // The pop-up opens once New Mix is done (createMix), over the finished session.
    if (what) songAskAfterNewMix = `The stems say ${what}. Check it (½× or 2× for half or double time, or another key) and apply.`;
    return { note: what ? `Estimated ${what}: check it in the pop-up and press Apply.` : "LUNA's analysis gave no tempo or key to suggest." };
  }
  const bpm = tempo && !tempo.uncertain ? tempo.bpm : null;
  const r = await SongSession.apply(session, { bpm, key: key ? key.key : null });
  await SongSession.remember(session, { tempo: r.tempo, key: r.key }).catch(() => {});
  await refreshSong({ force: true });
  const set = [r.tempo ? `${r.tempo} BPM` : null, r.key ? r.key : null].filter(Boolean).join(' and ');
  const left = [];
  if (tempo?.uncertain) left.push(`the tempo was uncertain (${tempo.bpm}?), so the template's was kept`);
  if (!tempo) left.push('no tempo analysis');
  if (!key) left.push('no chords to find the key from');
  if (key?.alternative) left.push(`${key.alternative.name} was close; switch in the Song bar if it sounds right`);
  return { tempo: r.tempo, key: r.key, note: `${set ? `Set ${set}.` : 'Tempo and key left as they were.'}${clipNote(r)}${left.length ? ` Note: ${left.join('; ')}.` : ''}${r.skipped.length ? ` ${r.skipped.join(' ')}` : ''}` };
}

/**
 * The preset New Mix sorts with: the one attached to the template (New Mix's preset menu);
 * else the one saved in the template's session; else one built now from the template's
 * folders, so stems land in its folders rather than new ones. The last two get attached to
 * the template. -> a note for the step list.
 */
async function newMixPreset(s, template) {
  const attached = nmAttached(template.uid);
  if (attached) {
    await choosePreset(attached, { remember: true });
    return `Preset "${attached}", attached to the template`;
  }
  const saved = await L().rememberedPreset(s).catch(() => null);
  if (saved && settings.presets.some((p) => p.name === saved)) {
    await choosePreset(saved, { remember: false });
    attachPreset(template.uid, saved);
    return `Preset "${saved}", saved in the template (now attached to it)`;
  }
  await s.buses.membersReady?.();
  const { preset, unmatched } = L().presetFromSession(s, template.name);
  if (!preset.rules.length) return `No folder names to build a preset from; using "${settings.active}"`;
  const p = addPreset(preset);
  await choosePreset(p.name, { remember: true });
  attachPreset(template.uid, p.name);
  return `Built preset "${p.name}" from the template's folders and attached it (${plural(p.rules.length, 'rule')}${unmatched.length ? `; no rule for ${unmatched.join(', ')}` : ''})`;
}

async function createMix() {
  if (newMixRunning || !luna) return;
  const resume = nmStopped;
  const t = resume?.template ?? nmTemplates.find((x) => x.uid === $('nmTemplate').value);
  const name = resume?.report.name ?? nmName();
  if (!t || !name || (!toImport().length && !resume)) return renderNewMix();
  const opts = nm();
  // What the preset menu shows is what the mix uses: an attached template takes the active preset.
  if (!resume && nmAttached(t.uid)) attachPreset(t.uid, settings.active);
  newMixRunning = true;
  $('nmReport').hidden = true;
  working({ title: resume ? `Continuing "${name}"` : `Creating "${name}"` });
  renderNewMix();
  const status = (text) => { $('nmStatus').textContent = text; working(text); };
  const items = resume?.items ?? importItems;
  let result;
  try {
  result = await NewMix.run(
    luna,
    { templateUid: t.uid, name, directoryPath: resume?.dir ?? nmDir ?? undefined, saveOpen: opts.saveOpen, saveWhenDone: opts.saveWhenDone, song: opts.song, resume },
    {
      onStep: renderSteps,
      bind: async (s) => {
        await waitForBind(s);
        await L().rememberTemplate(s, t).catch(() => {}); // for Group Manager's presets
        return newMixPreset(s, t);
      },
      importStems: async () => {
        // Saved in the new session, so stems imported later are cleaned the same way.
        await L().rememberMixInfo(session, { artist: $('nmArtist').value, song: $('nmSong').value }).catch(() => {});
        return importStems(items, { onStatus: status, clean: settings.cleanOnImport ? { artist: $('nmArtist').value, song: $('nmSong').value } : null });
      },
      waitDetected: (s, ids) => waitForDetection(ids, { onStatus: status }),
      sort: async (s, ids) => {
        const moved = await sortNow({ ids, reason: 'import', groups: !!opts.groups, song: false });
        // Gain staging rides on the sort step: it needs the categories the sort settled.
        if (gainSettings().enabled) {
          lastGain = await gainStage(lastImportTracks.filter((t) => ids.includes(t.trackId)), status);
          if (lastGain?.error) throw new Error(`Couldn't set clip gain: ${lastGain.error}`);
        }
        const unsorted = ids.map((id) => session.tracks.byId(id)).filter((tr) => tr && !tr.folderUid.value).map((tr) => tr.name.value);
        return { moved, unsorted };
      },
      song: (s, mode) => newMixSong(mode, status),
      onStatus: status,
    },
  );
  } catch (e) {
    // NewMix.run reports its own failures; this is a bug in the window. Keep the button usable.
    result = { ...(resume ?? { steps: [], state: {}, report: { name, imported: 0, failed: [], sorted: 0, unsorted: [], emptyFolders: [], song: null }, session: null }), ok: false, error: e?.message ?? String(e) };
  } finally {
    newMixRunning = false;
    status('');
    working(null);
  }
  // Stems sorted and nothing more running: Group Manager may make the template's groups now.
  if (result.session && result.steps?.find((x) => x.id === 'sort')?.status === 'done') await L().markMixDone(result.session).catch(() => {});
  // Remember where this artist's mixes go.
  if (result.session) {
    const artist = $('nmArtist').value.trim().toLowerCase();
    if (nmDir) {
      opts.lastDir = nmDir;
      if (artist) opts.dirByArtist[artist] = nmDir;
    }
    saveSettings();
  }
  nmStopped = result.ok ? null : { ...result, template: t, items, dir: resume?.dir ?? nmDir };
  // Once the stems step has run, the Import tab keeps only the ones that didn't make it in, so
  // they can be imported into the new session again (Continue has its own copy of the list).
  if (result.steps?.find((x) => x.id === 'import')?.status === 'done') {
    const retry = (result.report.failed ?? []).filter((f) => f.item).map((f) => f.item);
    importItems = retry;
    if (!retry.length) droppedFiles.clear();
    renderImport();
  }
  $('nmReport').hidden = false;
  $('nmReport').textContent = NewMix.summary(result) || 'Done.';
  $('nmReport').className = result.ok ? '' : 'err';
  say(result.ok ? `Created "${name}".` : `New Mix stopped: ${result.error}`, result.ok ? 'ok' : 'err');
  renderNewMix();
  // Warn once, right after the stems came in (not again on a Continue past the import).
  if (result.steps?.find((x) => x.id === 'import')?.status === 'done' && !resume?.steps?.find((x) => x.id === 'import' && x.status === 'done')) warnAfterImport({ ...result.report, gain: gainSettings().enabled ? lastGain : null });
  if (songAskAfterNewMix && session) {
    openSongDialog(songAskAfterNewMix);
    songAskAfterNewMix = null;
  }
}

/**
 * After an import, pop up what needs a look: stems with no audio, and stems whose sample rate
 * differs from the session's. "Select them in LUNA" selects those tracks (to check or delete
 * them; Session Prep never deletes a user's track).
 */
function warnAfterImport({ silent = [], rateOff = null, gain = null, unconverted = [], convert = [] } = {}) {
  const live = (list) => (list ?? []).filter((x) => session?.tracks.byId(x.trackId));
  const kept = live(unconverted);
  const offer = live(convert);
  const quiet = live(silent);
  const odd = live(rateOff?.tracks);
  const staged = live(gain?.plan).filter((p) => !p.skip);
  const unreached = live(gain?.plan).filter((p) => p.skip === 'no clips');
  if (!offer.length && !kept.length && !quiet.length && !odd.length && !staged.length && !unreached.length) return;
  const body = $('noticeBody');
  body.innerHTML = '';
  const section = (text, items) => {
    const p = document.createElement('p');
    p.textContent = text;
    const ul = document.createElement('ul');
    for (const x of items) {
      const li = document.createElement('li');
      li.textContent = x.rate ? `${x.name} (${khz(x.rate)})` : x.reason ? `${x.name}: ${x.reason}` : x.name;
      ul.appendChild(li);
    }
    body.append(p, ul);
  };
  const one = (list) => list.length === 1;
  if (offer.length) section(`${one(offer) ? 'This stem is a stereo file' : 'These stems are stereo files'} with ${offer.every((c) => c.verdict === 'fake') ? 'the same audio on both sides (fake stereo)' : 'audio on one side only or the same on both'}, so ${one(offer) ? 'it plays' : 'they play'} louder than a mono track would. Convert to mono puts a mono track in ${one(offer) ? 'its' : 'each one\'s'} place (same name, color and clip position) and deletes the stereo one:`, offer.map((c) => ({ ...c, name: `${c.name} (${c.verdict === 'fake' ? 'fake stereo' : `${c.verdict} side only`})` })));
  if (kept.length) section(`${one(kept) ? "This stem wasn't" : "These stems weren't"} converted, so ${one(kept) ? 'it is' : 'they are'} in the session as LUNA imported ${one(kept) ? 'it' : 'them'} (a fake stereo file stays stereo, and louder than its mono version). Import ${one(kept) ? 'it' : 'them'} again with LUNA's import off in Settings > Import, or convert by hand:`, kept);
  if (quiet.length) section(`${one(quiet) ? 'This file was' : 'These files were'} silent from start to end (below −80 dBFS), so ${one(quiet) ? 'it was' : 'they were'} probably bounced empty. ${one(quiet) ? "It's" : "They're"} in the session anyway:`, quiet);
  if (odd.length) section(`${one(odd) ? 'This stem has' : 'These stems have'} a different sample rate from the session's ${khz(rateOff.rate)}. Check how LUNA brought ${one(odd) ? 'it' : 'them'} in, or ask for files at ${khz(rateOff.rate)}:`, odd);
  if (staged.length || unreached.length) gainSection(body, gain.mode, staged, live(gain.plan).filter((p) => p.skip && p.skip !== 'silent'));
  $('noticeTitle').textContent = [offer.length ? `${plural(offer.length, 'stereo stem')} that could be mono` : '', kept.length ? `${plural(kept.length, 'stem')} not converted` : '', quiet.length ? `${plural(quiet.length, 'stem')} with no audio` : '', odd.length ? `${plural(odd.length, 'stem')} at another sample rate` : '', staged.length ? `Clip gain set on ${plural(staged.filter((p) => p.gain).length, 'stem')}` : '', unreached.length ? `no gain on ${plural(unreached.length, 'stem')}` : ''].filter(Boolean).join(', ');
  const list = [...offer, ...kept, ...quiet, ...odd];
  $('noticeSelect').hidden = !list.length;
  $('noticeTitle').classList.toggle('info', !list.length && !unreached.length); // only a gain list: news, not a warning
  const close = () => { $('notice').hidden = true; };
  $('noticeOk').onclick = close;
  $('noticeConvert').hidden = !offer.length;
  $('noticeConvert').onclick = () => { close(); convertArrivals(offer); };
  $('noticeSelect').onclick = async () => {
    close();
    try {
      await session.selectTimeline({ tracks: [...new Set(list.map((x) => x.trackId))].filter((id) => session.tracks.byId(id)) });
    } catch (e) {
      say(`Couldn't select them: ${e.message}`, 'warn');
    }
  };
  $('notice').hidden = false;
  $('noticeOk').focus();
}

/** The before/after list of a gain staging, into the after-import pop-up. */
function gainSection(body, mode, staged, skipped) {
  const unit = mode === 'peak' ? 'dBFS peak' : 'LUFS';
  const level = (p) => (mode === 'peak' ? p.peakDb : p.lufs);
  const f = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—');
  const p = document.createElement('p');
  p.textContent = `Clip gain from each stem's ${mode === 'peak' ? 'peak' : 'loudness'} to its category's target (${unit}; Settings > Gain staging). One undo step:`;
  if (!staged.length) {
    body.append(p);
    p.textContent = 'No clip gain was set:';
  }
  const table = document.createElement('table');
  table.className = 'gain';
  table.innerHTML = '<thead><tr><th>Stem</th><th>Before</th><th>Gain</th><th>After</th></tr></thead>';
  const tb = document.createElement('tbody');
  const why = { ceiling: ' (peak ceiling)', boost: ' (max boost)', cut: ' (max cut)' };
  for (const x of staged) {
    const tr = document.createElement('tr');
    const cells = [x.name, f(level(x)), `${x.gain > 0 ? '+' : ''}${x.gain.toFixed(1)} dB${why[x.limit] ?? ''}`, f(level(x) + x.gain)];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c;
      tr.appendChild(td);
    }
    tb.appendChild(tr);
  }
  table.appendChild(tb);
  if (staged.length) body.append(p, table);
  if (skipped.length) {
    const s = document.createElement('p');
    const reason = { reference: 'reference mix', unmeasured: "couldn't be read (MP3 or similar)", 'no target': 'no target', 'no clips': "its clip wasn't found in LUNA, so no gain was set" };
    s.textContent = `Left as they were: ${skipped.map((x) => `${x.name} (${reason[x.skip] ?? x.skip})`).join(', ')}.`;
    body.appendChild(s);
  }
}

function bindNewMixControls() {
  const o = nm();
  $('tab-newmix').onclick = () => { showTab('newmix'); loadTemplates(); };
  $('nmPattern').value = o.pattern;
  $('nmPattern').oninput = () => { nm().pattern = $('nmPattern').value || NewMix.DEFAULT_PATTERN; saveSettings(); renderNewMix(); };
  if (!$('nmVersion').value) $('nmVersion').value = o.version;
  for (const id of ['nmArtist', 'nmSong', 'nmVersion']) $(id).oninput = () => { guessDir(); renderNewMix(); };
  $('nmTemplate').onchange = () => { templatePicked(); renderNewMix(); };
  $('nmReload').onclick = loadTemplates;
  $('nmStar').onclick = () => {
    const uid = $('nmTemplate').value;
    nm().defaultTemplate = nm().defaultTemplate === uid ? null : uid;
    saveSettings();
    renderNewMix(); // light up (or not) at once
    loadTemplates();
  };
  $('nmTag').onclick = async () => {
    const uid = $('nmTemplate').value;
    try {
      await luna.workspace.addTag(uid, NewMix.TAG);
      await loadTemplates();
    } catch (e) {
      $('nmStatus').textContent = `Couldn't tag the template: ${e.message}`;
    }
  };
  $('nmChooseDir').onclick = async () => {
    try {
      const [dir] = (await luna.gui.chooseFolders({ title: 'Where should the new session go?', allowMultiple: false })) ?? [];
      if (dir) { nmDir = dir; nmDirTouched = true; renderNewMix(); }
    } catch (e) {
      $('nmStatus').textContent = `Couldn't open the folder dialog: ${e.message}`;
    }
  };
  $('nmDefaultDir').onclick = () => { nmDir = null; nmDirTouched = true; renderNewMix(); };
  $('nmChooseFolder').onclick = () => choosePaths('folder');
  $('nmChooseFiles').onclick = () => choosePaths('files');
  $('nmReview').onclick = () => showTab('import');
  $('nmPreset').onchange = () => {
    const v = $('nmPreset').value;
    attachPreset($('nmTemplate').value, v === '__build' ? null : v);
    if (v !== '__build') choosePreset(v, { remember: false });
    else renderNmPreset();
  };
  $('nmSongMode').value = o.song;
  $('nmSongMode').onchange = () => { nm().song = $('nmSongMode').value; saveSettings(); };
  for (const [id, key] of [['nmGroups', 'groups'], ['nmSaveOpen', 'saveOpen'], ['nmSaveWhenDone', 'saveWhenDone']]) {
    $(id).checked = !!o[key];
    $(id).onchange = () => { nm()[key] = $(id).checked; saveSettings(); };
  }
  $('nmCreate').onclick = createMix;
  $('nmStartOver').onclick = () => {
    nmStopped = null;
    $('nmSteps').hidden = true;
    $('nmReport').hidden = true;
    renderNewMix();
  };
  guessDir();
  renderNewMix();
}

// ---- Groups and names ------------------------------------------------------------------------

const groupAttributes = () => {
  const a = (settings.groupAttributes ?? []).filter((x) => L().GROUP_ATTRIBUTES.includes(x));
  return a.length ? a : ['mix', 'edit'];
};
function renderTrackOrder() {
  if (document.activeElement !== $('trackOrder')) $('trackOrder').value = trackOrderText();
  $('trackOrder').disabled = !settings.orderTracks;
  $('trackOrderReset').disabled = settings.trackOrder == null;
  if (document.activeElement !== $('sectionOrder')) $('sectionOrder').value = sectionOrderText();
  $('sectionOrder').disabled = !settings.orderTracks;
  $('placeAmong').disabled = !settings.orderTracks;
  $('sectionOrderReset').disabled = settings.sectionOrder == null;
  const bad = L().trackOrderProblems(trackOrderText());
  $('trackOrderNote').textContent = bad.length ? `Not used (no category named): ${bad.join(' · ')}` : '';
}
const trackOrderText = () => settings.trackOrder ?? L().TRACK_ORDER_TEXT;
const sectionOrderText = () => settings.sectionOrder ?? L().SECTION_ORDER_TEXT;
const trackOrder = () => L().parseTrackOrder(trackOrderText());
const cleanContext = () => ({ words: String(settings.cleanWords ?? '').split(',').map((w) => w.trim()).filter(Boolean) });

let cleanList = []; // [{ id, from, to, on }]
async function openCleanPanel() {
  if (!session) return;
  // Start from the artist and song New Mix saved in this session, as an import does.
  const info = await L().mixInfo(session).catch(() => ({ artist: '', song: '' }));
  if (!$('cleanSong').value) $('cleanSong').value = info.song;
  if (!$('cleanArtist').value) $('cleanArtist').value = info.artist;
  $('cleanPanel').hidden = false;
  renderCleanPanel();
}
function renderCleanPanel() {
  if ($('cleanPanel').hidden || !session) return;
  const ids = selected.size ? [...selected] : null;
  const ctx = { ...cleanContext(), song: $('cleanSong').value, artist: $('cleanArtist').value };
  const was = new Map(cleanList.map((c) => [c.id, c.on]));
  cleanList = L().nameChanges(session, ids, ctx).map((c) => ({ ...c, on: was.get(c.id) ?? true }));
  $('cleanScope').textContent = `${ids ? `${plural(ids.length, 'selected track')}` : 'every track'}: ${cleanList.length ? plural(cleanList.length, 'name') + ' to change' : 'nothing to change'}`;
  const body = $('cleanRows');
  body.innerHTML = '';
  for (const c of cleanList) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="checkbox"></td><td class="from"></td><td>→</td><td class="to"></td>`;
    const box = tr.querySelector('input');
    box.checked = c.on;
    box.onchange = () => { c.on = box.checked; $('cleanApply').disabled = !cleanList.some((x) => x.on); };
    tr.querySelector('.from').textContent = c.from;
    tr.querySelector('.to').textContent = c.to;
    body.appendChild(tr);
  }
  $('cleanApply').disabled = !cleanList.some((x) => x.on);
  $('cleanApply').textContent = `Rename ${plural(cleanList.filter((x) => x.on).length, 'track')}`;
}
async function applyCleanNames() {
  const todo = cleanList.filter((c) => c.on);
  if (!todo.length) return;
  $('cleanApply').disabled = true;
  try {
    const n = await L().renameTracks(session, todo);
    say(`Renamed ${plural(n, 'track')}. Each rename is its own undo step.`, 'ok');
    $('cleanPanel').hidden = true;
    cleanList = [];
  } catch (e) {
    say(`Rename failed: ${e.message}`, 'err');
  }
  render();
}

function bindGroupAndNameControls() {
  $('cleanNames').onclick = openCleanPanel;
  $('cleanCancel').onclick = () => { $('cleanPanel').hidden = true; cleanList = []; };
  $('cleanApply').onclick = applyCleanNames;
  $('cleanSong').oninput = renderCleanPanel;
  $('cleanArtist').oninput = renderCleanPanel;
  for (const box of document.querySelectorAll('.gattr')) {
    box.checked = groupAttributes().includes(box.value);
    box.onchange = () => {
      const on = [...document.querySelectorAll('.gattr')].filter((b) => b.checked).map((b) => b.value);
      if (!on.length) { box.checked = true; return; } // a group needs at least one
      settings.groupAttributes = on;
      saveSettings();
    };
  }
  $('cleanWords').value = settings.cleanWords ?? '';
  $('cleanWords').onchange = () => { settings.cleanWords = $('cleanWords').value; saveSettings(); renderCleanPanel(); };
}

let tourRunner = null;
/** The first-run tour (tutorial.js); `?` and Settings > Help start it again. */
function tour() {
  tourRunner ??= Tutorial.create({
    showTab,
    onDone: () => {
      if (!settings.tutorialSeen) {
        settings.tutorialSeen = true;
        saveSettings();
      }
    },
  });
  return tourRunner;
}

function bindControls() {
  $('help').onclick = () => tour().start();
  $('replayTour').onclick = () => tour().start();
  $('tab-sort').onclick = () => showTab('sort');
  $('tab-presets').onclick = () => showTab('presets');
  $('sort').onclick = () => sortNow();
  $('sortSelected').onclick = () => sortNow({ ids: [...selected] });
  $('selectNone').onclick = () => { selected.clear(); render(); };
  $('selectAll').onclick = () => { selected = new Set(displayOrder); selectionChanged(); };
  $('batchCat').innerHTML = categoryOptionsHtml('Set category…');
  $('batchCat').onchange = () => { if ($('batchCat').value) setCategory([...selected], $('batchCat').value); };
  $('batchDest').onchange = () => setDestination([...selected], $('batchDest').value);
  $('inspect').onclick = inspect;
  $('showLabels').onclick = showLabels;
  $('learn').onclick = learn;
  $('matchColors').onclick = matchColors;
  $('clearColors').onclick = () => { settings.colorMap = {}; saveSettings(); say('Learned colors cleared.'); render(); };
  const check = (id, key, after) => {
    $(id).checked = settings[key];
    $(id).onchange = () => { settings[key] = $(id).checked; saveSettings(); after?.(); };
  };
  check('auto', 'auto', () => { resetDetector(); $('autoStatus').textContent = ''; });
  check('includeFoldered', 'includeFoldered', render);
  check('references', 'references', render);
  $('referenceFolder').value = settings.referenceFolder ?? 'Reference';
  $('referenceFolder').onchange = () => { settings.referenceFolder = $('referenceFolder').value.trim() || 'Reference'; $('referenceFolder').value = settings.referenceFolder; saveSettings(); render(); };
  check('teach', 'teach');
  check('colorTracks', 'colorTracks');
  check('recolorOnCategory', 'recolorOnCategory');
  check('syncSelection', 'syncSelection');
  check('colorAlsoDetects', 'colorAlsoDetects', resetDetector);
  check('keepChords', 'keepChords');
  check('groupPerFolder', 'groupPerFolder');
  check('orderTracks', 'orderTracks', renderTrackOrder);
  check('placeAmong', 'placeAmong');
  $('trackOrder').onchange = () => {
    const text = $('trackOrder').value.trim();
    settings.trackOrder = !text || text === L().TRACK_ORDER_TEXT ? null : $('trackOrder').value;
    saveSettings();
    renderTrackOrder();
  };
  $('trackOrderReset').onclick = () => { settings.trackOrder = null; saveSettings(); renderTrackOrder(); };
  $('sectionOrder').onchange = () => {
    const text = $('sectionOrder').value.trim();
    settings.sectionOrder = text === L().SECTION_ORDER_TEXT ? null : text; // empty = no section ordering
    saveSettings();
    renderTrackOrder();
  };
  $('sectionOrderReset').onclick = () => { settings.sectionOrder = null; saveSettings(); renderTrackOrder(); };
  renderTrackOrder();
  // One switch for name cleanup on import, New Mix's included. New Mix's own switch (on by
  // default) used to be separate; once, its value becomes the shared one.
  if (!settings.cleanUnified) {
    if (settings.newMix?.clean !== false) settings.cleanOnImport = true;
    settings.cleanUnified = true;
    saveSettings();
  }
  check('cleanOnImport', 'cleanOnImport', () => { $('nmClean').checked = settings.cleanOnImport; renderImport(); });
  $('nmClean').checked = !!settings.cleanOnImport;
  $('nmClean').onchange = () => { settings.cleanOnImport = $('nmClean').checked; $('cleanOnImport').checked = settings.cleanOnImport; saveSettings(); renderImport(); };
  bindGroupAndNameControls();
  bindSongControls();
  bindNewMixControls();
  $('minConfidence').value = settings.minInstrumentConfidence ?? 50;
  $('minConfidence').onchange = () => {
    settings.minInstrumentConfidence = Math.min(100, Math.max(0, Number($('minConfidence').value) || 0));
    $('minConfidence').value = settings.minInstrumentConfidence;
    saveSettings();
    render();
  };
  for (const [id, key] of [['method', 'method'], ['fakeRule', 'fake'], ['hardRule', 'hard'], ['monoRule', 'mono'], ['pairRule', 'pairs'], ['placeAt', 'placeAt']]) {
    $(id).value = settings[key];
    $(id).onchange = () => {
      settings[key] = $(id).value;
      saveSettings();
      // New stereo rules apply to stems already listed.
      for (const it of importItems) if (it.kind === 'file' && it.channels && it.action !== 'skip') it.action = StemLogic.defaultAction(it.verdict, stemSettings());
      renderImport();
    };
  }
  check('detectConverted', 'detectConverted', renderImport);
  check('sortAfterImport', 'sortAfterImport', renderImport);
  $('maxSec').value = settings.maxSec;
  $('maxSec').onchange = () => { settings.maxSec = Math.max(5, Number($('maxSec').value) || 20); saveSettings(); resetDetector(); };
  $('tab-import').onclick = () => showTab('import');
  $('tab-settings').onclick = () => showTab('settings');
  $('collapseAll').onclick = () => setAllCollapsed(true);
  $('expandAll').onclick = () => setAllCollapsed(false);
  bindImport();
  $('quietSec').value = settings.quietSec;
  $('quietSec').onchange = () => { settings.quietSec = Math.max(1, Number($('quietSec').value) || 3); saveSettings(); resetDetector(); };
  bindGain();
  $('songAfterSort').value = settings.songAfterSort ?? 'ask';
  $('songAfterSort').onchange = () => { settings.songAfterSort = $('songAfterSort').value; saveSettings(); };
  $('folderMode').value = settings.folderMode;
  $('folderMode').onchange = () => { settings.folderMode = $('folderMode').value; saveSettings(); };
  bindPresetControls();
  renderPresetPicker();
  render();
}

async function connect() {
  bindControls();
  for (;;) {
    try {
      // A big session can take LUNA longer than the SDK's default 10 s to read (New Mix, 2026-12-03).
      luna = await Luna.connect({ requestTimeoutMs: 30000 });
      break;
    } catch (e) {
      $('status').textContent = e instanceof Luna.NotRunning ? 'waiting for LUNA…' : e.message;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  Luna.bindShortcuts(luna);
  await loadPreferences();
  bindControls(); // show what preferences held
  if (!settings.tutorialSeen) tour().start(); // first open (preferences say whether it's been shown)
  await luna.sessions.ready();
  luna.sessions.focused.onChange(bindSession);
  luna.status.onChange(() => {
    if (luna.status.value === 'disconnected') $('status').textContent = 'reconnecting…';
  });
  await bindSession();
}

connect();
