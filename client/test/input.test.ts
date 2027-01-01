// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

// The input module reads live media queries; re-import it per scenario with
// matchMedia stubbed, since jsdom implements neither the layout nor the queries.
async function classify(pointer: string, screenMin: number): Promise<string> {
  const originalMatchMedia = window.matchMedia;
  const originalScreen = window.screen;
  window.matchMedia = ((query: string) => ({
    matches: query === `(pointer: ${pointer})`,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, 'screen', {
    value: { width: screenMin, height: screenMin + 200 },
    configurable: true,
  });
  const { currentInputClass } = await import('../src/input.js');
  const result = currentInputClass();
  window.matchMedia = originalMatchMedia;
  Object.defineProperty(window, 'screen', { value: originalScreen, configurable: true });
  return result;
}

describe('input classification', () => {
  it('classifies fine primary pointers as precision', async () => {
    expect(await classify('fine', 400)).toBe('precision');
  });

  it('splits coarse pointers into compact and large touch by screen size', async () => {
    expect(await classify('coarse', 390)).toBe('compact-touch');
    expect(await classify('coarse', 820)).toBe('large-touch');
  });
});
