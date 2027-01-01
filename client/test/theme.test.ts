// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { currentSeason, seasonalEnabled, setSeasonalEnabled, applyTheme } from '../src/theme.js';

describe('seasonal themes', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['season'];
  });

  it('detects each holiday window', () => {
    expect(currentSeason(new Date(2026, 11, 25))).toBe('christmas');
    expect(currentSeason(new Date(2026, 11, 14))).toBeNull(); // before the window
    expect(currentSeason(new Date(2027, 0, 1))).toBe('christmas'); // season tail
    expect(currentSeason(new Date(2026, 2, 17))).toBe('st-patricks');
    expect(currentSeason(new Date(2026, 6, 4))).toBe('independence-day');
    expect(currentSeason(new Date(2026, 9, 31))).toBe('halloween');
    expect(currentSeason(new Date(2026, 4, 20))).toBeNull();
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
