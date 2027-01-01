/**
 * Theme foundation: light, dark or system, persisted per device.
 * Colors live in CSS design tokens so games never hard-code them.
 */

export type ThemeChoice = 'light' | 'dark' | 'system';
const STORAGE_KEY = 'pocket-games.theme';

export function currentTheme(): ThemeChoice {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

export function applyTheme(choice: ThemeChoice): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)');
  const resolved = choice === 'system' ? (prefersDark.matches ? 'dark' : 'light') : choice;
  document.documentElement.dataset['theme'] = resolved;
  document.documentElement.dataset['themeChoice'] = choice;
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
