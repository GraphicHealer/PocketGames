// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { seasonalEnabled, setSeasonalEnabled, applyTheme } from '../src/theme.js';
import { activeSeasonalKit } from '../src/seasonal-engine.js';

describe('seasonal themes', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['season'];
  });

  it('detects each holiday window', () => {
    expect(activeSeasonalKit(new Date(2026, 11, 25))?.id).toBe('christmas');
    expect(activeSeasonalKit(new Date(2026, 11, 14))).toBeNull(); // before the window
    expect(activeSeasonalKit(new Date(2027, 0, 1))?.id).toBe('christmas'); // season tail
    expect(activeSeasonalKit(new Date(2026, 2, 17))?.id).toBe('st-patricks');
    expect(activeSeasonalKit(new Date(2026, 6, 4))?.id).toBe('independence-day');
    expect(activeSeasonalKit(new Date(2026, 9, 31))?.id).toBe('halloween');
    expect(activeSeasonalKit(new Date(2026, 10, 1))?.id).toBe('halloween'); // window tail
    expect(activeSeasonalKit(new Date(2026, 4, 20))).toBeNull();
  });

  it('is enabled by default and can be opted out', () => {
    expect(seasonalEnabled()).toBe(true);
    setSeasonalEnabled(false);
    expect(seasonalEnabled()).toBe(false);
    applyTheme('light');
    expect(document.documentElement.dataset['season']).toBeUndefined();
    setSeasonalEnabled(true);
  });
});
