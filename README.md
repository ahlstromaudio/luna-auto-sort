# Session Prep

A LUNA Add On by Ahlstrom Audio, for Universal Audio's LUNA (3.1.2 or newer). Formerly
**Auto Sort**: an update keeps your settings, presets and what it saved in your sessions.

![Session Prep's Tracks tab: stems sorted into a mix template's buses, with the song's tempo and key](screenshot.png)

A LUNA Add On that files tracks into folders. Each track gets a category (Drums, Vocals, ...),
from a track name that names the instrument, LUNA's own instrument detection, a learned LUNA
color, or your own pick. A **preset**
then decides which folder it goes to: an existing folder in your template, or one it creates.
Sorted tracks take their folder's color, so a lead, a double, a BGV and an adlib are all
"Vocals" but read apart at a glance.

It can also start a whole mix from your template (**New Mix**), import stems with stereo and
mono checks (**Import**), estimate and set the song's tempo and key (**Song**), make a LUNA
group per folder, and clean up stem names.

**New in 0.7:** Auto Sort is now **Session Prep** (an update keeps everything), with a one-minute
tour the first time it opens (replay it with **?**), a Getting started guide below, and a
smaller download.

**New in 0.6:** gain staging on import (clip gain per instrument, measured as loudness or
peak), late stems placed next to their match inside a folder, track order and song sections
inside folders, a tempo and key pop-up after a sort (Ask, Always or Never), keywords learned
from your corrections, reference mixes into a muted folder, import checks (no audio,
duplicates, sample rates, "Don't import"), sorting presets attached to New Mix templates, and
LUNA's own look (UA's LUNA UI kit).

**0.6.1:** stems you bring in with LUNA's own import or a drag onto the timeline get the same
name cleanup and clip gain when auto-sort sorts them, and MP3 stems get clip gain too.

**0.6.2:** stems from LUNA's own import that are fake stereo (or have audio on one side only)
are offered **Convert to mono** in the pop-up after auto-sort sorts them.

**0.5** brought LUNA's instrument detection, the New Mix tab, the Song bar, groups per folder,
name cleanup, and settings kept in LUNA's preferences.

## Install in LUNA

