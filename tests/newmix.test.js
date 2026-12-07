// New Mix: name patterns, the template list, the missing-stem check, and the run of steps
// against Luna.MockEngine (with main.js's import and sort stood in by the real modules).
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../logic.js');
await import('../stems.js');
await import('../importer.js');
await import('../newmix.js');
const N = globalThis.NewMix;
const AL = globalThis.AddOnLogic;
const S = globalThis.StemLogic;
const I = globalThis.StemImport;

describe('names', () => {
  it('fills the pattern and drops separators around empty parts', () => {
    const p = N.DEFAULT_PATTERN;
    expect(N.formatName(p, { artist: 'Maris', song: 'Lights', version: 'Mix' })).toBe('Maris - Lights (Mix)');
    expect(N.formatName(p, { song: 'Lights', version: 'Mix' })).toBe('Lights (Mix)');
    expect(N.formatName(p, { artist: 'Maris', song: 'Lights' })).toBe('Maris - Lights');
    expect(N.formatName('{song} [{version}] - {artist}', { song: 'Lights' })).toBe('Lights');
    expect(N.formatName(p, { artist: 'AC/DC', song: 'What?', version: 'Mix 2' })).toBe('AC-DC - What- (Mix 2)');
    expect(N.formatName(p, {})).toBe('');
  });
});

describe('templates', () => {
  const rows = [
    { uid: 'b', name: 'Big Mix', tags: [] },
    { uid: 'a', name: 'Album Mix', tags: ['auto-sort'] },
    { uid: 'c', name: 'Clean', tags: [] },
  ];
  it("puts Session Prep's templates first and marks the default", () => {
    const s = N.sortTemplates(rows, { defaultUid: 'c' });
    expect(s.map((t) => [t.uid, t.tagged, t.isDefault])).toEqual([['a', true, false], ['b', false, false], ['c', false, true]]);
    expect(N.pickTemplate(s, 'c').uid).toBe('c');
    expect(N.pickTemplate(s, null).uid).toBe('a'); // the only tagged one
    expect(N.pickTemplate(N.sortTemplates(rows.map((r) => ({ ...r, tags: [] }))), null).uid).toBe('a'); // else the first
  });
});

describe('presets attached to templates', () => {
  it('gives a template its preset only while that preset exists', () => {
    const by = { t1: 'Mix', t2: 'Gone' };
    expect(N.attachedPreset(by, 't1', ['Mix', 'Default'])).toBe('Mix');
    expect(N.attachedPreset(by, 't2', ['Mix', 'Default'])).toBe(null);
    expect(N.attachedPreset(by, 't3', ['Mix'])).toBe(null);
    expect(N.attachedPreset(undefined, 't1', ['Mix'])).toBe(null);
  });
  it('follows a rename and drops a deleted preset', () => {
    const by = { t1: 'Mix', t2: 'Other', t3: 'Mix' };
    expect(N.renameAttached(by, 'Mix', 'Mix 2')).toEqual({ t1: 'Mix 2', t2: 'Other', t3: 'Mix 2' });
    expect(N.renameAttached(by, 'Mix', null)).toEqual({ t2: 'Other' });
  });
});

describe('missing-stem check', () => {
  it('lists the innermost template folders that got no tracks', async () => {
    await import('./fixtures/template.js');
    const engine = new Luna.MockEngine();
    globalThis.LunaMockSetup(engine);
    await engine.settled();
    const luna = await Luna.connect({ port_: engine.port() });
    const session = await luna.session();
    await session.ready();
    await session.buses.load();
    const leaves = N.leafFolders(session);
    expect([...leaves].sort()).toEqual(['f2', 'f3', 'f5', 'f6', 'f7', 'f8']);
    expect(N.emptyFolders(session, leaves)).toContain('Music/Bass');
    engine.moveToFolder('tpl', ['Bass DI'], 'f3');
    await engine.settled();
    await luna.settled();
    expect(N.emptyFolders(session, leaves)).not.toContain('Music/Bass');
    expect(N.emptyFolders(session, leaves)).toContain('Music/Drums');
  });
});

// ---- The run ---------------------------------------------------------------------------------

