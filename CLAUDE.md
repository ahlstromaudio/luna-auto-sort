# Session Prep (formerly Auto Sort): LUNA Add On

**Renamed 2026-12-07** (Connor) from Auto Sort to Session Prep, for the UA Discord showcase: every name a user sees (manifest `package_name` and `title`, window, buttons, messages, undo step names such as "Session Prep: gain staging", README). **Kept on purpose:** the id `com.ahlstromaudio.auto_sort` (settings, presets, the preferences context and every session's storage contexts are keyed by it; changing it would lose them), the template tag `auto-sort`, the `autosort.v2` storage keys, the local folder name `luna-auto-sort`, and the feature name "auto-sort" (sorting new tracks as they arrive). This file still says "Auto Sort" for the add-on in its history and notes. **Also renamed the same day:** the GitHub repo, now `ahlstromaudio/session-prep` (GitHub forwards the old `luna-auto-sort` links; LUNA's in-app showcase lists a GitHub package as `<owner>.<repo>`, fact 128), and the download, now `session-prep.lunaaddon`. The file name never decided the installed folder: LUNA names it from `package_name` (MANIFEST.md); the 0.7.0 update replaced the old "Auto Sort" folder (only "Session Prep" was left in the Add Ons folder).


Auto Sort imports stems into a LUNA session and sorts tracks into folders: Connor's mix
template folders, or folders it creates. It is built with Universal Audio's LUNA Builder SDK
(UAUniverse, `@uaudio/luna-builder-sdk` 3.1.2 Update 2). It's for Connor's own mixing and mastering
work in LUNA, and the goal is something close to Forte's fMusic import flow.