Download `luna-auto-sort.lunaaddon` from the [latest release](https://github.com/ahlstromaudio/luna-auto-sort/releases/latest)
and double-click it, or from a clone of this repository run `npx ua-builder install`.
Open it from LUNA's **Add Ons** menu.

## Getting started

The first time it opens, Session Prep walks you through the window in a one-minute tour. Press
**?** at the top right (or Settings > Help) to take it again. Then:

1. **Teach it your folders.** Open a session made from your mix template, go to **Presets**, and
   press **Build from this session's folders**: your template's folder names (Drums, Bass,
   Lead Vox, BGVs...) become the rules. No template yet? The Default preset makes its own
   folders as it sorts.
2. **Start a mix** on the **New Mix** tab: pick the template, type the artist and song, choose
   the stems, press **Create mix**. Or bring stems into a session that's already open with the
   **Import** tab.
3. **Check the Tracks tab.** Fix anything sorted wrong; Session Prep can learn a keyword from your
   fix. Turn on **Auto-sort new tracks** to sort stems you add later, even with LUNA's own import.
4. **Optional, in Settings:** gain staging (clip gain per instrument), name cleanup, a LUNA group
   per folder, and tempo and key after a sort.

## New Mix tab

Starts a mix in one go: a new session from your mix template, with the stems imported,
sorted into the template's folders, the tempo and key set, and the session saved.

1. **Template**: your templates, with the ones tagged for Session Prep first. "Use with Session Prep"
   tags one; "☆ Default" preselects it every time (it lights up, "★ Default", while the
   chosen template is the default). Each template can have a **sorting preset attached**:
   picking the template switches the preset (the menu at the top too).
2. **Name**: Artist, Song, Version. The session name follows the pattern (default
   `{artist} - {song} ({version})`); a part left empty drops out with its separator.
3. **Where**: a folder for the session, remembered per artist. Otherwise LUNA's default.
4. **Stems**: choose a folder or files. They're checked for fake stereo as on the Import tab;
   "Review on the Import tab" lets you change how each comes in.
5. **Options**: the preset, the same one as the menu at the top. Picking one here attaches it
   to the template. A template with none attached shows "Build one from the template's
   folders": Create mix uses the preset saved in the template, else builds one from its
   folders, and attaches it, so next time it's picked with the template. Tempo and key (set them,
   estimate and let you check, or leave the template's), save the open session first, save
   the new one when done.

**Create mix** shows each step as it runs, and LUNA switches to the new session's timeline once
it has loaded. If a step fails, it stops there and leaves what's done in place; the button
becomes **Continue**, which picks up from that step in the same session (no second copy).
**Start over** forgets the stopped run. The report lists stems left unsorted and **template folders that got no stems**, so
a missing stem stands out.

## Gain staging

Off by default (Settings > **Gain staging**; New Mix's checkbox is the same switch). Session Prep measures every
WAV and AIFF as it comes in, as it will sound in the session (a fake stereo file after its sum
to mono, each side of a pair kept as two monos alone), and after the sort sets each stem's clip
gain so it meets its category's target. Stems you bring in with LUNA's own import or a drag
onto the timeline get it too once auto-sort sorts them, measured from the session's copy of
the file (as are MP3s). If one of those is fake stereo (or has audio on one side only), the
pop-up offers **Convert to mono**: a mono track takes its place with the same name, color and
clip position, and the stereo one is deleted. Nothing is converted without that click:

- **Loudness** (default): integrated LUFS by ITU BS.1770, the number a loudness meter shows.
  Targets start at −20 LUFS for drums, bass and vocals, −22 for guitars, keys, synths and
  strings, −24 for percussion and −26 for FX; edit any of them. A gain that would push the
  peak over −1 dBFS stops there.
- **Peak**: sample peak in dBFS, with its own targets.

It never raises a stem more than 12 dB (a setting). Reference mixes, silent stems and files it
can't read (MP3 and the like) are left alone. All clip gains are one undo step, and a list
pops up with each stem's level before, the gain, and the level after. Stems dragged straight
onto LUNA's timeline aren't measured (LUNA doesn't tell Add Ons where their files are): bring
them in with the Import tab or by dropping them on Session Prep's window.

## Import tab

Choose a folder (or files), or drop them on the window. Folders are read recursively. Every
WAV and AIFF is analyzed before anything goes into the session:

| Analysis | Default | Set in Settings > Stereo and mono |
| --- | --- | --- |
| Stereo, same audio on both sides | → mono (L+R) | or mono (left), or keep stereo |
| Stereo, audio on one side only | → mono (that side) | or keep stereo |
| Mono | keep mono | or → stereo (dual mono) |
| `.L` / `.R` (or `_L`/`_R`, `-Left`/`-Right`) mono pair | merged into one stereo track | or two mono tracks |
| True stereo | never converted | |

Detection compares the RMS of the left channel, the right channel and their difference with
−80 dBFS. Each row's **Bring in as** can be changed before importing. Converted files keep
their sample rate and bit depth. FLAC, MP3 and other formats go in unanalyzed.

**How files go in** (Settings > Import):

- **Directly** (default): the add-on makes each track and places the clip itself. Fast and
  predictable. LUNA still analyzes every new file (instrument, tempo), and Session Prep reads
  that analysis, so detection works on this route too.
- **Through LUNA's import**: each file goes through LUNA's own File > Import. On top of the
  file analysis, LUNA also labels and colors the track, but only for a file the session didn't
  already have. The add-on can't write converted audio to disk, so with *let LUNA detect the
  original first* on, a converted file goes in as the original, LUNA detects it, and then a
  converted track replaces it with the name and color LUNA gave it.

With **Sort into folders after importing** on, the importer waits until LUNA has analyzed the
new tracks' files (or labeled them), then sorts just those tracks. Stems go in at the session
start or the playhead. Auto-sort leaves tracks the importer brings in to the importer.

*Not yet verified in LUNA:* where File > Import places the clip (the add-on sets the
selection start first).

## Tracks tab

Tracks are listed under the folder they will land in: your session's folders in session
order, then folders a sort would create, then **Unsorted**. Change a track's category or
destination and it moves to its new group right away.

A sort puts the tracks it moves in order inside each folder: kick, snare, hats, toms,
overheads, rooms; lead vocal, doubles, harmonies, BGVs, adlibs; and so on per category.
Within each part, stems that name a song section go in song order (intro, verse,
pre-chorus, chorus, post-chorus, bridge, breakdown, outro), wherever the section is in the
name, so "Verse 1 Lead Vox" through "Lead Vox Chorus 2" stay together. Edit both lists under
Settings > **Track order**. Tracks already in a folder never move. A stem that arrives later
goes among the folder's stems by the same order (a late "Snare 2" after the snares, not at the
bottom), and a template's own tracks with no audio stay on top.

**Learning keywords.** When you put a track somewhere the rules don't (with its Destination
menu, or by dragging it to another folder in LUNA after a sort), its row offers **Learn:**
buttons for the words in its name, for example "Little Diddys" moved to BGVs offers
*diddys*. A click adds that keyword to the preset (and takes it out of a rule that sent the
track elsewhere), so the next mix sorts it for you. Learned keywords are ordinary rules on
the Presets tab: edit or delete them there. Nothing is learned without a click.

**Checks before import.** The Import tab flags stems with no audio at all (silent from
start to end), stems at another sample rate than the rest, and files with the same audio as
another (the copy is set to **Don't import**, which every stem's menu now offers). After the
import, a warning lists the silent stems (and, when LUNA reports the session's sample rate,
stems at another rate), with a button that selects them in LUNA.

**Reference mixes.** A rough mix, client mix, master, mixdown, demo or "ref" goes to the
session's Ref folder, or to a new **Reference** folder that starts muted, so it never plays
along with the mix. A name that also says an instrument ("Ref Vox") is that instrument.
Settings > Sorting turns this off or renames the folder.

- **Select** with click, Shift-click (range) and Cmd-click (add/remove), the row checkboxes,
  or a group's checkbox. With **Sync selection with LUNA** on, selecting here selects those
  tracks in LUNA and the other way around.
- **Batch edit**: with tracks selected, use **Set category…** / **Set destination…** in the
  blue bar, or just change the dropdown on any selected row; it applies to the whole selection.
- **Category**: saved in the session, so it survives recoloring. With **Changing a category
  recolors the track in LUNA** on, the track is recolored to that category's color (or to its
  folder's color if it's already in place). The tag after it says where the category came
  from: **name**, **LUNA** (LUNA's label for the track, or its analysis of the file),
  **color** (a learned LUNA color) or **saved** (your pick, or recorded by a sort). Hover it
  for what LUNA heard.
- **LUNA: …** after a category means the name decided and LUNA heard something else. Click it
  to use LUNA's answer (it's saved like any category you pick).
