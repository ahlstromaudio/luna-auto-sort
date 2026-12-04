// Settings in LUNA's preferences, and the one-time migration from web storage (0.4).
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../prefs.js');
const P = globalThis.AddOnPrefs;

function memoryStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

async function connected() {
  const engine = new Luna.MockEngine();
  const luna = await Luna.connect({ port_: engine.port() });
  return { engine, luna };
}

const SAMPLE = {
  auto: true,
  quietSec: 5,
  active: 'Mix Template',
  presets: [{ name: 'Mix Template', createMissing: false, order: 'deepest', rules: [{ category: 'vocals', dest: 'Vocals/Lead' }] }],
  colorMap: { 4294901760: 'drums' },
  instrumentMap: { 'electric guitar': { category: 'guitars', subtype: 'Electric' } },
};

describe('prefs', () => {
  it('split and join round-trip', () => {
    expect(P.join(P.split(SAMPLE))).toEqual(SAMPLE);
    expect(P.join({ settings: null, presets: null, colorMap: null, instrumentMap: null })).toBeNull();
  });

  it('saves to and loads from LUNA preferences', async () => {
    const { engine, luna } = await connected();
    await P.save(luna, SAMPLE);
    await engine.settled();
    expect(engine.value(`/preferences/${P.CONTEXT}`, 'presets')).toEqual(SAMPLE.presets);
    const { settings, source } = await P.load(luna, { storage: memoryStorage() });
    expect(source).toBe('preferences');
    expect(settings).toEqual(SAMPLE);
  });

  it('migrates 0.4 web storage once and keeps a backup', async () => {
    const { luna } = await connected();
    const raw = JSON.stringify(SAMPLE);
    const storage = memoryStorage({ [P.LEGACY_KEY]: raw });
    const first = await P.load(luna, { storage });
    expect(first.source).toBe('migrated');
    expect(first.settings).toEqual(SAMPLE);
    expect(storage.getItem(P.BACKUP_KEY)).toBe(raw);
    // Now preferences answer, even with different web storage.
    storage.setItem(P.LEGACY_KEY, JSON.stringify({ auto: false }));
    const second = await P.load(luna, { storage });
    expect(second.source).toBe('preferences');
    expect(second.settings.auto).toBe(true);
  });

  it('preferences win over web storage', async () => {
    const { luna } = await connected();
    await P.save(luna, { ...SAMPLE, quietSec: 9 });
    const storage = memoryStorage({ [P.LEGACY_KEY]: JSON.stringify({ ...SAMPLE, quietSec: 1 }) });
    const { settings, source } = await P.load(luna, { storage });
    expect(source).toBe('preferences');
    expect(settings.quietSec).toBe(9);
    expect(storage.getItem(P.BACKUP_KEY)).toBeNull();
  });

  it('nothing anywhere: none', async () => {
    const { luna } = await connected();
    expect(await P.load(luna, { storage: memoryStorage() })).toEqual({ settings: null, source: 'none' });
    expect(await P.load(luna, { storage: memoryStorage({ [P.LEGACY_KEY]: 'not json' }) })).toEqual({ settings: null, source: 'none' });
  });

  it('the saver coalesces a burst into one write of the latest value', async () => {
    const { engine, luna } = await connected();
    const saver = P.createSaver(luna, { delayMs: 10_000 });
    for (let q = 1; q <= 5; q++) saver.schedule({ ...SAMPLE, quietSec: q });
    const before = engine.requests.filter((r) => r.verb === 'set' && r.path.endsWith('/settings')).length;
    await saver.flush();
    const writes = engine.requests.filter((r) => r.verb === 'set' && r.path.endsWith('/settings'));
    expect(writes.length - before).toBe(1);
    expect((await P.load(luna)).settings.quietSec).toBe(5);
  });
});
