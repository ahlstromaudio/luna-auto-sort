// The first-run tour: every step points at something the window has.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

await import('../tutorial.js');
const T = globalThis.Tutorial;
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('tour', () => {
  it('points every step at an element in index.html and a real view', () => {
    expect(T.STEPS.length).toBeGreaterThan(4);
    for (const s of T.STEPS) {
      expect(s.title && s.text).toBeTruthy();
      if (s.target) expect(html).toContain(`id="${s.target}"`);
      if (s.tab) expect(html).toContain(`id="view-${s.tab}"`);
    }
  });
  it('can be started again from the window', () => {
    expect(html).toContain('id="help"');
    expect(html).toContain('id="replayTour"');
    expect(html).toContain('src="tutorial.js"');
  });
});