- **Destination**: *Rule N* is where the preset sends it. Pick a folder to override it for
  this track, or *Don't move*.
- **Folders collapse**: click ▾ on a folder to hide its tracks, or use **Collapse all** /
  **Expand all**. The add-on remembers which are collapsed.
- **Select folder's tracks** on a folder selects every track in it and its sub-folders, here
  and in LUNA, ready for LUNA's own commands. To make groups automatically, see "Groups and name cleanup".
- **Sort** moves every track marked in yellow; **Sort selected** only the selection. All the
  moves and recolors are one undo step; any folder it had to create is its own step before that.

## LUNA's detection

Each track's category comes from, first match wins:

1. **Saved**: a category you picked (or a sort recorded).
2. **A clear name**: a track name with an instrument word ("Kick", "Strings", "synth 2").
   Clear names win over LUNA because LUNA can be confidently wrong on clearly named stems
   (in testing: synth and string stab → Vocal, strings → Keys).
3. **LUNA's label** for the track, else **LUNA's analysis of the file** at or above the
   confidence set in Settings (50% by default). LUNA's 14 labels map to categories: Bass,
   Drums, Acoustic/Electric Guitar and Guitar, Organ, Acoustic/Electric Piano and Keys, Strings,
   Synths, Vocal. Misc and Undefined fall through.
4. **A learned LUNA color.**
5. **A descriptor-only name** ("Acoustic", "Stab", "Amp").

