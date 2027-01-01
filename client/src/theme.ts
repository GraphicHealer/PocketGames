/**
 * Theme foundation: light, dark or system, persisted per device.
 * Colors live in CSS design tokens so games never hard-code them.
 *
 * Seasonal presentation comes from seasonal kits (kits/<id>/) interpreted
 * by the seasonal engine — palette variations plus declarative decorations
 * during holiday windows. Decorative, opt-out, never structural.
 */
import { applySeasonalKit } from './seasonal-engine.js';

export type ThemeChoice = 'light' | 'dark' | 'system';
const STORAGE_KEY = 'pocket-games.theme';
const SEASONAL_KEY = 'pocket-games.seasonal';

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
  applySeasonalKit(seasonalEnabled(), resolved);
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
