import './style.css';
import { initPwa } from './pwa.js';
import { initInput } from './input.js';
import { openSettingsDialog } from './settings.js';
import { initI18n } from './i18n.js';
import { renderMenu, type MenuGameEntry } from './menu.js';
import { initTheme } from './theme.js';
import { loadSiteConfig, siteConfig } from './config.js';
import { startScoreQueueSync } from './db/score-sync.js';
import { startStatsSync } from './stats-reporter.js';
import registryJson from '../generated/games.json';

async function boot(): Promise<void> {
  initTheme();
  initInput();
  initPwa();
  // Config first: server origin and collection title flow from it.
  await loadSiteConfig();
  startScoreQueueSync();
  startStatsSync();
  await initI18n();
  document.title = siteConfig().title;
  const app = document.querySelector<HTMLElement>('#app');
  if (!app) return;
  const games = (registryJson as { games: MenuGameEntry[] }).games.filter((g) => !g.hidden);
  renderMenu(app, games, import.meta.env.BASE_URL, openSettingsDialog);
}

void boot();
