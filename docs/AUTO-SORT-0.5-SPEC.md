# Auto Sort 0.5: Build Spec

What to build next in Auto Sort now that the LUNA Builder SDK exposes LUNA's own instrument,
key and tempo analysis, and session templates. Read `CLAUDE.md` first; its conventions still
apply (American English, logic with no DOM, a MockEngine test for every behavior, one undo
step per user action, never delete a user's track).

Target: `@uaudio/luna-builder-sdk` **3.1.2 Update 2 (2026-12-01)** or later, LUNA 3.1.2.
Version after this work: **0.5.0**.

Three features, in this order:

- **A. LUNA's instrument detection, read directly.** Replace color inference as the main
  classifier and detection signal.
- **B. Song tempo and key.** Combine LUNA's per-stem tempo and key analysis into one answer
  for the song, and offer to set the session's tempo and key.
- **C. New mix from template.** One flow: pick a template, name the session, pick stems, and
  Auto Sort creates the session, imports, waits for detection, sorts, and sets tempo and key.

Plus a few smaller upgrades (section 5) the new SDK makes possible.

---

## 0. Step zero: update the SDK

The vendored `vendor/luna.global.js` is from 2026-11-23, before both SDK updates.

1. Pull the SDK at `../sdk/luna-builder-sdk`, `npm ci` there, then `npm install` here.
2. Copy the new `dist/luna.global.js` (and `.map`) into `vendor/`.
3. Check the breaking changes in the SDK's `CHANGELOG.md` against this code. The ones that
   may touch Auto Sort:
   - `luna.sessions.focusedUid` is `null` (not 32 zeros) with no session open.
   - `luna.session()` rejects with `Luna.RequestTimeout` after 15 s; pass `{ timeoutMs }` for
     big sessions. Same for `createFromTemplate`.
   - `track.duplicate()` now resolves to a `Luna.Track`.
   - `luna.gui.setPage()` takes a `Luna.SettablePage`.
   - New scaffolds default `unload_on_close: true`. Set it explicitly to `false` in
     `manifest.json` (auto-sort relies on the page staying alive).
4. Run `npm test`. Expect the existing 80 to pass before starting on anything new.

---

## 1. What the new SDK gives us

| SDK | What it is | Use in Auto Sort |
|---|---|---|
| `track.instrumentDetermined` | The instrument LUNA detected on a track, as text (e.g. `"Electric Guitar"`), or `null` (SDK fact 233) | Primary classifier and the "detection finished" signal |
| `source.analysis.instrument.read()` | Per audio file: `{ instrument, confidence, classes, classIdIndex }` (fact 207) | Confidence score, and the full list of classes LUNA can answer |
| `source.analysis.key.read()` | `{ candidates: [{ key, confidence }] }`, best first | Song key |
| `source.analysis.tempo.read()` | `{ candidates: [{ bpm, ... }], tempoIsConstant }`, best first | Song tempo |
| `source.analysis.watch()` + `count` / `md5` props | Follows an analysis as LUNA writes it (facts 205, 206) | Know when analysis is ready |
| `session.loadSources()`, `session.sourceUsage()` | The session's audio files, and which tracks and clips use each | Map tracks to their files |
| `AudioSource.origin`, `format`, `isRender` | Tells imports, recordings and bounces apart | Only analyze imported stems |
| `session.musical.setTempoInEffectAt(bpm, tick)`, `setKeySignature(sharpsAndFlats, isMinor, tick)` | Write tempo and key | Apply song tempo and key |
| `luna.workspace.templates({ tag, factory })`, `luna.workspace.addTag()` | List session templates, tag a package | Template picker |
| `luna.sessions.createFromTemplate({ templatePackageUid, name, directoryPath, timeoutMs })` | New session copied from a template | New mix flow |
| `session.groups.add({ attributes, name, members })` | Mix, edit, plugin and send groups | Group per folder (idea 9) |
| `luna.preferences.context(name)` | JSON values kept on this computer across sessions | Replace `localStorage` |
| `track.rename()` | Rename and mark the name as the user's | Name cleanup (idea 3) |
| `luna.gui.suppressProgress()` | Hold back LUNA's progress dialog while the page shows its own | New mix flow progress |

There are **two** instrument strings: the track-level `instrumentDetermined` (display text such
as `"Electric Guitar"`) and the file-level `analysis.instrument.instrument` (a class such as
`vocals`). They may use different vocabularies. Treat them as two inputs and map both.

---

## 2. Feature A: LUNA's instrument detection

### 2.1 New classification order

`AddOnLogic.classify` becomes, first match wins:

1. Category saved in the session (user's pick, or recorded by an earlier sort). **Unchanged.**
2. **`track.instrumentDetermined`**, through `INSTRUMENT_MAP`.
3. **The track's file's `analysis.instrument`**, through `INSTRUMENT_MAP`, if its `confidence`
   is at or above `minInstrumentConfidence` (setting, default 0.5; confirm the scale in
   LUNA first, see 7.1).
4. Learned color map. **Unchanged**, now a fallback.
5. Name keywords (`NAME_RULES`). **Unchanged.**

Each row records which source decided its category: `saved`, `luna`, `analysis`, `color`,
`name`. Show it in the Tracks tab (small tag after the category). Replace today's "italic means
name only" with this tag.

**Name keywords still pick the subtype.** LUNA will say "vocals" for a lead, a double and a
BGV alike. Category comes from LUNA; preset rules with keywords (`bgv`, `dbl`, `adlib`) still
choose `Vocals/BGVs` vs `Vocals/Lead`, exactly as today. No rule logic changes.

**When LUNA and the name disagree** (LUNA says Bass, name says "Gtr DI"), use LUNA's answer
but flag the row with a small "name suggests Guitars" hint. One click switches to the
name's category and saves it.

### 2.2 `INSTRUMENT_MAP`

A table in `logic.js` mapping LUNA's strings to `{ category, subtype? }`. Lowercase keys, match
case-insensitively.

- `subtype` feeds the existing `SUBTYPES` matching (Acoustic, Electric, Kick, Snare, ...), so a
  template with `Guitars/Acoustic` and `Guitars/Electric` folders can sort by LUNA's label with
  no keyword rule.
- Seed it with obvious guesses (`"electric guitar"` → guitars/Electric, `"acoustic guitar"` →
  guitars/Acoustic, `"vocals"` → vocals, `"bass"` → bass, `"drums"` → drums, `"piano"` →
  keys, ...), then **replace the guesses with LUNA's real vocabulary** (7.1, check 1).
- Unknown strings: no category from LUNA; fall through to color and name. List them in
  Settings > Troubleshooting as "LUNA labels Auto Sort doesn't know yet", with a dropdown to
  map each one. User mappings save to preferences and override the built-in table.

### 2.3 Detection signal

Rewrite `createDetector`. A new track counts as detected when either:

- its `instrumentDetermined` becomes non-null, or
- every file its clips use has an `instrument` analysis with a non-null `md5`.

Keep the color-change rule only as a fallback behind a setting ("Also treat a color change
as detection", default on until 7.1 proves the new signals arrive). Keep `quietSec` and
`maxSec` as they are. The header text stays "Waiting for LUNA: 3 of 8 new tracks detected".

Subscriptions: `instrumentDetermined` is a track prop, so the existing track subscriptions
cover it. For analysis, call `source.analysis.watch()` for each new track's files, `await
w.ready`, follow `instrument.md5`, and `release()` when the track is detected or removed.
Keep a cache of analysis results keyed by `md5`.

### 2.4 Import route

Today the default route is "Through LUNA's import", because detection was assumed to run only
on LUNA's own File > Import, and converted files need the original-then-swap dance.

**If 7.1 check 3 shows analysis runs on `importPath`/`uploadFile` sources too**:
- make "Directly" the default,
- keep "Through LUNA's import" as an option,
- drop "let LUNA detect the original first" from the default path (converted files are just
  uploaded and analyzed themselves).

If not, leave the routes as they are. Either way this decision is one setting default and a
README paragraph, not a rewrite.

### 2.5 Color learning

Stays, but matters less. "Learn colors" can now learn from tracks LUNA labeled
(`instrumentDetermined` known) instead of guessing from names, which removes most conflicts.
Update `learnColors` to prefer LUNA-labeled tracks.

---

## 3. Feature B: song tempo and key

### 3.1 Gather

From the session's imported files (`session.loadSources()`, skip `isRender`, skip files no
track uses per `sourceUsage()`), read `tempo` and `key` analysis. Tie each file to the
category of the track using it (from Feature A).

### 3.2 Combine (pure functions in a new `song.js`, fully unit-tested)

**Tempo**
- Use each file's best candidate only. Skip files with `tempoIsConstant === false` (but count
  them so the UI can say "2 stems have a changing tempo").
- Weights: drums and perc 3, bass 2, everything else 1, fx 0.
- Fold octave errors: bring every bpm into `[tempoMin, tempoMin × 2)` by doubling or halving
  (`tempoMin` setting, default 70). Keep the unfolded values for display.
- Cluster within ±0.5 BPM; score = sum of weights. Winner = top cluster's weighted mean,
  rounded to 2 decimals (and to an integer when within 0.05 of one).
- Offer the half-time and double-time alternatives as one-click choices.
- Agreement = winner's weight ÷ total weight. Below 0.5, show it as "uncertain".

**Key**
- Use up to the top 3 candidates per file, weighted by candidate confidence.
- Category weights: keys, guitars, bass, synths, strings 2; vocals 1; drums, perc, fx 0.
- Sum per key name after normalizing spelling (`Db major` = `C# major`; pick the spelling with
  fewer accidentals for display: Db major, C# minor, F# major/Gb major as a tie goes to F#).
- If the top two are relative major/minor (C major / A minor) and within 20% of each other,
  show both and let the user pick.

**Key name → key signature** (`song.keySignatureFor(name)` → `{ sharpsAndFlats, isMinor }`):
sharps positive, flats negative, as `setKeySignature` expects. Test all 24 keys plus
enharmonic spellings. The detector's exact label format is unknown; parse leniently
(`"C# minor"`, `"C#m"`, `"c#:min"`) and test whatever 7.1 check 4 shows.

### 3.3 UI

A **Song** box at the top of the Tracks tab (collapsible):

```
Song    92 BPM  (drums, perc, bass agree)    [Apply]   ½× 46   2× 184
        C# minor  (5 of 6 stems)              [Apply]   or E major
        Session now: 120 BPM, C major          ▸ per-stem details
```

"Per-stem details" expands a table: stem, category, tempo guess, key guess, confidence.

Setting **Apply song tempo and key after a sort**: Ask (default) / Always / Never.

### 3.4 Apply

- **Tempo**: only when the tempo map has one event (nothing hand-built). Otherwise show "This
  session already has tempo changes" and don't offer Apply.
- **Key**: `setKeySignature(n, isMinor, 0)`.
- Both in one transaction, "Set song tempo and key". Confirm in 7.1 that these work inside a
  transaction; if not, run them in sequence and say so in the undo note.
- **Clips must not move in time.** Changing the tempo after audio is placed can move clips
  that start after tick 0 and can stretch clips whose length follows ticks. Before applying:
  - record each audio clip's start and length in seconds,
  - apply the tempo,
  - move any clip whose start in seconds changed back to `timeline.tickAtSeconds(original)`.
  - The importer should insert clips with `lengthFollows: 'time'` from now on. For LUNA-import
    route clips, read the clip's setting and check.
  - Verify in LUNA (7.1 check 6) with stems placed at bar 1 and at the playhead.
- Save the result in session storage (context `com.ahlstromaudio.auto_sort`, record `song`,
  fields `tempo`, `key`, `appliedAt`) so the box shows "Applied" on reopen.

---

## 4. Feature C: new mix from template

### 4.1 Flow

A new first tab, **New Mix**:

1. **Template**: list from `luna.workspace.templates({ factory: false })`. If any carry the
   tag `auto-sort`, show those first under "Your mix templates". Star one as the default
   (saved in preferences). A "Use with Auto Sort" action on a row calls
   `workspace.addTag(uid, 'auto-sort')`.
2. **Name**: Artist, Song, Version (default `Mix`). Name pattern setting, default
   `{artist} - {song} ({version})`. Live preview of the session name.
3. **Where**: a folder (LUNA's folder dialog), remembered per artist in preferences, else the
   last one used, else LUNA's default.
4. **Stems**: choose a folder or files, or drop them. Reuse `StemImport.expand` and show the
   same analysis table as the Import tab, so stereo choices are made before anything is
   created.
5. **Options**: preset (default: "Template's preset"), apply tempo and key (Ask / Always /
   Never), make a group per folder (off), save when done (on).
6. **Create**.

### 4.2 Run (a step list with status per step, own progress UI, `luna.gui.suppressProgress()`)

1. **Open session**: if one is open with unsaved changes, ask Save / Don't save / Cancel.
   Never close a session without that answer.
2. `luna.sessions.createFromTemplate({ templatePackageUid, name, directoryPath, timeoutMs: 120000 })`.
3. Wait until `luna.sessions.focused` is the new session; let the existing `bindSession`
   rebind. Read the template's remembered preset from session storage.
4. Import stems with the current importer and route.
5. Wait for detection (Feature A detector), only for the imported tracks.
6. Sort with the preset.
7. Song tempo and key (Feature B), per the option.
8. Group per folder, if on (5.2).
9. `session.save()`, if on.
10. **Report**: tracks sorted, tracks left in Unsorted, **template folders that got no
    tracks** (idea 5, the missing-stem check), stems skipped, tempo and key set.

If a step fails, stop, show which step and why, and leave everything done so far in place.
No deletes, no rollback of the new session.

### 4.3 Session switching

Auto Sort must survive the session it was opened in being replaced. Confirm `bindSession`
drops every subscription on the old session (tracks, detector, analysis watches) and
rebinds, and that the window stays open (7.1 check 8). If LUNA closes the window when the
session changes, set `show_with_session: true` and store a "pending run" in preferences so
the flow resumes on reopen.

---

## 5. Smaller upgrades

### 5.1 Move settings and presets out of `localStorage`

Web storage is kept per install of an Add On, and an update can start with none (SDK release
notes, 3.1.2 Beta 4). Move `autosort.v2` (settings, presets, learned colors, instrument map
overrides) to `luna.preferences.context('com.ahlstromaudio.auto_sort')`. On first run, if
preferences are empty and `localStorage` has `autosort.v2`, migrate and keep a backup key.
Keep Export / Import as-is.

### 5.2 Group per folder (idea 9)

Option in Settings and New Mix: after a sort, for each destination folder that got tracks,
create or update a group named after the folder: `session.groups.add({ attributes: ['mix',
'edit'], name, members, makeNameUnique: false })`, or `group.addMembers()` if one with that
name exists. Attributes are a setting (default mix + edit). Each group is its own undo step
(groups can't join the sort transaction until verified).

### 5.3 Name cleanup (idea 3)

Optional, off by default: strip bounce prefixes, song and artist names (taken from the New Mix
form), track numbers, and fix casing, before classification. Use `track.rename()` so LUNA
marks the name as the user's. Show before/after in a confirm list.

### 5.4 Manifest

- `"version": "0.5.0"`.
- `"targets": ["window"]` alongside or instead of `"target"`.
- `"unload_on_close": false`.
- Description: mention LUNA's instrument detection, tempo and key, and templates.

### 5.5 Later, not in 0.5

- LUNA also stores a `loudness` analysis per file (fact 205); the SDK doesn't type it yet.
  Read it with `readRaw()` and look at it for idea 1 (gain staging on import).
- MIDI files: `session.importPath()` now imports `.mid`; the importer could accept them.

---

## 6. Code layout

```
logic.js      + INSTRUMENT_MAP, classify() order, source tags, detector rewrite, learnColors tweak
song.js       NEW: tempo/key combine, key-name parsing, keySignatureFor, clip-time preservation plan
analysis.js   NEW: per-track file lookup (sourceUsage), analysis watch/cache by md5, read helpers
newmix.js     NEW: the New Mix run as a step machine, no DOM
importer.js   lengthFollows: 'time', route default per 2.4
main.js       New Mix tab, Song box, source tags, troubleshooting additions
prefs.js      NEW: preferences context, migration from localStorage
tests/
  analysis.test.js   NEW
  song.test.js       NEW (all 24 keys, enharmonics, octave folding, weights, relative keys)
  newmix.test.js     NEW
  fixtures/analysis.js  NEW: sources with instrument/key/tempo analysis via MockEngine
  fixtures/templates.js NEW: packages with template: true and tags
```

Mock support (SDK 3.1.2 Update 1 says MockEngine models these): `engine.addSource(pkg, uid,
{ analysis: true, ... })`, `engine.addAnalysis(pkg, sourceUid, kind, payload, { md5 })`,
`engine.addPackage(uid, { template: true, tags, ... })`. Track `instrument_determined` starts
`null` in the mock; set it the way the SDK's own tests do (check `tests/` in the SDK repo).

---

## 7. Verify in LUNA

### 7.1 Before building on assumptions

Add these to Settings > Troubleshooting as buttons, ship that first (milestone 1), and run
them on a real session with a dozen clearly named stems:

1. **"Show LUNA's instrument labels"**: for every track, `instrumentDetermined`, its file's
   `analysis.instrument` (`instrument`, `confidence`), and the full `classes` list. Paste the
   output into `INSTRUMENT_MAP` and `CLAUDE.md`.
2. How long after import `instrumentDetermined` gets set, and whether it's set before, with,
   or after the track color change.
3. **Does analysis run on `importPath`/`uploadFile` sources**, or only on File > Import? Check
   both routes for `instrumentDetermined` and `analysis.instrument`.
4. Exact `key` and `tempo` result format and the confidence scale (0–1 or other).
5. Whether `setTempoInEffectAt` and `setKeySignature` work inside a `session.transaction`.
6. Changing tempo after import: do clips at bar 1 and at the playhead stay put in seconds?
   Does `lengthFollows: 'time'` hold?
7. `createFromTemplate` with a session already open: does LUNA close the old one, ask, or
   refuse? Does `directoryPath` land where expected? How long does a full mix template take
   to load?
8. Does the Auto Sort window stay open and working across the session switch?
9. Does `workspace.templates({ factory: false })` list your mix template, and does the tag
   stick after `addTag`?
10. Groups: does a group made by `session.groups.add` show in LUNA's groups list with the
    right members and attributes?

Write every answer into `CLAUDE.md` under "SDK facts learned the hard way", and remove the
matching items from "Verify in LUNA first" once they're settled.

### 7.2 Still open from 0.4

Items 2, 5, 6 and 7 of the current "Verify in LUNA first" list still apply.

---

## 8. Milestones

1. SDK update and re-vendor; manifest changes; `prefs.js` migration; Troubleshooting
   "Show LUNA's instrument labels". **Install and run 7.1 checks 1 to 4 before continuing.**
2. Feature A: `INSTRUMENT_MAP` from real labels, classify order, source tags, disagreement
   hint, detector rewrite, import route default.
3. Feature B: `song.js` with tests, Song box, Apply with clip-time preservation.
4. Feature C: New Mix tab and run, report with missing-stem check.
5. Group per folder; name cleanup.
6. README and `CLAUDE.md` updates (History: 0.5 entry), `ua-builder pack`.

Use the UA plugin's skills as `CLAUDE.md` says: `test-add-on` before changing tests,
`verify-add-on` before calling a milestone done, `debug-connection` when the browser and LUNA
disagree, `add-feature` if any of the calls above turn out to be missing from the typed SDK.