const SR = 48000;
const sine = (f) => Float32Array.from({ length: SR }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / SR));
const wav = (data) => S.encodeWav({ sampleRate: SR, channels: data.length, bits: 24, float: false, frames: SR, data });
const FILES = { '/stems/Kick.wav': wav([sine(60)]), '/stems/Bass.wav': wav([sine(55)]), '/stems/Lead Vox.wav': wav([sine(440)]), '/stems/Zither.wav': wav([sine(880)]) };
const read = async (p) => FILES[p];

async function lunaWithTemplate() {
  const engine = new Luna.MockEngine();
  engine.addSession('old', { name: 'Old Song', tracks: ['t1'] });
  engine.addPackage('tplMix', { name: 'My Mix Template', template: true });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  await luna.sessions.ready();
  return { engine, luna };
}

// What main.js does for these steps, with the real modules.
function hooksFor(engine, { song = null } = {}) {
  const calls = [];
  return {
    calls,
    async bind(session) {
      calls.push('bind');
      // The mock copies a template's tracks but not its folders: add the template's folders here.
      for (const [id, name] of [['fDrums', 'Drums'], ['fBass', 'Bass'], ['fVox', 'Vocals'], ['fKeys', 'Keys']]) {
        engine.addBus(session.uid, id, { name, busType: 'aux', stemFormat: 'stereo' });
        engine.setValue(`/sessions/${session.uid}/buses/${id}`, 'folder_mode', 'summing');
      }
      await engine.settled();
      await session.buses.load();
    },
    async importStems(session) {
      const items = await I.analyze(Object.keys(FILES), { read });
      const { tracks, failed } = await I.run(session, items, { method: 'direct', read, startTick: 0 });
      return { ids: tracks.map((t) => t.trackId), failed: failed.map((f) => ({ name: f.item.name, error: f.error.message })) };
    },
    async waitDetected() {
      calls.push('detect');
    },
    async sort(session, ids) {
      const preset = AL.normalizePreset({ name: 'T', createMissing: false, rules: [{ category: 'drums', dest: 'Drums' }, { category: 'bass', dest: 'Bass' }, { category: 'vocals', dest: 'Vocals' }, { category: 'keys', dest: 'Keys' }] });
      const plan = AL.plan(session, preset, {}).filter((r) => ids.includes(r.id));
      const { moved } = await AL.apply(session, plan, {});
      const done = new Set(plan.map((r) => r.id));
      return { moved, unsorted: ids.filter((id) => !done.has(id)).map((id) => session.tracks.byId(id).name.value) };
    },
    async song(session, mode) {
      calls.push(`song:${mode}`);
      return song;
    },
  };
}

