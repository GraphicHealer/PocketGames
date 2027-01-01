/**
 * Shared bootstrap for game pages. Every game route is a real HTML page,
 * so every one needs the same foundation: theme, input adaptation, PWA
 * registration and i18n with the game's own catalog merged in. Games call
 * this first, then build their UI.
 */
import './style.css';
import { initI18n } from './i18n.js';
import { initInput } from './input.js';
import { initPwa } from './pwa.js';
import { initTheme } from './theme.js';
import { loadSiteConfig } from './config.js';
import { startScoreQueueSync } from './db/score-sync.js';
import { startStatsSync } from './stats-reporter.js';

export async function bootstrapGamePage(): Promise<HTMLElement | null> {
  initTheme();
  initInput();
  initPwa();
  await loadSiteConfig();
  startScoreQueueSync();
  startStatsSync();
  await initI18n();
  return document.querySelector<HTMLElement>('#app');
}