LUNA's label also picks a sub-folder: a track LUNA heard as "Acoustic Guitar" goes to a
`Guitars/Acoustic` rule's folder whatever it's named. A label Session Prep doesn't know appears
under Settings > Troubleshooting with a category to pick.

**Auto-sort new tracks** sorts a new track once LUNA is done with it: when every file it uses
has been analyzed or LUNA labels it (and, with *Also count a color change as detection*, when
LUNA recolors it). It then waits until nothing has changed for a few seconds (3 by default),
or 20 seconds at most. The header shows "Waiting for LUNA: 3 of 8 new tracks detected"
meanwhile, and it never sorts during playback. Only tracks that arrive while the window is open
are auto-sorted; tracks already in the session are left for you.

**Show LUNA's instrument labels** and **Inspect selected tracks** (Settings > Troubleshooting)
show what LUNA's detection and analysis hold for each track, as text to copy.

## Groups and name cleanup

- **A group per folder** (Settings > Groups and names, and a New Mix option): after a sort,
  each folder that got tracks gets a LUNA group of the same name with those tracks (mix and
  edit by default; pick the attributes in Settings). A group already named like the folder
  gets the new tracks added.
- **Clean up names…** on the Tracks tab lists every change before it happens: track numbers,
  bounce words (bounce, stem, export, print…), "120bpm", the song and artist (filled in for a
  session New Mix made),
  and all-caps or all-lower names put in title case (BGV, DBL, OH and the like stay in capitals).
  Untick any you want to keep, then Rename. It works on the selected tracks, or all of them.
  Imported stems are cleaned up automatically (one switch in Settings and on New Mix), also
  stems you bring in with LUNA's own import or a drag onto the timeline, when auto-sort sorts
  them. New Mix
  saves the song and artist in the session, so stems you import later are cleaned the same way.
  Each rename is its own undo step.

## Song tempo and key

The **Song** bar at the top of the Tracks tab estimates the song's tempo and key from LUNA's
analysis of your stems. Its summary shows even while it's closed, for example "100 BPM · C major or A minor".

- **Tempo** comes mostly from the drums and percussion, which LUNA gets right. Bass and other
  stems only help. Sustained stems give a fixed 38/43/57 BPM whatever the song, and those
  guesses are ignored (struck through in the table). Use ½× and 2× if it picked half or double time.
  With no drums, the tempo is marked uncertain.
- **Key**: LUNA doesn't find keys on import. **Detect key** runs LUNA's Detect Chords on up to
  three harmonic stems, in this order: bass, keys, guitars, synths, then strings, and estimates the key from the chords, weighted by
  how long each one plays. Detect Chords writes LUNA's chord ruler. Session Prep puts the ruler back
  as it was unless Settings > Song says to keep the chords. Relative keys (C major and A minor)
  share their notes; when they're close, both are offered.
- **Apply** sets the session's tempo and key. Stems keep their own speed and stay where they are in
  time: a stem LUNA would stretch to the new tempo is put back at its real length (one undo step
  per stem). A clip you stretched yourself follows the new tempo, and Apply says so. The tempo is only set in a
  session with one tempo; a tempo map with changes is left alone. The tempo and the key are
  separate undo steps.
- **After a sort** (Settings > Song: Ask, Always or Never; Ask by default): when the stems'
  tempo or key differs from the session's, a pop-up asks "Set the session's tempo and key?"
  with the Song bar's controls in it: ½× and 2×, the other keys, Detect key, and Apply (both,
  tempo only or key only). Not now won't ask again for the same answer. Always sets them
  without asking, once (running Detect key first if no stem has chords, and skipping an
  uncertain tempo). New Mix's "estimate, then let me check" opens the same pop-up when it's done.

## Presets

A preset is an ordered list of rules. Each rule has up to three conditions and a destination:

| Condition | Matches when |
| --- | --- |
| Category | the track is that instrument |
| Name has any of | the name contains any of the comma-separated keywords, at the start of a word ("harm" finds "Harmony 2", "adlib" finds "Ad Lib") |
| Color | the track is exactly that color |