describe('run', () => {
  it('makes the session from the template, imports, sorts, saves, and reports empty folders', async () => {
    const { engine, luna } = await lunaWithTemplate();
    const hooks = hooksFor(engine, { song: { tempo: 90, key: 'G minor', note: 'Set 90 BPM and G minor.' } });
    const seen = [];
    const r = await N.run(luna, { templateUid: 'tplMix', name: 'Maris - Lights (Mix)', saveOpen: true, saveWhenDone: true, song: 'always' }, { ...hooks, onStep: (s) => seen.push(s.map((x) => x.status).join(',')) });
    await engine.settled();
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done']);
    expect(r.session.name.value).toBe('Maris - Lights (Mix)');
    expect(luna.sessions.focusedUid.value).toBe(r.session.uid);
    expect(r.report).toMatchObject({ imported: 4, sorted: 3, unsorted: ['Zither'], emptyFolders: ['Keys'], song: { tempo: 90 } });
    expect(hooks.calls).toEqual(['bind', 'detect', 'song:always']);
    // The open session was saved before, and the new one after.
    const saves = engine.requests.filter((q) => q.path.endsWith('save_session')).map((q) => q.data.session_uid);
    expect(saves).toEqual(['old', r.session.uid]);
    expect(N.summary(r)).toContain('Template folders with no stems: Keys.');
    expect(N.summary({ ...r, report: { ...r.report, silent: [{ name: 'Vox FX', trackId: 't1' }] } })).toContain('No audio in this stem (imported anyway): Vox FX.');
    // Steps were reported as they ran.
    expect(seen[0]).toMatch(/^pending/);
    expect(seen[1]).toMatch(/^running/);
  }, 30000);

  it('skips what the options turn off', async () => {
    const { engine, luna } = await lunaWithTemplate();
    const hooks = hooksFor(engine);
    const r = await N.run(luna, { templateUid: 'tplMix', name: 'Quick', saveOpen: false, saveWhenDone: false, song: 'never' }, hooks);
    expect(r.ok).toBe(true);
    expect(r.steps.filter((s) => s.status === 'skipped').map((s) => s.id)).toEqual(['saveOpen', 'song', 'save']);
    expect(engine.requests.some((q) => q.path.endsWith('save_session'))).toBe(false);
  }, 30000);

  it('stops at a failed step and leaves the rest undone', async () => {
    const { engine, luna } = await lunaWithTemplate();
    const hooks = hooksFor(engine);
    const r = await N.run(luna, { templateUid: 'nope', name: 'X', saveOpen: false, saveWhenDone: true, song: 'always' }, hooks);
    expect(r.ok).toBe(false);
    expect(r.failedStep).toBe('create');
    expect(r.steps.find((s) => s.id === 'create').status).toBe('failed');
    expect(r.steps.filter((s) => s.status === 'pending').map((s) => s.id)).toEqual(['bind', 'import', 'detect', 'sort', 'song', 'save']);
    expect(hooks.calls).toEqual([]);
    expect(N.summary(r)).toMatch(/^Stopped at "Create the session from the template"/);
  }, 30000);

  it("waits out a load that LUNA answers after the request's 10 s", async () => {
    const { engine, luna } = await lunaWithTemplate();
    // LUNA answers load_session only once loaded; a big template outlasts the request timeout.
    const real = luna.sessions.loadSession.bind(luna.sessions);
    luna.sessions.loadSession = async (uid) => {
      real(uid).catch(() => {});
      throw new Luna.RequestTimeout('post', '/sessions/load_session', 10000);
    };
    const r = await N.run(luna, { templateUid: 'tplMix', name: 'Slow', saveOpen: false, saveWhenDone: false, song: 'never' }, hooksFor(engine));
    expect(r.error).toBeUndefined();
    expect(r.session.loaded.value).toBe(true);
    expect(engine.requests.filter((q) => q.path.endsWith('new_session_from_template'))).toHaveLength(1);
  }, 30000);

  it('sees a load whose push never arrived (a cold start from LUNA\'s home screen)', async () => {
    const { engine, luna } = await lunaWithTemplate();
    // Seen 2026-12-03: with no session open first, the session loaded but the SDK's copy of
    // `loaded` never changed, so the wait ran out. Stand in for the missed push: the request
    // times out, and the session object Session Prep is handed keeps reading false.
    const real = luna.sessions.loadSession.bind(luna.sessions);
    luna.sessions.loadSession = async (uid) => {
      await real(uid).catch(() => {});
      throw new Luna.RequestTimeout('post', '/sessions/load_session', 10000);
    };
    const byId = luna.sessions.items.byId.bind(luna.sessions.items);
    let stale = true;
    luna.sessions.items.byId = (uid) => {
      const s = byId(uid);
      if (!s || !stale) return s;
      return new Proxy(s, { get: (t, k) => (k === 'loaded' ? { value: false } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    };
    const loaded = await N.loadSession(luna, (await N.createSession(luna, { templateUid: 'tplMix', name: 'Cold' })), { timeoutMs: 3000, pollMs: 100 });
    stale = false;
    expect(loaded).toBeTruthy();
    expect(engine.requests.filter((q) => q.path.endsWith('new_session_from_template'))).toHaveLength(1);
  }, 30000);

  it('waits out a session read LUNA answers late, and a retry is a fresh read', async () => {
    const { engine, luna } = await lunaWithTemplate();
    // Seen 2026-12-03: right after a big template loaded, "get /sessions/<uid> did not answer
    // within 10000 ms" stopped the bind step, and Continue failed the same way at once, because
    // the SDK hands back a failed ready() on every later call.
    engine.addSession('big', { name: 'Big', tracks: ['kick'] });
    await engine.settled();
    await luna.sessions.items.reload?.();
    const session = luna.sessions.items.byId('big') ?? (await luna.sessions.loadSession('big'));
    const store = session.client.store;
    const realLoad = store.load.bind(store);
    let slow = 2;
    store.load = (path, opts) => {
      if (path === '/sessions/big' && slow-- > 0) return Promise.reject(new Luna.RequestTimeout('get', path, 10000));
      return realLoad(path, opts);
    };
    const waits = [];
    await N.readySession(session, { timeoutMs: 5000, pauseMs: 50, onWait: (n) => waits.push(n) });
    expect(waits).toEqual([1, 2]);
    expect(session.tracks.items.length).toBeGreaterThan(0);
    // Anything other than a timeout still fails at once.
    const other = luna.sessions.items.byId('big');
    other.readyPromise = Promise.reject(new Error('boom'));
    other.readyPromise.catch(() => {});
    await expect(N.readySession(other, { timeoutMs: 1000, pauseMs: 10 })).rejects.toThrow('boom');
  }, 30000);

  it('Continue after a failed create loads the copy already made instead of making another', async () => {
    const { engine, luna } = await lunaWithTemplate();
    const real = luna.sessions.loadSession.bind(luna.sessions);
    luna.sessions.loadSession = async () => {
      throw new Luna.RequestTimeout('post', '/sessions/load_session', 10000);
    };
    const spec = { templateUid: 'tplMix', name: 'Retry', saveOpen: true, saveWhenDone: false, song: 'never', createTimeoutMs: 1500 };
    const first = await N.run(luna, spec, hooksFor(engine));
    expect(first.failedStep).toBe('create');
    expect(first.state.sessionUid).toBeTruthy();
    luna.sessions.loadSession = real;
    const second = await N.run(luna, { ...spec, resume: first }, hooksFor(engine));
    expect(second.error).toBeUndefined();
    expect(second.session.uid).toBe(first.state.sessionUid);
    expect(engine.requests.filter((q) => q.path.endsWith('new_session_from_template'))).toHaveLength(1);
    // The open session was saved once, in the first run.
    expect(engine.requests.filter((q) => q.path.endsWith('save_session'))).toHaveLength(1);
  }, 30000);

  it('Continue after a later failure picks up at that step', async () => {
    const { engine, luna } = await lunaWithTemplate();
    const hooks = hooksFor(engine);
    const realImport = hooks.importStems;
    let fail = true;
    hooks.importStems = async (s) => {
      if (fail) throw new Error('disk went away');
      return realImport(s);
    };
    const spec = { templateUid: 'tplMix', name: 'Later', saveOpen: false, saveWhenDone: true, song: 'never' };
    const first = await N.run(luna, spec, hooks);
    expect(first.failedStep).toBe('import');
    fail = false;
    const second = await N.run(luna, { ...spec, resume: first }, hooks);
    expect(second.ok).toBe(true);
    expect(hooks.calls.filter((c) => c === 'bind')).toHaveLength(1); // bind wasn't run again
    expect(second.report.imported).toBe(4);
    expect(engine.requests.filter((q) => q.path.endsWith('new_session_from_template'))).toHaveLength(1);
  }, 30000);
});

describe('report', () => {
  it('groups failed stems by reason and says where to retry them', () => {
    const why = "LUNA couldn't copy the file into the session folder (LUNA: uasrv.filesystem_error)";
    const text = N.summary({ ok: true, steps: [], report: { imported: 2, sorted: 2, unsorted: [], emptyFolders: [], song: null, failed: [{ name: 'Vox 1', error: why, item: {} }, { name: 'Vox 2', error: why, item: {} }] } });
    expect(text).toContain(`2 stems didn't import. ${why}: Vox 1, Vox 2.`);
    expect(text).toContain('still listed on the Import tab');
  });

  it("explains a save LUNA refused", async () => {
    const { engine, luna } = await lunaWithTemplate();
    const r = await N.run(luna, { templateUid: 'tplMix', name: 'NoSave', saveOpen: false, saveWhenDone: true, song: 'never' }, {
      ...hooksFor(engine),
      sort: async () => ({ moved: 0, unsorted: [] }),
    });
    expect(r.ok).toBe(true);
    r.session.save = () => Promise.reject(Object.assign(new Error('post save_session: uasrv.invalid_property'), { code: 'uasrv.invalid_property' }));
    const again = await N.run(luna, { templateUid: 'tplMix', name: 'NoSave', saveOpen: false, saveWhenDone: true, song: 'never', resume: { ...r, ok: false, steps: r.steps.map((x) => (x.id === 'save' ? { ...x, status: 'failed' } : x)) } }, hooksFor(engine));
    expect(again.failedStep).toBe('save');
    expect(again.error).toMatch(/refused to save.*File > Save/);
  }, 30000);
});
