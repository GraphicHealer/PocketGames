import { formatScore, type RegistryEntry } from '@pocket-games/protocol';
import { boardDef } from './registry.js';

/** Hidden games are filtered before render; the type keeps the field visible. */
import { t } from './i18n.js';
import { siteConfig } from './config.js';
import { serverOrigin } from './server-origin.js';
import { localTopScores } from './db/database.js';
import { openScoresDialog } from './scores-view.js';
import { ICON_SETTINGS, ICON_TROPHY } from './icons.js';

export type MenuGameEntry = RegistryEntry;

function playerCountText(players: { min: number; max: number }): string {
  if (players.min === players.max) return t('menu.players', { count: players.min });
  return t('menu.players_range', { min: players.min, max: players.max });
}

/**
 * Menu cards. Everything user-visible comes from the generated registry and
 * translation catalogs; names and strings render as text, never HTML. Cards
 * are containers: the game link wraps the main content and the high-scores
 * link sits beside it, because nested anchors are invalid HTML.
 */
export function renderMenu(
  container: HTMLElement,
  games: MenuGameEntry[],
  base: string,
  onSettings?: () => void,
): void {
  const menu = document.createElement('main');
  menu.className = 'menu';

  if (onSettings) {
    const settingsButton = document.createElement('button');
    settingsButton.type = 'button';
    settingsButton.className = 'game-nav menu-settings';
    settingsButton.setAttribute('aria-label', t('menu.settings'));
    settingsButton.innerHTML = ICON_SETTINGS;
    settingsButton.addEventListener('click', onSettings);
    menu.appendChild(settingsButton);
  }

  const heading = document.createElement('h1');
  heading.textContent = siteConfig().title;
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
      list.append(renderCard(game, base));
    }
    menu.append(list);
  }

  container.replaceChildren(menu);
}

function renderCard(game: MenuGameEntry, base: string): HTMLLIElement {
  const item = document.createElement('li');
  item.className = 'game-card';

  const playLink = document.createElement('a');
  playLink.className = 'game-card-main';
  playLink.href = `${base}games/${game.path.replace(/^\/games\//, '')}/`;

  const icon = document.createElement('img');
  icon.className = 'game-card-icon';
  icon.src = game.iconDataUri;
  icon.alt = '';
  icon.width = 48;
  icon.height = 48;

  const body = document.createElement('div');
  body.className = 'game-card-body';
  const title = document.createElement('div');
  title.className = 'game-card-title';
  title.textContent = t(game.titleKey);
  const description = document.createElement('div');
  description.className = 'game-card-description';
  description.textContent = t(game.descriptionKey);
  body.append(title, description);

  playLink.append(icon, body);

  const footer = document.createElement('div');
  footer.className = 'game-card-footer';
  const meta = document.createElement('span');
  meta.className = 'meta';
  const badges = [playerCountText(game.players)];
  if (game.offline) badges.push(t('menu.offline'));
  if (game.multiplayer) badges.push(t('menu.online'));
  meta.textContent = badges.join(' · ');
  footer.append(meta);

  if (game.highScores.length > 0) {
    const scoresButton = document.createElement('button');
    scoresButton.type = 'button';
    scoresButton.className = 'game-card-scores';
    const trophy = document.createElement('span');
    trophy.className = 'game-card-scores-icon';
    trophy.innerHTML = ICON_TROPHY;
    scoresButton.append(trophy, document.createTextNode(t('menu.highScores')));
    scoresButton.addEventListener('click', () => openScoresDialog(game));
    footer.append(scoresButton);

    // The card shows the reigning top score. Server first, local records
    // as fallback — offline play still has something to brag about.
    const topLine = document.createElement('div');
    topLine.className = 'game-card-top';
    body.appendChild(topLine);
    void fillTopScore(game, topLine);
  }

  item.append(playLink, footer);
  return item;
}

interface ScoreEntryLite {
  displayName: string;
  score: number;
}

async function fillTopScore(game: MenuGameEntry, element: HTMLElement): Promise<void> {
  const board = game.highScores[0]?.id;
  if (!board) return;
  const def = boardDef(game.id, board);
  let entry: ScoreEntryLite | undefined;

  const origin = serverOrigin();
  if (origin && navigator.onLine !== false) {
    try {
      const res = await fetch(
        `${origin}/api/scores/${encodeURIComponent(game.id)}?board=${encodeURIComponent(board)}`,
        { cache: 'no-store' },
      );
      if (res.ok) {
        const data = (await res.json()) as { entries?: ScoreEntryLite[] };
        entry = data.entries?.[0];
      }
    } catch {
      // fall through to local records
    }
  }
  if (!entry) {
    try {
      entry = (await localTopScores(game.id, board, def.direction))[0];
    } catch {
      // IndexedDB unavailable: the card simply shows no top score
    }
  }
  if (entry && element.isConnected) {
    element.textContent = t('menu.topScore', {
      score: formatScore(entry.score, def.format),
      name: entry.displayName,
    });
  }
}
