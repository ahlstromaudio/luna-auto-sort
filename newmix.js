// Session Prep: New Mix. A new session from a mix template, with stems imported, sorted, and the
// song's tempo and key set, as one run of steps. No DOM.
//
// The run drives LUNA for the session itself (save the open one, create from the template,
// focus it, save the new one). The work Session Prep already does elsewhere (import, waiting for
// LUNA's detection, sorting, tempo and key) comes in as `hooks` from main.js, so New Mix and
// the other tabs behave the same.

(() => {
  const TAG = 'auto-sort';
  const DEFAULT_PATTERN = '{artist} - {song} ({version})';

  /**
   * A session name from a pattern: "{artist} - {song} ({version})". Empty parts take their
   * separators with them ("Song (Mix)" without an artist), and characters a file name can't
   * hold are replaced.
   */
  function formatName(pattern, parts) {
    const p = String(pattern || DEFAULT_PATTERN);
    const val = (k) => String(parts?.[k] ?? '').trim();
    let s = p.replace(/\{(\w+)\}/g, (_, k) => (val(k) ? `\u0000${val(k)}\u0001` : '\u0002'));
    // Drop brackets around nothing, then separators next to a missing part.
    s = s.replace(/[([{]\s*\u0002\s*[)\]}]/g, '\u0002');
    s = s.replace(/\s*[-–—_|:·,]+\s*\u0002/g, '\u0002').replace(/\u0002\s*[-–—_|:·,]+\s*/g, '\u0002');
    s = s.replace(/\u0002/g, '').replace(/[\u0000\u0001]/g, '');
    s = s.replace(/[/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
    return s;
  }

  /**
   * Templates for the picker: Session Prep's (tagged `auto-sort`) first, then the rest, each by
   * name. The default (starred) one is marked. Rows are `workspace.templates()` rows.
   */
  function sortTemplates(rows, { defaultUid = null } = {}) {
    return [...(rows ?? [])]
      .map((r) => ({ ...r, tagged: (r.tags ?? []).includes(TAG), isDefault: !!defaultUid && r.uid === defaultUid }))
      .sort((a, b) => Number(b.tagged) - Number(a.tagged) || a.name.localeCompare(b.name));
  }

  /** The template to preselect: the starred one, else the only tagged one, else the first. */
  function pickTemplate(sorted, defaultUid) {
    return sorted.find((t) => t.uid === defaultUid) ?? (sorted.filter((t) => t.tagged).length === 1 ? sorted.find((t) => t.tagged) : null) ?? sorted[0] ?? null;
  }

  /** The preset attached to a template, if it still exists (`names`: the presets' names). */
  function attachedPreset(byTemplate, uid, names) {
    const name = uid ? byTemplate?.[uid] : null;
    return name && names.includes(name) ? name : null;
  }

  /** `byTemplate` with every template attached to preset `from` moved to `to` (null: detached). */
  function renameAttached(byTemplate, from, to) {
    const out = {};
    for (const [uid, name] of Object.entries(byTemplate ?? {})) {
      if (name !== from) out[uid] = name;
      else if (to) out[uid] = to;
    }
    return out;
  }

  /**
   * The session's innermost folders (none inside them), where stems are meant to land, as
   * folder ids. Ids, not paths: right after a session loads its folders' names may not be read
   * yet, and the check runs later.
   */
  function leafFolders(session) {
    const folders = session.folders;
    const parents = new Set(folders.map((f) => f.folderUid.value).filter(Boolean));
    return folders.filter((f) => !parents.has(f.id)).map((f) => f.id);
  }

  /** Of the folders `ids` (taken before the import), the paths of those holding no track now. The missing-stem check. */
  function emptyFolders(session, ids) {
    const inside = (folderUid, id) => {
      for (let guard = 0; folderUid && guard < 32; guard++) {
        if (folderUid === id) return true;
        folderUid = session.buses.byId(folderUid)?.folderUid.value;
      }
      return false;
    };
    return ids
      .filter((id) => session.buses.byId(id) && !session.tracks.items.some((t) => inside(t.folderUid.value, id)))
      .map((id) => AddOnLogic.pathOf(session, id));
  }

  const STEPS = [
    ['saveOpen', 'Save the open session'],
    ['create', 'Create the session from the template'],
    ['bind', 'Open it in Session Prep'],
    ['import', 'Import stems'],
    ['detect', "Wait for LUNA's analysis"],
    ['sort', 'Sort into folders'],
    ['song', 'Tempo and key'],
    ['save', 'Save the new session'],
  ];

  const hex32 = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const isTimeout = (e) => e?.name === 'RequestTimeout' || (typeof Luna !== 'undefined' && Luna.RequestTimeout && e instanceof Luna.RequestTimeout) || /did not answer within/.test(e?.message ?? '');

  /**
   * Copy the template into a new session under a session uid chosen here, so a slow load
   * can't lose track of it. -> the session uid.
   */
  async function createSession(luna, { templateUid, name, directoryPath }) {
    const uid = hex32();
    const payload = { name, session_uid: uid, session_package_uid: String(templateUid).replaceAll('-', ''), read_only: false };
    if (directoryPath) payload.path = directoryPath;
    const reply = await luna.raw.post('/sessions/new_session_from_template', payload);
    return reply?.session_uid || uid;
  }

  /**
   * Load a session made by `createSession` and resolve to it. LUNA answers `load_session` only
   * once the session has loaded, and a full mix template can take longer than a request may
   * wait (10 s; measured 2026-12-03). So a timeout there isn't a failure: wait for the session's
   * `loaded` instead, up to `timeoutMs`.
   *
   * `loaded` is asked of LUNA on every poll. The SDK's copy changes only when LUNA pushes the
   * change, and that push can be missed (the SDK says so). Seen 2026-12-03: started from LUNA's
   * home screen with no session open, the session loaded but the wait ran its full 3 minutes.
   * With a session open, closing it re-read the list, which hid the problem.
   */
  async function loadSession(luna, uid, { timeoutMs = 180000, pollMs = 1000 } = {}) {
    try {
      return await luna.sessions.loadSession(uid, timeoutMs);
    } catch (e) {
      if (!isTimeout(e)) throw e;
    }
    const until = Date.now() + timeoutMs;
    let seen = false;
    while (Date.now() < until) {
      const now = await isLoaded(luna, uid);
      if (now !== null) seen = true;
      if (now === true) {
        await luna.sessions.items.reload?.().catch(() => {});
        const s = luna.sessions.items.byId(uid);
        if (s) {
          await s.ready().catch(() => {});
          // Bring the SDK's own copy of the flag up to date too.
          await s.reload?.({ children: false, commands: false }).catch(() => {});
          return s;
        }
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(
      seen
        ? `LUNA opened the new session but it didn't finish loading within ${Math.round(timeoutMs / 1000)} s`
        : `LUNA never listed the new session (waited ${Math.round(timeoutMs / 1000)} s)`,
    );
  }

  /**
   * `session.ready()` that waits out a busy LUNA. It reads the whole session (tracks, buses,
   * plugins) in one request; right after a big template loads, LUNA can take longer than a
   * request may wait (seen 2026-12-03: "get /sessions/<uid> did not answer within 10000 ms").
   * The SDK keeps a failed ready() and hands it back on every later call, so a retry has to
   * forget it first. Gives up after `timeoutMs`.
   */
  async function readySession(session, { timeoutMs = 180000, pauseMs = 2000, onWait = () => {} } = {}) {
    const until = Date.now() + timeoutMs;
    for (let attempt = 1; ; attempt++) {
      try {
        await session.ready();
        return;
      } catch (e) {
        if (!isTimeout(e) || Date.now() + pauseMs >= until) throw e;
        onWait(attempt);
        // Forget the failed read (SDK internals: Session.readyPromise and its watch).
        try { session.watchRelease?.(); } catch { /* already released */ }
        session.readyPromise = undefined;
        session.watchRelease = undefined;
        await new Promise((r) => setTimeout(r, pauseMs));
      }
    }
  }

  /** LUNA's own answer to "is this session loaded?": true, false, or null when it isn't listed. */
  async function isLoaded(luna, uid) {
    try {
      const props = await luna.raw.get(`/sessions/${uid}`, { properties: true, children: false, commands: false });
      const v = (props?.properties ?? props)?.loaded; // { properties: { loaded: { value } } }
      const value = v && typeof v === 'object' && 'value' in v ? v.value : v;
      if (value === undefined) return null;
      return value === true;
    } catch {
      return null;
    }
  }

  /**
   * Run New Mix. Stops at the first failed step and leaves everything done so far in place
   * (no deletes, no rollback). Pass a stopped run's result as `spec.resume` to carry on from the
   * step that failed: steps already done are not run again, and the session already made is
   * reused rather than a second one created.
   *
   * spec: { templateUid, name, directoryPath?, saveOpen (bool), saveWhenDone (bool),
   *         song: 'always' | 'ask' | 'never', createTimeoutMs?, resume? }
   * hooks (all async, all given the new session):
   *   bind(session)               resolves once the window shows it; may return a note
   *   importStems(session)        -> { ids, failed: [{ name, error }], silent?: [{ name, trackId }], rateOff?: { rate, tracks } }
   *   waitDetected(session, ids)
   *   sort(session, ids)          -> { moved, unsorted: [names] }
   *   song(session, mode)         -> { tempo?, key?, note? } (mode 'always' or 'ask')
   *   onStep(steps)               every time a step changes
   *
   * -> { ok, steps, session, state, report: { name, imported, failed, sorted, unsorted, emptyFolders, song }, error?, failedStep? }
   */
  async function run(luna, spec, hooks = {}) {
    const prev = spec.resume ?? null;
    const steps = STEPS.map(([id, label]) => {
      const p = prev?.steps.find((x) => x.id === id);
      return p && (p.status === 'done' || p.status === 'skipped') ? { ...p } : { id, label, status: 'pending', detail: '' };
    });
    const step = (id) => steps.find((s) => s.id === id);
    const tell = () => hooks.onStep?.(steps.map((s) => ({ ...s })));
    const report = prev ? { ...prev.report } : { name: spec.name, imported: 0, failed: [], sorted: 0, unsorted: [], emptyFolders: [], song: null };
    // What later steps need from earlier ones, kept for a resume.
    const state = { sessionUid: null, targets: [], ids: [], ...(prev?.state ?? {}) };
    let session = prev?.session ?? null;
    const go = async (id, fn, { skip = false } = {}) => {
      const s = step(id);
      if (s.status === 'done' || s.status === 'skipped') return; // done in the run being resumed
      if (skip) {
        s.status = 'skipped';
        tell();
        return;
      }
      s.status = 'running';
      s.detail = '';
      tell();
      try {
        const detail = await fn();
        s.status = 'done';
        if (typeof detail === 'string') s.detail = detail;
      } catch (e) {
        s.status = 'failed';
        s.detail = e?.message ?? String(e);
        tell();
        throw Object.assign(new Error(s.detail), { step: id });
      }
      tell();
    };
    tell();
    try {
      const open = luna.sessions.current();
      await go('saveOpen', async () => {
        await open.save();
        return `Saved "${open.name.value ?? open.uid}"`;
      }, { skip: !spec.saveOpen || !open });

      await go('create', async () => {
        const wait = spec.createTimeoutMs ?? 180000;
        const hold = await luna.gui.suppressProgress?.({ maxMs: wait }).catch(() => null);
        try {
          // A resumed run whose copy was already made only loads it.
          if (!state.sessionUid) state.sessionUid = await createSession(luna, spec);
          session = await loadSession(luna, state.sessionUid, { timeoutMs: wait });
        } finally {
          await hold?.release().catch(() => {});
        }
        if (luna.sessions.focusedUid.value !== session.uid) await luna.sessions.focusedUid.set(session.uid);
        // Show the session rather than LUNA's home screen while the rest runs.
        await luna.gui.setPage?.('timeline').catch(() => {});
        return `"${session.name.value ?? spec.name}"`;
      });
      if (!session && state.sessionUid) session = await loadSession(luna, state.sessionUid, { timeoutMs: 30000 });

      await go('bind', async () => {
        await readySession(session, { timeoutMs: spec.createTimeoutMs ?? 180000, onWait: (n) => hooks.onStatus?.(`LUNA is still busy with the new session (try ${n + 1})`) });
        await session.buses.load();
        const note = await hooks.bind?.(session);
        await session.buses.membersReady?.(); // folders listed but not yet read have no folder mode
        await session.tracks.membersReady?.();
        state.targets = leafFolders(session);
        const folders = state.targets.length ? `${state.targets.length} template folders` : 'The template has no folders; Session Prep makes them as it sorts';
        return typeof note === 'string' && note ? `${folders}. ${note}` : folders;
      });

      await go('import', async () => {
        const r = (await hooks.importStems?.(session)) ?? { ids: [], failed: [] };
        state.ids = r.ids ?? [];
        report.imported = state.ids.length;
        report.failed = r.failed ?? [];
        report.silent = r.silent ?? [];
        report.rateOff = r.rateOff ?? null;
        if (!state.ids.length) throw new Error(report.failed.length ? `No stem came in: ${report.failed[0].name} (${report.failed[0].error})` : 'No stems to import');
        return `${state.ids.length} stem${state.ids.length === 1 ? '' : 's'}${report.failed.length ? `, ${report.failed.length} failed` : ''}${report.silent.length ? `, ${report.silent.length} with no audio` : ''}`;
      });

      await go('detect', () => hooks.waitDetected?.(session, state.ids));

      await go('sort', async () => {
        const r = (await hooks.sort?.(session, state.ids)) ?? { moved: 0, unsorted: [] };
        report.sorted = r.moved ?? 0;
        report.unsorted = r.unsorted ?? [];
        // Moves rewrite the folders' members; read them again before looking inside.
        await session.buses.membersReady?.();
        await session.tracks.membersReady?.();
        report.emptyFolders = emptyFolders(session, state.targets);
        return `${report.sorted} sorted${report.unsorted.length ? `, ${report.unsorted.length} unsorted` : ''}`;
      });

      await go('song', async () => {
        report.song = (await hooks.song?.(session, spec.song)) ?? null;
        return report.song?.note ?? '';
      }, { skip: spec.song === 'never' });

      await go('save', async () => {
        try {
          await session.save();
        } catch (e) {
          throw new Error(globalThis.AddOnLogic?.explainError ? AddOnLogic.explainError(e, 'save') : e.message);
        }
      }, { skip: !spec.saveWhenDone });

      return { ok: true, steps, session, state, report };
    } catch (e) {
      return { ok: false, steps, session, state, report, error: e.message, failedStep: e.step };
    }
  }

  /** One-paragraph summary of a finished run, for the window. */
  function summary(result) {
    const r = result.report;
    const out = [];
    if (!result.ok) out.push(`Stopped at "${result.steps.find((s) => s.id === result.failedStep)?.label}": ${result.error}. Everything done before that is still in place; Continue picks up from this step.`);
    if (r.imported) out.push(`Imported ${r.imported} stem${r.imported === 1 ? '' : 's'} and sorted ${r.sorted}.`);
    if (r.unsorted.length) out.push(`Unsorted: ${r.unsorted.join(', ')}.`);
    if (r.failed.length) {
      // One line per reason, not the same error once per stem.
      const by = new Map();
      for (const f of r.failed) by.set(f.error, [...(by.get(f.error) ?? []), f.name]);
      const retry = r.failed.some((f) => f.item) ? ' They are still listed on the Import tab: free the space (or fix the file), then Import them into this session.' : '';
      out.push(`${r.failed.length} stem${r.failed.length === 1 ? '' : 's'} didn't import. ${[...by].map(([why, names]) => `${why}: ${names.join(', ')}.`).join(' ')}${retry}`);
    }
    if (r.silent?.length) out.push(`No audio in ${r.silent.length === 1 ? 'this stem' : `these ${r.silent.length} stems`} (imported anyway): ${r.silent.map((x) => x.name).join(', ')}.`);
    if (r.rateOff?.tracks?.length) out.push(`At another sample rate than the session's ${Math.round(r.rateOff.rate / 100) / 10} kHz: ${r.rateOff.tracks.map((x) => `${x.name} (${Math.round(x.rate / 100) / 10} kHz)`).join(', ')}.`);
    if (r.emptyFolders.length) out.push(`Template folders with no stems: ${r.emptyFolders.join(', ')}.`);
    if (r.song?.note) out.push(r.song.note);
    return out.join(' ');
  }

  globalThis.NewMix = { TAG, DEFAULT_PATTERN, formatName, sortTemplates, pickTemplate, attachedPreset, renameAttached, leafFolders, emptyFolders, STEPS, createSession, loadSession, readySession, run, summary };
})();
