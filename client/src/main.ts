import './style.css';
import { initI18n, t } from './i18n.js';
import { initTheme } from './theme.js';
import registryJson from '../generated/games.json';

interface RegistryEntry {
  id: string;
  titleKey: string;
  path: string;
  players: { min: number; max: number };
  offline: boolean;
  multiplayer: boolean;
}

function playerCountText(players: { min: number; max: number }): string {
  if (players.min === players.max) return t('menu.players', { count: players.min });
  return t('menu.players_range', { min: players.min, max: players.max });
}

function renderMenu(): void {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) return;

  const games = (registryJson as { games: RegistryEntry[] }).games;
  const base = import.meta.env.BASE_URL;

  const menu = document.createElement('main');
  menu.className = 'menu';

  const heading = document.createElement('h1');
  heading.textContent = t('app.title');
  const tagline = document.createElement('p');
  tagline.className = 'tagline';
  tagline.textContent = t('app.tagline');
  menu.append(heading, tagline);

  if (games.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = t('menu.empty');
    menu.append(empty);
  } else {
    const list = document.createElement('ul');
    list.className = 'game-list';
    for (const game of games) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.className = 'game-card';
      link.href = `${base}games/${game.path.replace(/^\/games\//, '')}/`;

      const title = document.createElement('div');
      title.textContent = t(game.titleKey);
      const meta = document.createElement('div');
      meta.className = 'meta';
      const badges = [playerCountText(game.players)];
      if (game.offline) badges.push(t('menu.offline'));
      if (game.multiplayer) badges.push(t('menu.online'));
      meta.textContent = badges.join(' · ');

      link.append(title, meta);
      item.append(link);
      list.append(item);
    }
    menu.append(list);
  }

  app.replaceChildren(menu);
}

async function boot(): Promise<void> {
  initTheme();
  await initI18n();
  renderMenu();
}

void boot();
