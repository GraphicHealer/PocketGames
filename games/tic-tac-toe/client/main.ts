/**
 * Tic-tac-toe entry: mode picker plus the three ways to play — same-device
 * local, vs computer (minimax with blunder-scaled difficulty) and online
 * through the game server.
 */
import './style.css';
import { bootstrapGamePage } from '../../../client/src/game-bootstrap.js';
import { t } from '../../../client/src/i18n.js';
import { startLocalGame, type GameScreen } from './local.js';
import { startBotGame } from './bot-game.js';
import { startOnlineGame, type OnlineIntent } from './online.js';
import type { Difficulty } from '../shared/bot.js';

const NS = 'games.tic-tac-toe';

async function boot(): Promise<void> {
  const app = await bootstrapGamePage();
  if (!app) return;

  let current: GameScreen | null = null;

  function switchTo(screen: GameScreen): void {
    current?.destroy();
    current = screen;
    app!.replaceChildren(screen.element);
  }

  function showModes(): void {
    current?.destroy();
    current = null;
    app!.replaceChildren(modePicker());
  }

  function modePicker(): HTMLElement {
    const root = document.createElement('div');
    root.className = 'ttt-shell';

    const title = document.createElement('h1');
    title.textContent = t(`${NS}.title`);
    const subtitle = document.createElement('p');
    subtitle.className = 'ttt-note';
    subtitle.textContent = t(`${NS}.modes.title`);
    root.append(title, subtitle);

    const list = document.createElement('div');
    list.className = 'ttt-modes';

    const modes: { key: string; action: () => void }[] = [
      { key: 'local', action: () => switchTo(startLocalGame(showModes)) },
      { key: 'bot', action: () => app!.replaceChildren(difficultyPicker()) },
      { key: 'online', action: () => app!.replaceChildren(onlineSetup()) },
    ];
    for (const mode of modes) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'ttt-mode-card';
      const name = document.createElement('strong');
      name.textContent = t(`${NS}.modes.${mode.key}`);
      const description = document.createElement('span');
      description.textContent = t(`${NS}.modes.${mode.key}Description`);
      card.append(name, description);
      card.addEventListener('click', mode.action);
      list.appendChild(card);
    }
    root.appendChild(list);
    return root;
  }

  function difficultyPicker(): HTMLElement {
    const root = document.createElement('div');
    root.className = 'ttt-shell';
    const title = document.createElement('h1');
    title.textContent = t(`${NS}.bot.difficulty`);
    root.appendChild(title);

    const row = document.createElement('div');
    row.className = 'ttt-difficulty';
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t(`${NS}.bot.${difficulty}`);
      button.addEventListener('click', () => switchTo(startBotGame(difficulty, showModes)));
      row.appendChild(button);
    }
    root.appendChild(row);

    const actions = document.createElement('div');
    actions.className = 'ttt-actions';
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = t(`${NS}.game.backToMenu`);
    back.addEventListener('click', showModes);
    actions.appendChild(back);
    root.appendChild(actions);
    return root;
  }

  function onlineSetup(): HTMLElement {
    const root = document.createElement('div');
    root.className = 'ttt-shell';
    const title = document.createElement('h1');
    title.textContent = t(`${NS}.modes.online`);
    root.appendChild(title);

    const setup = document.createElement('div');
    setup.className = 'ttt-online-setup';

    const quick = document.createElement('button');
    quick.type = 'button';
    quick.dataset['primary'] = '';
    quick.textContent = t(`${NS}.online.quickplay`);
    quick.addEventListener('click', () => startOnline({ mode: 'quickplay' }));

    const create = document.createElement('button');
    create.type = 'button';
    create.textContent = t(`${NS}.online.create`);
    create.addEventListener('click', () => startOnline({ mode: 'create' }));

    const joinLabel = document.createElement('label');
    joinLabel.textContent = t(`${NS}.online.codeLabel`);
    const input = document.createElement('input');
    input.className = 'ttt-code-input';
    input.placeholder = t(`${NS}.online.codePlaceholder`);
    input.maxLength = 6;
    input.autocomplete = 'off';
    input.inputMode = 'text';
    joinLabel.appendChild(input);

    const join = document.createElement('button');
    join.type = 'button';
    join.textContent = t(`${NS}.online.join`);
    join.addEventListener('click', () => {
      const code = input.value.trim().toUpperCase();
      if (code.length === 6) startOnline({ mode: 'join', roomCode: code });
      else input.focus();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') join.click();
    });

    setup.append(quick, create, joinLabel, join);
    root.appendChild(setup);

    const actions = document.createElement('div');
    actions.className = 'ttt-actions';
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = t(`${NS}.game.backToMenu`);
    back.addEventListener('click', showModes);
    actions.appendChild(back);
    root.appendChild(actions);
    return root;
  }

  function startOnline(intent: OnlineIntent): void {
    switchTo(startOnlineGame(intent, showModes));
  }

  showModes();
}

void boot();
