// Session Prep: settings, presets, learned colors and instrument-map overrides kept in LUNA's
// preferences (`luna.preferences.context`), which survive an update of the Add On. Web storage
// is kept per install and an update can start with none (SDK 3.1.2 Beta 4 release notes), so it
// is now only a cache for the moment before LUNA answers, plus a one-time migration source.
// No DOM: web storage is passed in, so tests can hand it a stand-in.

(() => {
  const CONTEXT = 'com.ahlstromaudio.auto_sort';
  const LEGACY_KEY = 'autosort.v2';
  const BACKUP_KEY = 'autosort.v2.backup';
  // Each big part is its own preference; everything else rides in `settings`.
  const PARTS = ['presets', 'colorMap', 'instrumentMap'];
  const SCHEMA = 1;

  /** Split a settings object into the preference values it's stored as. */
  function split(settings) {
    const rest = { ...settings };
    const out = {};
    for (const k of PARTS) {
      out[k] = rest[k] ?? null;
      delete rest[k];
    }
    out.settings = { ...rest, schema: SCHEMA };
    return out;
  }

  /** Put stored preference values back together. `null` when nothing was stored. */
  function join(parts) {
    if (!parts || Object.values(parts).every((v) => v == null)) return null;
    const s = { ...(parts.settings ?? {}) };
    delete s.schema;
    for (const k of PARTS) if (parts[k] != null) s[k] = parts[k];
    return s;
  }

  const context = (luna) => luna.preferences.context(CONTEXT);

  async function readParts(ctx) {
    const parts = {};
    for (const k of ['settings', ...PARTS]) parts[k] = (await ctx.get(k)) ?? null;
    return parts;
  }

  /**
   * Settings from LUNA's preferences. When there are none yet and web storage holds the 0.4
   * settings (`autosort.v2`), copy them into preferences once and keep the original under
   * `autosort.v2.backup`.
   * @returns {{ settings: object|null, source: 'preferences'|'migrated'|'none' }}
   */
  async function load(luna, { storage = null } = {}) {
    const ctx = context(luna);
    const found = join(await readParts(ctx));
    if (found) return { settings: found, source: 'preferences' };
    let raw = null;
    try {
      raw = storage?.getItem(LEGACY_KEY) ?? null;
    } catch {
      raw = null;
    }
    if (!raw) return { settings: null, source: 'none' };
    let legacy;
    try {
      legacy = JSON.parse(raw);
    } catch {
      return { settings: null, source: 'none' };
    }
    if (!legacy || typeof legacy !== 'object') return { settings: null, source: 'none' };
    await save(luna, legacy);
    try {
      storage.setItem(BACKUP_KEY, raw);
    } catch {
      /* the migrated copy is in preferences; the backup is a courtesy */
    }
    return { settings: legacy, source: 'migrated' };
  }

  /** Write every part. LUNA writes each preference to disk at once. */
  async function save(luna, settings) {
    const ctx = context(luna);
    const parts = split(settings);
    for (const [k, v] of Object.entries(parts)) await ctx.set(k, v);
  }

  /**
   * A saver that coalesces bursts of changes (a slider, a run of checkbox clicks) into one
   * write `delayMs` after the last, and never runs two writes at once.
   */
  function createSaver(luna, { delayMs = 400, onError = () => {} } = {}) {
    let timer = null;
    let pending = null;
    let running = null;
    const flush = async () => {
      clearTimeout(timer);
      timer = null;
      if (running) await running.catch(() => {});
      if (!pending) return;
      const s = pending;
      pending = null;
      running = save(luna, s).catch((e) => onError(e));
      await running;
      running = null;
    };
    return {
      schedule(settings) {
        pending = JSON.parse(JSON.stringify(settings));
        clearTimeout(timer);
        timer = setTimeout(flush, delayMs);
      },
      flush,
    };
  }

  globalThis.AddOnPrefs = { CONTEXT, LEGACY_KEY, BACKUP_KEY, split, join, load, save, createSaver };
})();
