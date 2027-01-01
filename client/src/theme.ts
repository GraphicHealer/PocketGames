/**
 * Theme foundation: light, dark or system, persisted per device.
 * Colors live in CSS design tokens so games never hard-code them.
 *
 * Seasonal themes layer small palette variations on top of the base
 * light/dark choice during holiday windows. They are decorative, opt-out,
 * and never change layout or contrast structure.
 */

export type ThemeChoice = 'light' | 'dark' | 'system';
const STORAGE_KEY = 'pocket-games.theme';
const SEASONAL_KEY = 'pocket-games.seasonal';

export type Season = 'christmas' | 'st-patricks' | 'independence-day' | 'halloween' | null;

/** Fixed-date holiday windows, evaluated in the player's local time. */
export function currentSeason(now: Date = new Date()): Season {
  const month = now.getMonth(); // 0-based
  const day = now.getDate();
  if (month === 11 && day >= 15) return 'christmas';
  if (month === 0 && day <= 2) return 'christmas'; // tail end of the season
  if (month === 2 && day >= 14 && day <= 20) return 'st-patricks';
  if (month === 6 && day >= 1 && day <= 7) return 'independence-day';
  if (month === 9 && day >= 25) return 'halloween';
  return null;
}

export function seasonalEnabled(): boolean {
  return localStorage.getItem(SEASONAL_KEY) !== 'off';
}

export function setSeasonalEnabled(enabled: boolean): void {
  localStorage.setItem(SEASONAL_KEY, enabled ? 'on' : 'off');
  applyTheme(currentTheme());
}

export function currentTheme(): ThemeChoice {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

export function applyTheme(choice: ThemeChoice): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
  const resolved = choice === 'system' ? (prefersDark.matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset['theme'] = resolved;
  document.documentElement.dataset['themeChoice'] = choice;
  const season = seasonalEnabled() ? currentSeason() : null;
  if (season) document.documentElement.dataset['season'] = season;
  else delete document.documentElement.dataset['season'];
}

export function initTheme(): void {
  applyTheme(currentTheme());
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (currentTheme() === 'system') applyTheme('system');
  });
}

export function setTheme(choice: ThemeChoice): void {
  localStorage.setItem(STORAGE_KEY, choice);
  applyTheme(choice);
}
