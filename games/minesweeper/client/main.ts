/**
 * Minesweeper entry: difficulty picker, then the classic solo game.
 * Co-op is a planned fast-follow — the engine is already isomorphic for it.
 */
import './style.css';
import { bootstrapGamePage } from '../../../client/src/game-bootstrap.js';
import { t } from '../../../client/src/i18n.js';
import { registerGameSettings, gameSettingStorage } from '../../../client/src/settings.js';
import { pageShell } from '../../../client/src/game-chrome.js';
import { DIFFICULTIES } from '../shared/engine.js';
import { startGame } from './game.js';

const NS = 'games.minesweeper';

export const storage = gameSettingStorage('minesweeper');
registerGameSettings({
  gameId: 'minesweeper',
  titleKey: `${NS}.title`,
  fields: [
    { key: 'chordAssist', labelKey: `${NS}.settings.chordAssist`, type: 'toggle' },
    { key: 'autoFlagAssist', labelKey: `${NS}.settings.autoFlagAssist`, type: 'toggle' },
  ],
  // Assists default on: unset means enabled, only an explicit false is
  // off. gameSettingStorage yields '' for missing keys, so normalize.
  get: (key) => {
    const value = storage.get(key);
    return typeof value === 'boolean' ? value : true;
  },
  set: (key, value) => storage.set(key, value),
});

/** Assists default on; anything stored (including explicit off) wins. */
export function assistEnabled(key: 'chordAssist' | 'autoFlagAssist'): boolean {
  return storage.get(key) !== false;
}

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

function showDifficultyPicker(host: HTMLElement): void {
  host.replaceChildren();
  const screen = document.createElement('div');
  screen.className = 'ms-screen';

  const heading = document.createElement('h1');
  heading.className = 'ms-heading';
  heading.textContent = t(`${NS}.modes.title`);
  screen.append(heading);

  const grid = document.createElement('div');
  grid.className = 'ms-mode-grid';
  for (const key of Object.keys(DIFFICULTIES)) {
    grid.append(difficultyCard(key, () => startGame(host, key, () => showDifficultyPicker(host))));
  }
  screen.append(grid);

  host.append(screen);
}

void bootstrapGamePage().then((app) => {
  if (!app) return;
  const shell = pageShell(t(`${NS}.title`), null, t('scores.backToMenu'));
  app.append(shell.page);
  showDifficultyPicker(shell.body);
});
