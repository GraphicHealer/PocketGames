/**
 * Minesweeper entry: difficulty picker, then the classic solo game.
 * Co-op is a planned fast-follow — the engine is already isomorphic for it.
 */
import './style.css';
import { bootstrapGamePage } from '../../../client/src/game-bootstrap.js';
import { t } from '../../../client/src/i18n.js';
import { DIFFICULTIES } from '../shared/engine.js';
import { startGame } from './game.js';

const NS = 'games.minesweeper';

function difficultyCard(key: string, action: () => void): HTMLButtonElement {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'ms-mode-card';
  const name = document.createElement('strong');
  name.textContent = t(`${NS}.modes.${key}`);
  const detail = document.createElement('span');
  detail.className = 'ms-mode-detail';
  detail.textContent = t(`${NS}.modes.${key}Description`);
  card.append(name, detail);
  card.addEventListener('click', action);
  return card;
}

function showDifficultyPicker(app: HTMLElement): void {
  app.replaceChildren();
  const screen = document.createElement('div');
  screen.className = 'ms-screen';

  const heading = document.createElement('h1');
  heading.className = 'ms-heading';
  heading.textContent = t(`${NS}.modes.title`);
  screen.append(heading);

  const grid = document.createElement('div');
  grid.className = 'ms-mode-grid';
  for (const key of Object.keys(DIFFICULTIES)) {
    grid.append(difficultyCard(key, () => startGame(app, key, () => showDifficultyPicker(app))));
  }
  screen.append(grid);

  const menu = document.createElement('a');
  menu.className = 'ms-menu-link';
  menu.href = '../../';
  menu.textContent = t('scores.backToMenu');
  screen.append(menu);

  app.append(screen);
}

void bootstrapGamePage().then((app) => {
  if (app) showDifficultyPicker(app);
});