Every condition a rule sets must hold. When several rules match a track, **the deepest
destination wins** (Vocals + `bgv` → `Vocals/BGVs` beats Vocals → `Vocals`, wherever they sit
in the list), then the rule with more conditions, then the higher one. A preset can switch to
*the highest rule wins* instead.
Destinations are folder paths (`Vocals/BGVs`, `Music/Drums/Kick`); a single name with no `/`
also finds that folder nested anywhere, as long as only one folder has that name.

### From a template

1. Open your template and click **Presets → Build from this session's folders**. Folders named
   for a part ("BGVs", "Harmonies", "Adlibs", "Doubles", "Lead", "Kick", "OH", ...) get a
   category plus keywords; folders like "Drums" or "Vocals" get a category. Folders it can't
   read ("Music", "Print") are listed so you can add rules by hand. With vocal sub-folders
   but no plain "Vocals" folder, vocals whose names say nothing more ("Vocal 1") go to the
   Lead folder.
2. Check the rules, then **save the template**. The preset name is stored in the session, so
   every session made from the template opens with that preset picked.

Template presets only use folders that exist, so the plugins and sends on them stay in use,
and tracks take your template's folder colors. The **Default** preset creates its folders
(Drums, Bass, ... and Vocals/BGVs, Harmonies, Adlibs, Doubles, each with its own shade).

**Export / import** shows every preset (and the learned colors) as JSON for another computer.

## Learned colors

**Learn colors** maps each color LUNA uses to an instrument, from the tracks LUNA labeled
(else from tracks whose names make it obvious). A color shared by different instruments (often LUNA's color for tracks it didn't
recognize) is skipped. Changing a track's category also teaches its color, but only when no
other track wearing that color looks like a different instrument. Tracks the add-on has
recolored are never learned from.

**Routing note:** LUNA reroutes a moved track's main output to the folder it lands in
(summing) or to the master (container). On new imports that's what you want; check custom
routing after sorting.

## Settings

Everything that isn't a per-session action lives on the **Settings** tab: sorting and color
behavior, selection sync, new folder type, the auto-sort wait and LUNA's detection, import
route and placement, the stereo and mono rules, groups and names, the Song options, learned
colors, and Troubleshooting (LUNA's instrument labels, and an inspector for the selected tracks
and their clips). Settings and presets are saved in LUNA's preferences, so an update or
reinstall of the Add On doesn't lose them.

## Develop

```sh
npm install   # devDependency expects the SDK cloned at ../sdk/luna-builder-sdk; edit package.json if not
npm test      # runs against Luna.MockEngine, no LUNA needed
npx ua-builder serve   # http://localhost:8790/?engine=mock to try it without LUNA
```

`logic.js` holds classification, rules, grouping, colors, groups, name cleanup and the
detection wait; `analysis.js` reads LUNA's file analysis; `song.js` estimates tempo and key and
`song-session.js` applies them; `newmix.js` runs New Mix; `prefs.js` keeps settings;
`stems.js` reads, analyzes, converts and writes audio; `importer.js` brings stems into LUNA.
None of them touch the DOM. `main.js` is the window, `index.html` its layout and `style.css` its look,
built on the list-window tokens of UA's [LUNA UI kit](https://github.com/uaudio-labs/luna-ui-kit)
(copied unchanged into `vendor/ui-kit/`).

The importer's tempo-aware clip placement follows the approach in Audioplanet's
[Import/Export](https://github.com/audioplanet/luna-import-export) add-on (MIT), and its
deepest-folder-wins rule order was their idea too.

Tests: `npm test` runs 261 tests against the SDK's mock LUNA engine. `npm run pack` makes the
`.lunaaddon` with only the files the Add On runs on. How it was built, what was measured in real
LUNA and the decisions along the way are in [CLAUDE.md](CLAUDE.md); the plan for 0.5 is
[docs/AUTO-SORT-0.5-SPEC.md](docs/AUTO-SORT-0.5-SPEC.md).

## License

MIT, see [LICENSE](LICENSE). `vendor/luna.global.js` is Universal Audio's LUNA Builder SDK under
the Apache License 2.0 (see [vendor/](vendor/)), and so is
`vendor/ui-kit/luna-list-tokens.css`, from UA's LUNA UI kit. LUNA is a trademark of Universal Audio, Inc.;
this Add On is not made or endorsed by Universal Audio.