Current version: **0.7.1** (2026-12-09, pushed, no release made yet): New Mix records its template for Group Manager. 0.7.0 (released 2026-12-07) was the first as Session Prep. 0.6.0 to 0.6.2 the same day. Before that 0.5.0 (2026-12-03). Plan: `docs/AUTO-SORT-0.5-SPEC.md`.
**All six milestones are built**; 1 to 5 are verified in real LUNA:
- Milestone 1: SDK re-vendored, manifest, `prefs.js`, "Show LUNA's instrument labels". Its LUNA checks ran, and the results are under "LUNA's analysis, as measured".
- Milestone 2: LUNA's detection in classification and auto-sort, with clear names winning over LUNA.
- Milestone 3: the Song box (tempo and key from LUNA's analysis, Detect key, Apply). Built 2026-12-02. **Verified in real LUNA** (Connor, 2026-12-02): stems bounced at 90 BPM in G minor, imported into a default LUNA session at 120 BPM / C major. All sorted correctly, the tempo came out 90, Detect key found G minor, and Apply set both. The finer checks in "Verify in LUNA first" 9 to 11 are still open.
- Milestone 4: the New Mix tab (session from a mix template, stems imported and sorted, tempo and key, saved, report with the missing-stem check). Built 2026-12-03. **First LUNA run** (Connor, 2026-12-03): create failed with `load_session did not answer within 10000 ms`; clicking Create again finished and made a second session. Tempo and key were right. Stems went to new folders because the template had no saved preset. Fixed the same day (below). **Second LUNA run** (2026-12-03): create, the timeline switch and the built preset all worked; tempo and key right. Only the plainly named vocals ("test 6 vocal 1") stayed unsorted: the template has LEAD/DBL/BGV/ADLIB VOX BUS and no Vocals folder, so every vocal rule needed a keyword. Fixed with the catch-all below; **confirmed working in LUNA** (Connor, 2026-12-03).
- Milestone 5: a LUNA group per folder, and name cleanup (Tracks tab review list, on import, on New Mix). Built 2026-12-03. **Verified in real LUNA** (Connor, 2026-12-03): the batch rename and the groups worked well. Items 17 to 19 below have finer points still open.
- Apply's stretch fix (2026-12-03, below under "Song tempo and key"): **verified in real LUNA** (Connor, 2026-12-03). The 90 BPM stems kept their speed after Apply. The drums clip then read `length_follows: "time"`.

Milestone 2 is **verified in real LUNA** (Connor, 2026-12-02).
- A batch import and sort made no mistakes.
- "Directly" was much faster than LUNA's import and still classified everything correctly through LUNA's detection.
- Milestone 6: History 0.5 entry, manifest description, README pass, `luna-auto-sort.lunaaddon` packed. Done 2026-12-03.

**Since 0.5.0** (2026-12-03 to 12-04, on GitHub `main`, not yet a release): no-audio warning, track order and song sections inside folders, learning keywords from corrections, re-sorted tracks leave their old folder's group, import checks (duplicates, sample rates, "Don't import"), reference mixes. **Connor tested all of it in LUNA (2026-12-04): "works perfectly"**, so items 20 to 22 below are settled in general; their finer points stay open.

**Connor's LUNA test (2026-12-05):** late arrivals landed right; gain staging worked on New Mix but not on stems imported later; the Ask step was unclear and the Song bar didn't open; Clean up names didn't clean stems imported later. Fixed 2026-12-05 (below, not yet re-tried in LUNA): gain staging and name cleanup are each **one switch** shared by New Mix and the Import tab (New Mix used to have its own, which is why later imports skipped them); New Mix saves the artist and song in the session (`rememberMixInfo`), which later imports and the Tracks tab's Clean up names use; Ask is now a **pop-up** holding the Song bar's controls.

**Third retest and live check (2026-12-07): fixed and verified in LUNA.** Gain staging on Import-tab stems still set nothing after the re-read fix. Read live: Live Kick's clip `gain` field was −6 but its **clip gain control** (`controls/gain`, what LUNA plays and shows in the clip header) was 0; on New Mix's clips the two matched. Writing `gain` alone (no transaction) changed only the field. Writing the control's `value` with `luna.raw.set('<clip>/controls/gain/value', dB)` set both, also inside a transaction, and the add-on's own `applyGain` then set Live Snare to +0.8 live. **A touch-bracketed `real_value` write (the SDK's `gainControl.real.set`) inside a transaction crashed LUNA** (2026-12-07, during this check; Live Kick unchanged afterwards); outside one, LUNA answers `uasrv.invalid_object`. Never write a clip control's `real_value`.

**Second retest (Connor, 2026-12-05):** the tempo/key pop-up works. Gain staging on Import-tab stems still set nothing (the pop-up listed the gains; the clips stayed at 0 dB), while New Mix's stems got theirs. Cause: the SDK's `Collection.load()` reads once and answers from that copy afterwards, so in a session open for a while `applyGain` found no playlist or no clips for the new tracks and skipped them without a word. Fixed (`StemImport.clipsOn`, below), not yet re-tried in LUNA.

**Built 2026-12-04 (after the UI restyle):** late arrivals among a folder's stems, tempo and key after a sort (Ask/Always/Never), gain staging on import (Auto Sort's own BS.1770 measurement, not LUNA's `loudness` analysis, so no LUNA check was needed first). See "How it works" and Verify items 23 to 25.

**Next (planned with Connor, 2026-12-04)**, in order (2 to 4 now built):
1. ~~Release 0.6.0~~ Done 2026-12-07.
2. **Gain staging on import** (ideas 1 and 11). Step one is a LUNA check: a Troubleshooting button that prints each file's `loudness` analysis (fact 205, untyped, `readRaw()`), run on real stems to see its fields and scale. Then: a target per category (peak or loudness), clip gain set on import and New Mix, one undo step, a before/after list, off by default.
3. **Late arrivals placed among a folder's tracks**: a stem sorted into a folder that already has tracks goes next to its match (a late "Snare 2" after the snares), using the same order rules, without moving the tracks already there.
4. **Apply tempo and key after a sort** (Ask / Always / Never), from the 0.5 spec; New Mix already does it.
5. ~~MIDI import, a "Silent" folder~~ Set aside (Connor, 2026-12-07): not needed now.
`screenshot.png` shows 0.6's LUNA look (remade 2026-12-07 from `tests/fixtures/screenshot.js`; the command is in its first lines).

## First-time setup (Claude Code, do this before anything else)

1. **Install UA's plugin.** `.claude/settings.json` registers UA's marketplace and enables
   the `ua-luna-builder` plugin, so Claude Code offers to install it when this folder is
   trusted. If it doesn't, run:
   ```sh
   claude plugin marketplace add uaudio-labs/luna-builder-sdk
   claude plugin install ua-luna-builder@luna-builder-sdk
   ```
   Then restart Claude Code. The plugin's skills are `create-add-on`, `add-feature`,
   `test-add-on`, `verify-add-on`, `debug-connection` and `edit-clips`, plus a bundled copy of
   the SDK and its docs. **Use them:** `test-add-on` before changing tests, `verify-add-on`
   before calling anything done, `debug-connection` when something works in the browser but
   not in LUNA, `add-feature` when the SDK lacks a typed call, `edit-clips` for any clip work.
2. **Get the SDK source for tests.** `package.json` expects it at `../sdk/luna-builder-sdk`:
   ```sh
   mkdir -p ../sdk && git clone https://github.com/uaudio-labs/luna-builder-sdk.git ../sdk/luna-builder-sdk
   (cd ../sdk/luna-builder-sdk && npm ci)   # its prepare script builds dist/ and the CLI
   npm install
   npm test                                  # expect 261 passing
   ```
   If the SDK lives elsewhere, change the `file:` path in `package.json`. The add-on itself
   runs from `vendor/luna.global.js`, not npm.
3. **Install into LUNA** with `npx ua-builder install` (it links this folder into LUNA's
   Add Ons folder, so edits show after reopening the window), or double-click a `.lunaaddon`
   made with `npm run pack`.

The SDK docs to read are in the SDK repo: `docs/QUICKSTART.md`, `docs/RECIPES.md`,
`docs/MANIFEST.md`, and `docs/EVIDENCE.md` (what's verified against real LUNA; cite it).

## Commands

```sh
npm test                         # vitest against Luna.MockEngine; no LUNA needed
npx ua-builder serve             # http://localhost:8790/  (?engine=mock to run without LUNA)
npx ua-builder probe "http://localhost:8790/" --mock tests/fixtures/template.js \
  --wait "<js expr>" --expr "<js expr>" --screenshot out.png   # headless check of the page
npm run pack                     # -> session-prep.lunaaddon, only the shipping files (scripts/pack.mjs; plain `ua-builder pack` would also ship CLAUDE.md, docs/, scripts/)
npx ua-builder install           # into LUNA
```

`tests/fixtures/template.js` is a mock session shaped like a mix template, with nested,
colored folders (Music/Drums, Music/Bass, Vocals/Lead|BGVs|Doubles|Adlibs) and tracks colored
the way LUNA would color them. `tests/fixtures/arrivals.js` adds grey tracks that get
"detected" (recolored) at 4 s and 7 s, to test the auto-sort wait.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | id `com.ahlstromaudio.auto_sort`, floating window, `run_hidden: true` and `unload_on_close: false` so auto-sort keeps running while hidden |
| `icon.png`, `icon.svg` | The Add On's icon (manifest `icon`, 512 px, transparent corners), made 2026-12-03 from `icon.svg`: a stem's waveform splitting into three colored lanes. LUNA stores the icon but doesn't draw it in its menus yet (MANIFEST.md) |
| `prefs.js` | `AddOnPrefs`, no DOM: settings in `luna.preferences.context('com.ahlstromaudio.auto_sort')` (keys `settings`, `presets`, `colorMap`, `instrumentMap`), one-time migration from `localStorage` `autosort.v2` (backup kept as `autosort.v2.backup`), a coalescing saver |
| `analysis.js` | `AddOnAnalysis`, no DOM: track → files via `session.sourceUsage()`, the instrument-label report (`instrumentDetermined`, each file's instrument/key/tempo analysis, detector classes), the live tracker, and `songInputs` (tempo candidates and chords per stem, harmonic stems still without chords) |
| `song.js` | `SongLogic`, pure JS: key names and signatures, chord symbols → pitch classes, `estimateKey`, `estimateTempo`, `clipFixes` |
| `newmix.js` | `NewMix`, no DOM: name patterns, the template list, the missing-stem check (`leafFolders` ids, `emptyFolders`), and `run`, the step machine (main.js passes import, detection wait, sort and song as hooks) |
| `song-session.js` | `SongSession`, no DOM: the session's tempo and key now, `apply` (stems keep their speed and place in time), `detectChords` (ruler put back), the applied song saved in the session |
| `logic.js` | `AddOnLogic`, no DOM: categories, name rules, color learning, presets and rule matching, folder paths, grouping, sort/apply, recolor, detection wait, saved per-track categories, preset memory in the session, a LUNA group per folder (`groupFolders`), name cleanup (`cleanName`, `nameChanges`, `renameTracks`) |
| `stems.js` | `StemLogic`, pure JS: WAV/AIFF decode, stereo verdicts, conversions, L/R pairing, WAV encode |
| `importer.js` | `StemImport`: finds and reads files through LUNA, analyzes them, imports via LUNA's import or directly, swaps converted tracks in |
| `main.js` | The window: tabs Tracks / Import / Presets / Settings, selection, batch edits, auto-sort, settings |
| `tutorial.js` | `Tutorial`: the first-run tour (2026-12-07, Connor asked): `STEPS` (target id, tab, title, text; tested against index.html) and `create({ showTab, onDone })`, an overlay with a ring around each target and Back / Next / Skip (Escape, arrow keys). Shown once (`settings.tutorialSeen`, saved when it ends either way); the ? button in the header and Settings > Help > "Take the tour again" replay it. The dim layer is its own `.tour-shade` element: a background on `#tour` itself didn't paint in the probe's screenshots |
| `scripts/pack.mjs` | `npm run pack`: copies the shipping files (its `SHIP` list: add a new script file there) into a temp folder named `session-prep` and runs `ua-builder pack --no-vendor` on it |
| `index.html` | Layout; links `vendor/ui-kit/luna-list-tokens.css`, then `style.css` |
| `style.css` | The look (2026-12-04): UA's LUNA UI kit, style `luna`, "List window with columns" tokens. Action blue `#375468` for buttons and selection, kit grays, Helvetica Bold 11 px, 26 px rows, 14 px chips; amber `#FFBB00` only for readouts (Song bar tempo and key); yellow only in the icon (Connor chose "Full LUNA look"). Forms (Settings, New Mix, Presets), dialogs (busy, notice) and the Song bar have no kit pattern and reuse the tokens. Status colors `--ok`/`--warn`/`--err` are ours |
| `vendor/ui-kit/` | The kit's `luna-list-tokens.css` unchanged, with its Apache LICENSE and NOTICE |
| `tests/add-on.test.js` | Sorting, presets, colors, grouping, detection wait, saved categories, name cleanup, a group per folder |
| `tests/stems.test.js` | Decode/encode round trips, verdicts, conversions, pairing |
| `tests/import.test.js` | Analysis, direct import, and the LUNA-import route with a stand-in `importFile` |
| `tests/prefs.test.js` | Preferences round trip, migration, saver |
| `tests/analysis.test.js` | Files by track, instrument-label report, tracker, song inputs (fixture `tests/fixtures/analysis.js`) |
| `tests/song.test.js` | Keys and signatures (all 24), chord parsing, key and tempo estimates on the measured LUNA data |
| `tests/newmix.test.js` | Name patterns, template order, missing-stem check, full runs (success, options off, a failed step) |
| `tests/tutorial.test.js` | Every tour step points at an element and view in index.html; the replay buttons exist |
| `tests/song-session.test.js` | Apply with stems kept at their own speed and in time, a user's stretch left alone, tempo changes left alone, Detect Chords with the ruler restored, song memory |

Scripts are classic `<script>` tags that set globals (`AddOnPrefs`, `AddOnLogic`,
`AddOnAnalysis`, `SongLogic`, `SongSession`, `NewMix`, `StemLogic`, `StemImport`). Tests import them for their side effects after setting `globalThis.Luna`.

## How it works

**Classification** (`classify`, 0.5). Each track gets a category (drums, perc, bass, guitars, keys, synths,
strings, vocals, fx, refs for reference mixes). First match wins:
1. a category saved in the session (set by the user, or recorded by a sort before it recolored the track), via `saved`;
2. a **clear name**, a word in `NAME_RULES`, via `name`;
3. **LUNA's opinion** (`lunaOpinion`): the track's `instrumentDetermined`, via `luna`, else the file's `analysis.instrument` at or above `minInstrumentConfidence` (0–100, default 50), via `analysis`. Labels map through `INSTRUMENT_MAP`, overridden by `settings.instrumentMap`;
4. the learned **color map** (LUNA color → category), via `color`;
5. a **descriptor-only name** (`WEAK_NAME_RULES`: acoustic, electric, amp, riff, stab, chords), via `name`.

Clear names beat LUNA (Connor's decision, 2026-12-02, after LUNA was confidently wrong on named stems).
- When a name decides and LUNA's category differs, the row's `hint` carries LUNA's answer. The UI shows a "LUNA: Vocal" button; clicking it saves LUNA's category.
- Rule keywords also match LUNA's label when LUNA agrees with the category, so `Guitars/Acoustic` catches a track LUNA heard as "Acoustic Guitar".
- Rows carry `lunaLabel` and `lunaKnown`. `unknownLabels(rows)` feeds Settings > Troubleshooting.

**LUNA's analysis, live** (`AddOnAnalysis.createTracker`):
- Follows every track's files through `sourceUsage()` and `source.analysis.watch()`.
- Per track: the most confident instrument, and `done` once every file has an instrument `md5`.
- A new analysis node arrives with no data, so it reloads the analysis when `kinds` changes.
- `main.js` makes one tracker per bound session and disposes it on rebind.

**Presets** (`normalizePreset`): `{ name, createMissing, order: 'deepest'|'top', rules[] }`.
A rule is `{ category?, keywords?, color?, dest }`, and every condition it sets must hold.
- `dest` is a folder path such as `Vocals/BGVs`. A bare name finds a uniquely named folder at any depth.
- **Deepest folder wins** by default: the deepest resolved destination, then more conditions, then the higher rule.
- "Build from this session's folders" (`presetFromSession`) turns a template's folder names into rules using `SUBTYPES` (BGVs, Harmonies, Adlibs, Doubles, Lead, Kick, Snare, Toms, OH, Rooms, Hats, Acoustic, Electric).
- A category with only sub-folders and no plain folder gets a keyword-free rule to its `catchAll` sub-folder (only Lead has one), so "Vocal 1" goes to the lead bus; keyword rules have more conditions and still win. Drums have no catch-all on purpose.
- The active preset's name is stored in the session (context `com.ahlstromaudio.auto_sort`), so templates remember it.
- Presets and settings live in LUNA's preferences (`prefs.js`). `localStorage` (`autosort.v2`) is only a cache read before LUNA answers.

**Sorting** (`apply`):
- Missing folders are created first, each its own undo step.
- Then all moves and recolors happen in **one** transaction ("Auto Sort").
- Tracks go after a folder's existing children.
- With `colorTracks`, each moved track takes its folder's color. Before that, the sort saves the track's category (context `com.ahlstromaudio.auto_sort.tracks`, record = track id, field `category`), so it's still known after the color changes.
- Tracks already in another folder are left alone unless the user opts in or picks a destination by hand.
- **Track order inside folders** (2026-12-03, Settings "Track order", on by default): `apply(..., { trackOrder })` puts the tracks moved into each folder in order with `orderRows`: category (CATEGORIES order), then the slot from `TRACK_ORDER_TEXT` (one line per category, slots by comma, alternatives by "/", e.g. kick, snare, hat, tom, OH, ride, crash, room…; vocals lead, dbl, harm, bgv, oohs, adlib), then natural name order (Tom 2 before Tom 10). Keywords of 1–2 letters must be a whole word ("di" isn't "Dist"); longer ones match a word's start. Tracks already in the folder don't move; new ones go after them. Each track is its own `moveToFolder` with `after` the previous one (still one transaction), because a batch move's order in LUNA isn't documented. `settings.trackOrder` null = the built-in text, so improvements to it reach users who never edited it.
- **Late arrivals** (2026-12-04, Settings "Place late stems among a folder's stems", `settings.placeAmong`, default on, needs Track order): `apply(..., { amongExisting, isStem, categoryOf })` → `placeAmong(kids, existing, incoming, order, sections)`. Each new track goes after the last existing **stem** that `orderCompare` puts at or before it; one that comes before them all goes just before the first stem (after the item before it, or `after: folder.id` = first in the folder, per the SDK's `MoveToFolderOptions`). With no stems there, after the last item, as before. Stems = tracks whose clips use a file (`tracker.hasFiles`, from `sourceUsage`), so a template's empty aux tracks stay on top. Existing tracks' categories: saved, else the rows'. Nothing already in the folder moves. `folderContents` returns channels, not ids.
- **Song sections** (2026-12-04, Connor chose "part first"): within a slot, `sectionOf(name, parseSectionOrder(SECTION_ORDER_TEXT))` finds a section anywhere in the name as whole words (intro, verse/vs/v, pre chorus/pre/pc, chorus/hook/ch, post chorus, bridge, breakdown, outro/tag), earliest match first, then the longer one ("Pre Chorus" beats "Chorus"), with the number after it ("V2", "Chorus 2"). Order: tracks naming no section, then sections in song order, then their numbers, then the name. So all leads (verse, pre, chorus…) come before all doubles. Settings "Song sections" (`settings.sectionOrder`, null = built-in, empty = off).

**Tempo and key after a sort** (2026-12-04, spec 3.3; Settings > Song "After a sort…", `settings.songAfterSort` 'ask' default | 'always' | 'never'): `sortNow` queues `songAfterSort()` when it moved tracks (not New Mix's sort, which passes `song: false`). `SongLogic.offerAfterSort({ tempo, key, now, applied })` decides what to offer: a certain tempo in a single-tempo session that differs from now, a key the session lacks. **Ask** (2026-12-05, Connor: "have the song bar pop up"): passes `applied: null`, so it asks whenever the stems differ from the session, even after New Mix set a song (the first version never asked again once a song was saved, which is why it never showed for him); not again for an offer turned down ("Not now", `songDeclined` per session, by bpm and key name). `openSongDialog(text)` moves `#song .song-body` (tempo with ½×/2×, key list, Detect key, Apply buttons, stems table) into `#songDialog`; `closeSongDialog` puts it back; a successful `applySong` closes it; Escape = Not now. The dialog's markup comes after the scripts in index.html, so its handlers are bound in `openSongDialog`, not at startup. Song CSS is scoped to `.song-body`. New Mix's "ask" opens the same pop-up when the run ends (`songAskAfterNewMix`). **Always**: `newMixSong('always')` (Detect key if no chords), once per session per window (`songAlways`) and only until a song is saved there. Probe note: Apply in `tests/fixtures/screenshot.js` fails "insert_clip: no clip to copy" (the mock's shared `take1` clip uids), as the Song bar's own Apply does there.

**Gain staging** (2026-12-04, ideas 1 and 11; Settings > Gain staging, `settings.gain` = `{ enabled: false, mode: 'loudness'|'peak', targets: { loudness: {}, peak: {} } (user's changes over `StemLogic.GAIN_TARGETS`), ceiling: -1, maxBoost: 12 }`; New Mix's checkbox `nmGain` is the same `enabled` (2026-12-05; an old `newMix.gain` on carries over). Stems that come in through Auto Sort are measured from their own files. **Stems brought in by LUNA (File > Import, a drag onto the timeline)** get it too since 2026-12-07 (Connor: LUNA's import didn't gain stage): after auto-sort sorts them, `gainStageArrivals` → `StemImport.measureTracks` reads the session's copy of each track's one file (`session.sourcePath(uid)` = `<package>/audio/<uid>.wav`, fact 239; `serveMediaFile` serves any audio file) and measures it the same way. A track with several files (a comp) or none is left unmeasured. `gainStage` also re-measures from the session's copy any imported stem Auto Sort couldn't decode (MP3), since LUNA keeps its copy as WAV (**verified in LUNA**, Connor, 2026-12-07: MP3s got clip gain through Auto Sort's import and through LUNA's own). Needs auto-sort on for LUNA-imported stems. Checked live (read only, 2026-12-07): a source node has no path or `loudness` analysis (children `overview`, `overview_coarse`, `transients`, `instrument`, `tempo`, `silence`); LUNA's loudness meter read close to the targets (Connor):
- Measured by Auto Sort, not LUNA: `StemLogic.levelStats(decoded)` in `analyze` (one pass: K-weighting biquads from libebur128's formulas for any rate, K-weighted energy per 100 ms step per channel and for (L+R)/2, sample peaks). Items carry `levels` (`pairStats` for pairs). `levelsFor(stats, action, side)` gives `{ lufs, peakDb }` for what is imported (keep, sum, left, right, stereo = mono ×2, merge, one side of a split pair): 400 ms blocks every 100 ms, gates −70 LUFS and −10 LU. Tests: a full-scale 997 Hz sine in one channel = −3.01 LUFS at 44.1/48/96 kHz.
- `gainFor(levels, target, { mode, ceiling, maxBoost, maxCut: 30 })`: loudness never puts the peak over the ceiling; limits reported (`ceiling`/`boost`/`cut`); under 0.1 dB is 0.
- `run()` tracks now carry `side` for a pair kept as two monos. `StemImport.gainPlan(tracks, { categoryOf, mode, targets, ceiling, maxBoost })` skips `refs`, silent and unmeasured (MP3) stems; `applyGain` sets each audio clip's gain **control** (`raw.set('<clip>/controls/gain/value', dB)`, absolute; `opts.raw` = `luna.raw`) in **one transaction** ("Auto Sort: gain staging"; passes with `holdBatchPushes`) and returns `{ clips, missed }`. It finds clips with `clipsOn(session, trackId, { waitMs: 8000 })`: `membersReady()` on tracks and playlists, then the lane's clips; when none show, `reload()` tracks, playlists and the lane's clips every 250 ms until they do (**never trust `load()` for something made after the first read**). A track still without clips gets `skip: 'no clips'` and the pop-up says no gain was set on it (warning title).
- Runs after the sort (categories known): `runImport` after its sort, New Mix inside its sort step (`lastImportTracks` from `importStems`). The after-import pop-up (`warnAfterImport({ silent, rateOff, gain })`) gets a before/gain/after table (`gainSection`); a gain-only pop-up has a neutral title and no "Select them" button.
- LUNA's own `loudness` analysis (fact 205) is still unread; it could cover MP3s later.

**Auto-sort** (`createDetector`):
- A new track counts as detected when `instrumentDetermined` arrives, or the tracker says all its files are analyzed (`detected(id)`, or `added(..., { detected })`).
- With `colorChange` (Settings "Also count a color change as detection", default on), a color change from the arrival color, or arriving in a learned color, also counts.
- The importer's two waits (the convert swap, and sorting after import) use the same signals via `isDetected`. Sorting after import now waits on both routes.
- Sorting waits for every new track to be detected plus `quietSec` (3) of no changes, or `maxSec` (20) at most.
- It never sorts during playback.
- Only tracks that arrive while the window is open count. Tracks the importer brings in are left to the importer.

**Learning keywords** (2026-12-04, idea 7): a track the user puts somewhere the rules don't gets "Learn:" buttons in its Destination cell, one per word worth learning (`learnableWords`: no numbers, 1–2 letter words, instrument/descriptor/sub-type words, bounce words, section words, `LEARN_SKIP`; words fewer other tracks use first, at most 3).
- Two triggers (`learnFor` in main.js, per session): a destination picked in the menu, or a move in LUNA. Moves are noticed by `noticeMovesInLuna` on each render: `placed` holds the folder each track was in when last seen, and after a sort the folder Auto Sort **sent** it to (LUNA's pushes can land after the sort returns, so they must not look like the user's). Skipped while sorting, importing or running New Mix.
- `suggestKeywords` → `learnKeyword` (pure, returns a new preset): the word leaves rules that send it elsewhere (`movedFrom`, so learning also moves a keyword), joins the first rule for that folder that would then take the track (keyword rules first; folders compared resolved, so "BGVs" = "Vocals/BGVs"), else a new keyword-only rule (first in a 'top' preset, else next to its folder's rules or last). Only offered when the track would then really go there. Nothing changes without a click; the rule is an ordinary one on the Presets tab, to edit or delete.

**Reference mixes** (2026-12-04): a 10th category, `refs` ("Reference", gray). `REF_STRONG` phrases (reference, rough mix, client mix, full/stereo mix, 2 mix, premaster, mastered, mixdown, vocal up/down) win even over an instrument word; `REF_WEAK` words (ref, rough, demo, master, mix) decide only when no instrument word does ("Ref Vox" is a vocal; "Instrumental" is not a reference, since clients send beats that way). No preset rule needed: a reference no rule takes goes to `referenceDest` = `referenceFolder(session)` (the shallowest folder named Ref/Refs/Reference) else Settings' name (default "Reference"); `row.reference`, never "missing". A folder Auto Sort makes for references is muted (`loadStrip()` then `mute.real.set(true)`, its own undo step); a template's own Ref folder is left as it is. Only Ref-named folders count as reference folders in "Build from this session's folders" and folder colors (so "MIX BUS" and "MASTER" don't). Name cleanup keeps "Master"/"Mixdown" on a reference. Tempo and key weights 0. Settings > Sorting has the switch and the folder name.

**Import checks** (2026-12-04): `StemImport.markChecks(items, { sessionRate })`, run after analysis and on every Import-tab render (idempotent):
- **Duplicates**: `StemLogic.fingerprint(decoded)` (channels, frames, rate, ~4096 samples per channel at 16 bits). Of a set with the same audio the shortest name is kept; the others get `duplicateOf` and "Don't import" once (`checked`), which the user can change. Silent files are never duplicates.
- **Sample rate**: `rateOff` against the stems' most common rate (before import; New Mix's session doesn't exist yet). After import, `StemImport.sessionSampleRate` looks for a numeric `sample_rate`-like property on the session node (`raw.get`; **not typed, not yet seen in LUNA**) and, if found, the pop-up and New Mix report list stems at another rate.
- **"Don't import"** (`skip`) is now an action on every stem; `run` leaves those out, `converts` is false for them, and the counts and buttons count only stems to import.
- The after-import pop-up is now `warnAfterImport({ silent, rateOff })` with a section each.

**Teaching colors** (`teachableColors`). A category correction teaches the track's color only when:
- the color isn't learned yet,
- the track wasn't recolored by the add-on,
- and no other track wearing that color looks like a different instrument.

This guard exists because unrecognized tracks share one color. Without it, one fix relabeled all of them.

**Import.**
- `StemImport.expand` uses `luna.gui.listAllFiles`. A folder chosen or dropped is added to LUNA's allowed folders.
- `read` gets bytes from `luna.gui.serveMediaFile` via **XHR** (fetch refuses `file://` on Windows).
- Analysis compares RMS of L, R and L−R with −80 dBFS. Verdicts: mono, fake, left, right, stereo, silent, multi, unknown. True stereo is never converted.
- Default actions come from Settings: fake → mono (L+R); one side → mono of that side; mono → keep (dual mono optional); `.L`/`.R`, `_L`/`_R`, `-Left`/`-Right` pairs → merged (a space-separated "OH L" is not a pair).
- Converted WAVs keep their sample rate and bit depth.

Two import routes:
- `'direct'` is the default since 0.5: LUNA analyzes files on this route too. Settings saved by 0.4 keep `'luna'` until changed.
- `'luna'`: `session.importFile(path)` = LUNA's own File > Import. Only this route also gets `instrumentDetermined` and LUNA's color, and only for files new to the session. Converted files can't be written to disk, so with `detectConverted` the original goes through LUNA first. After detection, `uploadFile` + `newTrack` + `insertClip` makes the converted track, copies LUNA's name and color onto it, and deletes the original.
- `'direct'` route: `importPath`/`uploadFile` + `newTrack` + `insertClip` with `lengthFollows: 'time'`, so a later tempo change doesn't stretch a stem. Clip length uses the tempo map (`timeline.tickAtSeconds`), falling back to the analyzed duration while `source.length` is still 0.

HTML-dropped `File`s (browser only) have no path, so they are always uploaded.

**Song tempo and key** (0.5 milestone 3; the Song box at the top of the Tracks tab):
- Inputs: `AddOnAnalysis.songInputs(session, { categoryOf })` reads each non-render file's tempo candidates and chord analysis, with the track's category from the Tracks tab's rows. Refreshed when the tracker sees new analysis (debounced 1 s, only while the box is open) and on bind.
- **Tempo** (`estimateTempo`): category weights drums 6, perc 4, bass 1, the rest 0.25 to 0.5. Candidates in the noise bands (36.5–39.5, 41.5–44.5, 55.5–58.5) are dropped. Each candidate votes weight × score ÷ its file's total score (half for `clamped`). Votes are folded into [70, 140) and clustered within 1%. The answer is the strongest vote's own bpm, so the drums' octave stands, with ½× and 2× buttons. "Uncertain" when under half the weight agrees or no drums/perc took part.
- **Key** (`estimateKey`): chord symbols → pitch classes (root counts 1.5×, a slash bass 0.5 more), weighted by seconds and category (keys, guitars, synths, strings 2; bass 1.5; vocals 1; drums, perc, fx 0). Each stem is also weighted by `fit⁴`, its best single-scale share, so a misdetected stem (round 4's electric piano) is outvoted. Score = Krumhansl correlation + 2 × (in-scale share − 1). The relative key is offered when within 20%. On round 4's chords this gives C major / A minor; without the fit weighting it gave G major.
- **Detect key**: `musical.chords.detect({ clip, trackUid, timeoutMs })` on up to 3 harmonic stems without chords (bass > keys > guitars > synths > strings, longest first; Connor's order, 2026-12-02). Detect Chords writes the ruler, so the ruler is snapshotted and put back (`setChords(snapshot, { replaceRange })` or `clearChords()`), unless Settings "Keep chords from Detect key" is on.
- **Apply** (`SongSession.apply`): tempo only in a single-tempo session (`setTempoInEffectAt(bpm, 0)`). Then `setKeySignature(sf, isMinor, 0)`. Separate undo steps: `setKeySignature` and `clip.move` wait for a push, so neither can go in a transaction. Clips (`clipRestores`): every clip's start, end and source span are noted in seconds before the tempo change. After it settles:
  - An audio clip that played at its own speed (length = source span) and whose length in seconds changed was **stretched by LUNA**. Seen 2026-12-03: 90 BPM stems imported into a 120 session, Apply set 90, and they played at 67.5 (LUNA's detect tempo read the drums as 135), so the clip kept its ticks even though the importer asks for `lengthFollows: 'time'` (or the stems came in through LUNA's import, which uses the track's setting). `unstretch` inserts a copy (`copyOf`: gain, fades, name) at the old time and length with `lengthFollows: 'time'` and deletes the stretched clip: one undo step each. `length_follows` can only be set when a clip is made.
  - Any other clip whose start moved is moved back with `clip.move(tickAtSeconds(old))`.
  - An audio clip that was already stretched (length ≠ source span) is the user's stretch: left alone, counted as `stretched` and reported.
  - Mock: `delete_clip` removes the uid from every lane, and `finishTake` names every clip `take1`, so tests give each clip its own uid with `insertClip`. The applied tempo and key are saved in the session (context `com.ahlstromaudio.auto_sort`, record `song`, field `value`, JSON).
- The Song box's "Session now" line adds "Applied 90 BPM, G minor on Dec 3" from the saved song record (`SongSession.remembered`), read on every refresh.
- Key signatures follow the spelling given (Gb major −6, F# major 6). Over 7 gets respelled (D# major → −3). Keys known only by pitch class use the display spelling: fewer accidentals, sharps on a tie.

**New Mix** (0.5 milestone 4; the first tab):
- Template list: `luna.workspace.templates({ factory: false })`, tagged `auto-sort` first ("Your mix templates"), starred default in `settings.newMix.defaultTemplate`, "Use with Auto Sort" = `workspace.addTag(uid, 'auto-sort')`.
- Name from `settings.newMix.pattern` (default `{artist} - {song} ({version})`); empty parts drop their separators, file-name characters become `-`.
- Folder: chosen per mix, remembered per artist (`dirByArtist`, lower-cased) and as `lastDir`; none = LUNA's default.
- Stems share the Import tab's list (`importItems`), so stereo choices are made on the Import tab ("Review").
- `NewMix.run` steps: save the open session (option, default on; the SDK has no "unsaved changes" flag, so it can't ask Save/Don't save) → `createSession` (raw `new_session_from_template` with a session uid made here) and `loadSession` under `suppressProgress` → set `sessions.focusedUid` → `gui.setPage('timeline')` so LUNA shows the session, not its home screen → wait for `bindSession` (nudged after 3 s) and pick the preset → `importStems` → `waitForDetection` → `sortNow` → tempo and key (`always`: Detect Chords if no chords, apply tempo unless uncertain, apply the best key; `ask`: open the Song bar with the estimate) → save (option, default on). Stops at the first failed step and leaves everything in place.
- **`load_session` answers only once the session has loaded, and a request waits 10 s** (websocket `requestTimeoutMs`). A full mix template takes longer (measured 2026-12-03). `NewMix.loadSession` treats that timeout as "still loading" and polls `loaded` (up to 180 s) by asking LUNA each time (`luna.raw.get('/sessions/<uid>')`, reply `{ properties: { loaded: { value } } }`), then `session.reload()`. **The SDK's `session.loaded` only changes on a push, and the push can be missed**: seen 2026-12-03, a New Mix started from LUNA's home screen with no session open made and opened the session, then waited the full 3 minutes. With a session open, closing it re-read the list, which hid this. The timeout error now says whether LUNA listed the session at all. The SDK's `createFromTemplate` makes its own uid and throws on that timeout, which is why a retry made a second session; New Mix doesn't use it.
- **Reading the new session can outlast a request** (seen 2026-12-03 after the cold-start fix: "get /sessions/<uid> did not answer within 10000 ms" in the bind step). `session.ready()` reads the whole session in one request, and **the SDK keeps a failed `ready()` and returns it on every later call**, so Continue failed the same way at once. Now: the window connects with `requestTimeoutMs: 30000`, and `NewMix.readySession` (used by the bind step and `bindSession`) retries a timed-out ready() after clearing `session.readyPromise` and `session.watchRelease` (SDK internals), for up to 180 s.
- **Third LUNA run** (2026-12-03, a client mix, 56 stems, with the Mac's disk nearly full): create and bind worked. 13 stems failed in `/workspace/import_file` (11 `uasrv.filesystem_error`, 2 `uasrv.missing_field`) and the final `save_session` answered `uasrv.invalid_property`; the disk was full right after, so all of it is taken to be the full disk (not proven). Auto-sort also sorted New Mix's stems itself after its 20 s wait, so New Mix's sort step reported "0 sorted". Fixed the same day:
  - Auto-sort ignores new tracks while New Mix runs (`trackArrived` checks `newMixRunning`), as it already did for the Import tab.
  - `AddOnLogic.explainError(error, 'file'|'save')` turns those codes into "check there's free space" messages, keeping LUNA's code; the importer's failures and the save step use it.
  - Stems that didn't import (not the convert-swap failures, whose track is in) stay listed on the Import tab, after New Mix and after an Import, to import again. The report groups failed stems by reason.
- **Fourth LUNA run** (2026-12-03, the same 56 stems after freeing disk space): everything imported; 3 unsorted (a vocal with effects, a "DX7" synth, and a stem with no audio). Added the same day:
  - **No-audio warning.** The importer already measured every file (`silent` = every channel below −80 dBFS RMS); items now carry `silent` (a pair only when both sides are), `StemImport.silentTracks(tracks)` lists the tracks they made, and `importStems` returns `silent` (named as the tracks are after cleanup). After an Import or New Mix (not again on a Continue past the import), `warnSilent` pops up `#notice` with the names and "Select them in LUNA" (never deletes). The Import tab marks those rows "⚠ No audio", the counts on Import and New Mix say how many, and the New Mix report lists them. Files that couldn't be decoded (MP3 etc., verdict `unknown`) aren't checked; LUNA's per-file `silence` analysis could cover them later.
  - Synth names: `dx7`, `jupiter`, `serum`, `sylenth`, `omnisphere`, `ob-x`, `op-1`, `virus`, `minimoog`.
- **Working overlay** (`working()` in main.js, `#busy` in index.html): covers the window during New Mix, Import and Detect key, with the step, elapsed time and a detail line; New Mix's create and bind steps add a note that LUNA may look frozen. `createMix` now resets its running flag in `finally`, so a thrown error can't leave the button dead.
- **Continue**: a stopped run is kept (`nmStopped`); the button becomes "Continue from <step>", and `run({ resume })` skips done steps and reuses `state.sessionUid`, so a retried create only loads the copy already made. "Start over" forgets the stopped run. Name, template and folder are locked while a made session is pending.
- **Preset attached to a template** (2026-12-07, Connor; **verified in LUNA** the same day, with the lit Default star): `settings.newMix.presetByTemplate[templateUid]` (`NewMix.attachedPreset`, `renameAttached` keeps it right when a preset is renamed or deleted). New Mix's preset menu is the **same active preset as the header's menu**: picking a template switches the active preset to its attached one (`templatePicked`, `remember: false`, so the open session's saved preset isn't touched); picking in New Mix's menu attaches it; a template with none attached shows "Build one from the template's folders" (`__build`). Create mix: an attached template takes the active preset (what both menus show); else the preset saved in the template's session storage; else built now with `presetFromSession` (named after the template); the last two get attached. Only with no readable folder names does it fall back to the active preset. The old per-tab `newMix.preset` is gone.
- **Default star** lights up (`button.on`, `aria-pressed`) while the chosen template is `newMix.defaultTemplate`. It never saved before 2026-12-07: `nm()` returned a fresh copy per call, so `nm().defaultTemplate = nm()…` wrote to a discarded object. `nm()` now fills in defaults in place.
- Report: imported, sorted, unsorted names, failed stems, **template folders with no stems** (innermost folders noted by id before the import; names can be unread right after load), the song note.
- `runImport` was split into `importStems` and `waitForDetection` for this; the Import tab uses them too.

**Groups and names** (0.5 milestone 5):
- **A group per folder** (Settings, off by default; New Mix has its own option): after a sort that moved tracks, `groupFolders` makes a group named after each destination folder holding the tracks directly inside it, with `settings.groupAttributes` (default mix + edit). A group with the folder's name (case ignored) gets only the tracks it lacks (LUNA lets a member in twice, fact 216). Each group is its own undo step; it runs after the sort's transaction. Tracks the sort moved also leave any group named after a folder they're no longer directly in (`left`; 2026-12-04, Connor: re-sorting a stem to another folder left it in the old folder's group). Only groups named like a folder are touched; a group emptied that way is kept, not deleted.
- **Name cleanup** (`cleanName`): drops a file extension, a leading track number, bounce words (`BOUNCE_WORDS`), the song and artist (also run together, "MySong"), extra words from Settings, and tempo like "120bpm"; underscores become spaces; separators left at the ends go; an all-caps or all-lower name gets title case, keeping `NAME_ACRONYMS` (BGV, DBL, OH, DI…). Nothing left → the original. A trailing number stays ("Kick 2").
- **Fake stereo from LUNA's own import** (2026-12-07): auto-sort never converted, so a fake-stereo Bass SUB from File > Import stayed stereo, 3 LU louder than its mono twin (in peak mode both got the same gain). Now `afterArrivals` (after auto-sort's sort) measures every arrival with a file (`measureTracks` also returns `verdict` and `channels`), gain stages them when on, and the pop-up lists stereo stems whose Settings action would convert them (`StemLogic.defaultAction`: fake → sum, one side → that side) with a **Convert to mono** button. `StemImport.convertTrack` converts the session's copy, uploads it, makes a mono track with the same name and color, the clip at the same ticks and source span with the old clip gain control, then deletes the original (several undo steps). `convertArrivals` keeps the saved category, sorts the new tracks (`reason: 'import'`, so placed among the folder's stems and grouped), and gain stages them; `converting` keeps auto-sort off them. **Verified in LUNA** (Connor, 2026-12-07).
- **Stems LUNA brought in** (File > Import, a timeline drag; 2026-12-07, Connor asked): auto-sort runs `cleanImported` on the arrivals whose clips use a file (`tracker.hasFiles`) before it sorts them, with the same switch and the session's saved artist and song.
- Where: Tracks tab "Clean up names…" (a before → after list with checkboxes, for the selection or every track, song and artist prefilled from the session), Settings "Clean up the names of imported stems" = New Mix "Clean up stem names" (one setting, `cleanOnImport`, since 2026-12-05; migrated once with `cleanUnified` from New Mix's old switch, which was on by default).
- **The mix's template** (2026-12-09, for Group Manager's presets; works in LUNA): New Mix saves record `newMix` in context `com.ahlstromaudio.auto_sort`: `templateUid`, `templateName` (`rememberTemplate`, at bind) and `at` (`markMixDone`, ISO text, after the whole run, once the sort step is done). Group Manager waits for `at`, then applies the template's group preset. Don't rename these fields.
- **The mix's artist and song** (2026-12-05): New Mix saves them in the session (`AddOnLogic.rememberMixInfo`, context `com.ahlstromaudio.auto_sort`, record `session`, fields `artist`, `song`) before importing. `importStems` cleans with them when the caller gives none (`mixInfo`), and the Clean up names panel starts from them, so stems imported later lose "Night Drive_" like New Mix's did. On import it runs before detection and sorting, so the sort reads clean names.
- Renames use `track.rename` (marked as the user's name, fact 165). It waits to show the name, so it can't go in a transaction: **one undo step per track**.

## SDK facts learned the hard way

- **`session.newFolder` inside `session.transaction` hangs**: LUNA holds updates until commit, and newFolder waits for its folder to appear. Create folders before the transaction. `moveToFolder` and `color.set` are fine inside one.
- Moving a track into a folder makes LUNA reroute its main output to the nearest summing folder, or to master for a container. Custom routing is lost, so the README warns about it.
- `session.storage.context(id)`: `load()`, `value(record, field)`, `add` for a new field, `set` for an existing one, `remove`.
- Selection: read `session.context.selectionTracks`; write with `session.selectTimeline({ tracks })`.
- Settings > Troubleshooting (Inspect, Show LUNA's instrument labels and the unknown-label mapping) is a closed `<details id="troubleshooting" class="fold">` since 2026-12-07 (Connor, for the release): kept for bug reports, out of a new user's way.
- Raw escape hatch for unknown properties: `luna.raw.get(track.path, { properties: true, children: false, commands: false })`. Settings > Troubleshooting > "Inspect selected tracks" uses it.
- Track colors are ARGB ints. Compare with `>>> 0`.
- **Right after a session loads, its folders' names (and folder modes) may not be read yet.** Wait for `session.buses.membersReady()`, and note folders by id, not path, when the check comes later.
- `luna.sessions.createFromTemplate` in the mock doesn't focus the new session; New Mix sets `sessions.focusedUid` itself. The mock copies a template's tracks but not its folders.
- **Clip uids aren't unique across tracks** (the mock's are all `take1`). Key clips by `clip.path`. In the mock, `extract_chords` with a bare `clip_uid` finds the first clip with that uid, so a probe of Detect key on the analysis fixture runs on the wrong track and its job waits for a track that never finishes. Hence `timeoutMs` on `detect`.

- **Clip gain: write the control, not the field.** LUNA plays `<clip>/controls/gain`. `clip.gain.set` may leave the control at 0 (seen on clips imported into an open session, LUNA 3.1.2, 2026-12-07, against EVIDENCE fact 228's "setting the clip's gain also sets the control"). Write `<clip>/controls/gain/value` with `luna.raw.set`; it sets both, inside a transaction too. **`gainControl.real.set` (touch + `real_value`) inside a transaction crashed LUNA**; outside, `real_value` is `invalid_object`. Worth reporting to UA.
- **`Collection.load()` is once-only**: it caches the first read. To see playlists or clips made after that read (a track imported into a session open for a while), use `reload()` (seen 2026-12-05: gain staging found no clips on Import-tab stems).
- `luna.preferences.context(name)` is shared by every Add On; `get`/`set` are async. Settings load from web storage first, then preferences win once connected, so `bindControls()` runs twice (keep it idempotent; `Luna.onPathDrop` is guarded).
- The SDK refuses request paths containing whitespace. Give mock tracks space-free ids and set names separately.

**Mock quirks to remember in tests:**
- All mock tracks start the same blue (`0xFF0000FF`), like LUNA's unrecognized color.
- A new nested folder is placed **first** in its parent, so session order is not creation order.
- `importFile` (gui `import_files`) isn't mocked, so the test swaps in a stand-in.
- Uploaded or local-copied sources report `length: 0`.
- `engine.finishTake(session, track)` returns the clip uid; its source is `src_<track>_<clip>` with origin 1 (recording).
- `ua-builder probe` takes its screenshot before `--expr` runs; do clicks inside `--wait` and use `--settle`.

## LUNA's analysis, as measured (LUNA 3.1.2, 2026-12-02)

From "Show LUNA's instrument labels" on 13 test stems (all 120 BPM, C major / A minor), imported
both through LUNA's import and directly. Answers spec 7.1 checks 1, 3 and part of 4.

- **Instrument classes** (file `analysis.instrument.classes`, 14, in this order): `Bass`, `Drums`,
  `Acoustic Guitar`, `Electric Guitar`, `Misc`, `Organ`, `Acoustic Piano`, `Electric Piano`,
  `Strings`, `Synths`, `Vocal`, `Guitar`, `Keys`, `Undefined`. The track-level
  `instrumentDetermined` uses the same strings (seen: `Vocal` on both). No perc or fx class.
- **Confidence is 0 to 100**, not 0 to 1 (seen 51.02 to 100). `minInstrumentConfidence` default is 50.
- **Which route sets what:**
  - File analysis (`instrument`, `tempo`, `transients`, `silence`) runs on **both** routes, including `importPath`/`uploadFile`.
  - `track.instrumentDetermined` is set **only on LUNA's own import** (`importFile`). It stays `null` on every directly imported track.
  - So for direct imports, classification and the detection signal must come from the file analysis.
- **Detection signal:** `analysis.instrument.md5` becomes non-null when done. Its `count` stays **0** even when finished, so don't use `count`.
- **Accuracy:** right on acoustic guitar (93.88), acoustic piano (69.39), bass (100), drums (100), electric guitar (100), electric piano (97.92), strings (81.25) and vocals (70.21, 100).
  Wrong with high confidence on string stab → `Vocal` (95.12), synth → `Vocal` (76.6), organ → `Synths` (69.39) and synth → `Misc` (51.02).
  **Confidence doesn't separate right from wrong**, so the name-disagreement hint (spec 2.1) matters.
- **No key analysis on import.** No file had a `key` node. The only key LUNA stores comes from Detect Chords (`extract_chords`, fact 203), in `analysis.chord.key`. That command also writes chords onto the session's chord ruler.
- **Tempo:**
  - `tempoIsConstant` was `false` on **every** file, even drums at exactly 120. The spec's "skip non-constant files" rule would skip everything.
  - Drums 120.0, bass 119.19 (`clamped`), vocal 121.89, so rhythmic stems land near the real tempo.
  - Sustained or melodic stems all answered about 38.2, with alternatives near 57.3 and 42.9 (about 120/π and 180/π). Treat that as noise, not tempo.
  - Candidate fields: `bpm`, `bpmNote`, `bpmDotted`, `timeSigNum`, `timeSigDen`, `firstBeatOfBar`, `score`, `clamped`, `isConstant`, plus per-beat arrays `beats` and `alt_beats0` to `alt_beats2`. There's no `tickPerBeat`. The scales of `score` and `isConstant` are not yet seen; the report now prints them.
- The same file imported twice kept one source uid across both imports.

Second round (same session, piano stem re-imported through LUNA's import, then Detect Chords):
- **`instrumentDetermined` stayed `null` on a LUNA import of a file the session already had.**
  - LUNA reused the existing source, with the same uid and analysis md5. It didn't recolor the track (it kept `#99ccb9`) and didn't label it.
  - The one LUNA import that did get a label ("Vocal") was the first import of that file.
  - Working theory: **LUNA labels and colors a track only when it analyzes a new file.** Not yet confirmed on a fresh session.
- Consequence: the 0.4 color-based detector waited its full `maxSec` twice for that import (convert-swap wait, then post-import sort wait). A batch through LUNA's import took about 48 s.
  - The file analysis's `instrument.md5` was there from the start. With it as the detection signal, the waits end at once.
- **Detect Chords stores no key.** The `chord` analysis held only `version` and `data` (11 chords), with no `key`. LUNA has no automatic key anywhere seen so far. The report now prints the chord labels, to see whether they carry Roman numerals.
- **Tempo candidate fields:**
  - `score` is not 0 to 1 (seen 1.257 and 0.622).
  - `isConstant` is per candidate (1 or 0), while the file's `tempoIsConstant` stays false.
  - `bpmNote` is a word (`quarter`), `bpmDotted` a boolean, and `firstBeatOfBar` is in `timeUnitS` units (ns).
  - The piano's best candidate, 38.24 BPM, scored highest and is wrong.
- ~~Possible LUNA tempo bug (×π)~~: ruled out in round 3. The piano gave 38.03 at 100 BPM, the same as at 120.
- No track property marks detection finished. The track does have `tempo_analysis_enabled` and `tempo` (read-only, 0), which look like a separate live tempo follower, unrelated to file analysis.

Third round (new stems at **100 BPM**, LUNA's import, files new to the session):
- **Theory confirmed: LUNA labels and colors only files new to the session.**
  - The new files got `instrumentDetermined`.
  - The file's `instrument.md5` was already set while `instrumentDetermined` was still `null` (10:52:52). The label appeared later (by 10:53:31).
  - **So the file analysis finishes first, and the track label and LUNA's color follow.**
  - An unlabeled track wears `#99ccb9` before detection.
- **`analysis.instrument.md5` is a digest of the result, not of the audio.**
  - "vocal 2" at 120 BPM and at 100 BPM (two different files) have the same instrument md5 `a49b6218…`.
  - It works as a "done" signal (non-null), and for caching identical results. Never treat it as a file id.
- **LUNA's mistakes this round:** string stab → `Vocal`, synth → `Vocal`, strings → `Keys`. Right: acoustic piano (confidence 60), vocals.
- **Name-rule fixes made after this round:**
  - Auto Sort's names sent "acoustic piano" to Guitars and "string stab" to Synths, because the first category rule that hit won.
  - Descriptor words (acoustic, elec/electric, amp, riff, stab, chords) are now `WEAK_NAME_RULES`. They decide only when no instrument word does.
- **Tempo at 100 BPM:**
  - Sustained stems still give about 38.0, with alternatives about 57.0 and 42.8. That is a fixed artifact of the detector, unrelated to the song's tempo, and it still scores highest (1.21). Ignore candidates in about 37 to 39, 56 to 58 and 42 to 44 unless a rhythmic stem agrees.
  - Vocal: 74.89 (score 1.30), **99.36** (1.26), 148.80 (1.20). The true tempo was the second candidate, and the scores are close together. **Never use only the first candidate.**
  - Rhythmic stems (drums, perc, bass) are the ones to trust (120.0 and 119.19 in round 1).

Fourth round (Detect Chords on two stems, song in C major / A minor):
- **Chord labels are plain symbols, with no Roman numerals and no key.** Piano: `Dm7`, `Em7`, `Am7`, all in key. Electric piano: `Em`, `Em7` in key, `D#maj7` and `Am7♭5` out of key.
- Labels use `♭` (and presumably `♯`). Normalize with `Luna.normalizeChordName` and split with `Luna.parseChord`.
- So the song key has to be **estimated from the chords**:
  - Spell each chord's tones as pitch classes and weight them by the segment's `end - start` seconds.
  - Sum over harmonic stems (keys, guitars, bass, synths, strings), then score all 24 keys against major and minor key profiles.
  - Relative pairs (C major / A minor) will often be close, so offer both as the spec says.
  - One noisy stem (the electric piano here) is outvoted when stems are combined.
- Running it means calling `extract_chords` per stem (fact 203). That also writes chords onto the session's chord ruler, so it needs the user's OK.

Fifth round (drums and bass at 100 BPM):
- **Drums: exactly 100**, `score` 5.79, `isConstant` 1. The other candidates were 50 (4.64) and 133.3 (2.85).
- **Bass: 112.5 (wrong)**, score 2.00, then 149.5 and 74.9. At 120 BPM the bass gave 119.19, so bass alone isn't reliable either.
- `score` runs well above 1 for a clear rhythmic stem (5.8) and stays near 1 to 2 for guesses. So tempo should lean on the drums (perc) candidates with the highest score, use a bass and others only to break ties or pick the octave, and show "uncertain" when there are no drums.
- Decision (Connor, 2026-12-02): **a track name that clearly names an instrument wins over LUNA.** LUNA decides when the name doesn't, and a disagreement shows a "LUNA thinks X" hint. This reverses spec 2.1.

## Verify in LUNA first (open questions)

Use the `verify-add-on` skill. In order:
1. ~~Does `importFile` trigger detection?~~ Settled above: yes for `instrumentDetermined`, and file analysis runs on both routes.
2. Where does `importFile` place the clip? The add-on sets the selection start to the target tick first. Check it lands at the session start or the playhead.
3. ~~Timing~~ Settled in round 3: file analysis first, then the label and color, within about 40 s for one stem.
4. ~~Drums and bass tempo at 100 BPM; chord label format~~ Settled in rounds 4 and 5.
5. Check that `color.set` inside the sort transaction lands as one undo step in real LUNA.
6. Check the swap of converted tracks: name, color, clip position, and that deleting the original is clean. **Correction (2026-12-07):** a fake-stereo "Bass SUB" that stayed stereo was first taken for a failed swap; it had come in through **LUNA's own File > Import** and was auto-sorted ("Auto-sorted 1 track"), and auto-sort never converts, so no swap was tried. The swap itself is still unchecked in LUNA. Two guards came out of it anyway: a kept original after a failed swap is gain staged as `keep` (`unconverted` in `run()`, first side for a pair), not with the conversion's levels; and the after-import pop-up lists unconverted stems with LUNA's error.
7. Check that the window keeps auto-sorting while hidden (`run_hidden`).
8. Song box: does the tempo estimate land on the true tempo for a real batch (100 and 120 BPM sets)? Does Detect key give C major / A minor?
9. Apply: ~~is clip audio stretched?~~ Yes (2026-12-03, 90 → 67.5). ~~Do the stems play at their own speed after the fix?~~ Yes (2026-12-03). Still open: the status message (the message says "Kept N stems at their own speed")? Does the copied clip keep gain and fades, and play from its file (no render, fact 73)? Are tempo and key one undo step each?
10. Detect key: how long does `extract_chords` take per stem, and does the ruler come back exactly as it was (one "Restore Chords" undo step)?
11. (2026-12-03: after the fixed Apply, the drums clip read `length_follows: "time"`. That may be the copy Apply made, so it doesn't yet say whether the importer's own clips got `time`. Inspect a stem right after import, before Apply.) Does `insertClip` with `lengthFollows: 'time'` make a clip that keeps its length in seconds across a tempo change? The 67.5 stretch says not, or that those stems came through LUNA's import: which import route was set? Read a stem clip's `length_follows` with Settings > Troubleshooting > "Inspect selected tracks" (it now lists each track's clips, raw).
12. New Mix: with a big template, does the create step now wait through the load (no timeout, one session)? Does `setPage('timeline')` bring up the new session? Does the preset built from the template's folders put stems in them?
12a'. After a big template loads, does the bind step get through now (30 s requests, retried reads), and does Continue work if it doesn't?
12a. New Mix from a cold start (LUNA's home screen, no session open): does create now go past the load? (Hung 2026-12-03 before the fix.)
12b. New Mix with a session open: does LUNA close the old one, ask, or keep both open? Does the new one get focus on its own?
13. Does the Auto Sort window stay open and rebind across the switch (no "didn't switch" error)?
14. Does `directoryPath` land where chosen? How long does your mix template take to load (the create step allows 120 s)?
15. Does `workspace.templates({ factory: false })` list your template, and does the `auto-sort` tag stick after "Use with Auto Sort"?
16. Does `session.save()` on the old and the new session save as expected (no dialog)?
17. Groups: do the groups show in LUNA's groups list with the right members and attributes? Does adding to an existing group work?
18. Name cleanup: are the renames right on real bounce names, and does a preset loaded later keep them (`name_modified`)?
19. Is one undo step per rename acceptable, or should cleanup use `name.set` in one transaction (losing the user-name mark)?
20. Track order: does a sort put the drums in Kick, Snare, Hat, Toms, OH, Room order in real LUNA, still as one undo step? How long do 56 single-track moves take compared with the old batched move?
21. Learning keywords: after dragging an unsorted stem into a folder in LUNA, do the Learn buttons appear on its row (the window re-renders on `folderUid` changes)? After a big sort or a New Mix, do any rows show Learn buttons the user didn't cause (late pushes, or Cmd+Z of a sort counting as moves)?
22. Import checks and references: does LUNA's session node have a sample-rate property (Inspect, or `raw.get` of the session)? If not, the after-import rate check never shows. Does muting a new Reference folder with `mute.real.set(true)` show as muted in LUNA, and do its tracks stay silent? Are real reference file names caught, and do any stems get taken for references by mistake ("mix" and "master" are weak words)? **Answered (Connor, 2026-12-07):** a new Reference folder does mute. In a 48 kHz session a 44.1 kHz file brought no warning, so `sessionSampleRate` finds nothing on the session node and the after-import rate check stays silent. Connor: not a real problem, since LUNA converts sample rates on import without asking and a session's rate is easy to switch. The before-import check (stems at a rate unlike the others') still works. Left as is; not worth chasing.
23. Late arrivals: import a "Snare 2" into a session whose Drums folder already has Kick, Snare, OH: does it land right after Snare, as one undo step, with nothing else moving? Does a template's own aux track in the folder stay on top?
24. Tempo and key after a sort: does the pop-up appear after a sort when the stems differ from the session (also in a New Mix session), not again after Not now, and close after Apply? Do ½×, 2×, the key list and Detect key work inside it? With Always, does it set tempo and key without a prompt?
26. Name cleanup and gain staging on stems imported into a New Mix session later: are "Artist_Song_" prefixes removed, and do the clip gains land?
25. Gain staging: ~~do the clip gains land on Import-tab stems?~~ Yes since writing the control (verified live 2026-12-07 on Live Snare). ~~A full Import-tab run; one Cmd+Z for all clip gains?~~ Both verified in LUNA (Connor, 2026-12-07). Still open: does LUNA's own loudness meter on a stem read close to its target? Does `clip.gain.set` inside a transaction work in real LUNA (mock only so far)? ~~Does the LUNA import route get its gain?~~ Yes (Connor, 2026-12-07; an earlier "no" was gain staging switched off). LUNA's loudness meter reads close to the targets (Connor, 2026-12-07). Stems from LUNA's own import, auto-sorted then gain staged: **verified in LUNA** (Connor, 2026-12-07). Still open: a convert-swap track specifically; ~~name cleanup on LUNA's own imports~~ verified in LUNA (Connor, 2026-12-07).

## Conventions

- **American English** in all UI text, docs and code comments ("color", "recognize", "analyze").
- Keep logic in `logic.js`, `stems.js` and `importer.js` with no DOM, and test it there. `main.js` only wires the UI.
- Every new behavior gets a MockEngine test. Run a browser probe for UI changes.
- When the user changes data, put it in one undo step where the SDK allows (`session.transaction`).
- Never delete a user's track. The only deletions are the importer's own just-imported original, during a convert swap, and a LUNA-imported stem the user converts to mono with the pop-up's "Convert to mono" button (Connor chose "ask with a button", 2026-12-07).
- Credit: the tempo-aware clip placement and deepest-folder-wins ordering follow Audioplanet's MIT-licensed [luna-import-export](https://github.com/audioplanet/luna-import-export) (its Sort tab is a simpler, name-only cousin of this add-on).

## History

- **0.1**: Sort by learned LUNA color, falling back to the name, into created category folders.
- **0.2**: Presets with rules into existing template folders, nested paths, "Build from this session's folders", preset remembered in the session.
- **0.3**: Multi-select and batch edits, two-way selection sync with LUNA, saved categories, recoloring on category change, tracks take their folder's color, list grouped by destination, auto-sort waits for detection, American spelling.
- **0.4**: Stem importer (stereo/mono checks, L/R pairs, LUNA-import route with convert swap), dedicated Settings tab, collapsible folders, "Select folder's tracks", deepest folder wins.
- **0.7.1** (2026-12-09): New Mix saves the template it used in the session, for Group Manager's presets.
- **0.7.0** (2026-12-07): renamed Session Prep (id unchanged). First-run tour with replay (? button, Settings > Help). The download holds only the shipping files (`npm run pack`). README Getting started. Troubleshooting folded away.
- **0.6.2** (2026-12-07): fake-stereo or one-sided stems from LUNA's own import are offered Convert to mono in the pop-up after auto-sort; a stem whose convert fails on the Import tab is gain staged as the file it stayed and named in the pop-up.
- **0.6.1** (2026-12-07): stems brought in by LUNA (File > Import, a timeline drag) get name cleanup before auto-sort sorts them, and clip gain after, measured from the session's copy of the file; MP3 stems get clip gain the same way.
- **0.6** (2026-12-07): the look restyled with UA's LUNA UI kit. Gain staging on import and New Mix (Auto Sort's own BS.1770 loudness or peak, clip gain control, one undo step). Late stems placed among a folder's stems; track order and song sections inside folders. Tempo and key after a sort (Ask pop-up with the Song controls, Always, Never). Learning keywords from corrections; re-sorted tracks leave their old folder's group. Reference mixes into a muted Reference folder. Import checks: no audio, duplicates, sample rates, "Don't import". One switch each for gain staging and name cleanup, which also cover stems imported later (artist and song saved in the session). Presets attached to New Mix templates, one preset menu, a Default star that lights up.
- **0.5** (2026-12-03): SDK 3.1.2 Update 2; settings and presets in LUNA's preferences (`prefs.js`, migrated from `localStorage`). LUNA's instrument detection in classification and auto-sort (track label or file analysis, clear names win, "LUNA: X" hint), detection on the direct route, which is now the default. Song bar: tempo and key estimated from LUNA's analysis, Detect key (Detect Chords with the ruler put back), Apply that keeps stems at their own speed and place in time. New Mix tab: session from a mix template, stems imported, sorted into the template's folders (preset built from them when it has none), tempo and key, saved, with Continue after a failed step and a missing-stem report. A LUNA group per folder, and name cleanup (Tracks tab review list, on import, on New Mix). Troubleshooting: LUNA's instrument labels, and Inspect with clips.

## Ideas not built yet

1. ~~Gain staging on import~~ Built (2026-12-04), measured by Auto Sort.
2. ~~Warn about silent stems~~, ~~duplicates and sample rates~~ Built ("Don't import" covers skipping). A "Silent" folder to park them: set aside (2026-12-07).
3. ~~Name cleanup~~ Built in 0.5.
4. ~~Track order inside folders~~ Built (one order in Settings, not per preset). Late arrivals among a folder's stems built 2026-12-04.
5. ~~Missing-stem check~~ Built in 0.5 (New Mix report).
6. ~~References into a muted reference folder~~ Built (2026-12-04).
7. ~~Learn keywords from corrections~~ Built (2026-12-04).
8. ~~The add-on's own instrument classifier~~ Not needed: LUNA analyzes files on the direct route too.
9. ~~A LUNA track group per folder~~ Built in 0.5.
10. ~~Apply the tempo and key after a sort~~ Built (2026-12-04).
11. LUNA's per-file `loudness` analysis (fact 205, untyped; `readRaw()`) could measure files Auto Sort can't decode (MP3).
12. Accept MIDI files on import (`session.importPath()` imports `.mid`). Set aside (Connor, 2026-12-07).
