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
import { ICONS, pageShell } from './chrome.js';
import { serverReachable } from '../../../client/src/server-status.js';
import { registerGameSettings, gameSettingStorage } from '../../../client/src/settings.js';
import { seasonalAsset } from '../../../client/src/seasonal-engine.js';
import type { Difficulty } from '../shared/bot.js';

const NS = 'games.tic-tac-toe';

const storage = gameSettingStorage('tic-tac-toe');
registerGameSettings({
  gameId: 'tic-tac-toe',
  titleKey: `${NS}.title`,
  fields: [
    {
      key: 'botDifficulty',
      labelKey: `${NS}.settings.botDifficulty`,
      type: 'select',
      options: [
        { value: 'ask', labelKey: `${NS}.settings.ask` },
        { value: 'easy', labelKey: `${NS}.bot.easy` },
        { value: 'medium', labelKey: `${NS}.bot.medium` },
        { value: 'hard', labelKey: `${NS}.bot.hard` },
      ],
    },
  ],
  get: (key) => storage.get(key),
  set: (key, value) => storage.set(key, value),
});

/** Configured default bot difficulty, or null when the player picks each time. */
function defaultBotDifficulty(): Difficulty | null {
  const value = storage.get('botDifficulty');
  return value === 'easy' || value === 'medium' || value === 'hard' ? value : null;
}

function modeCard(icon: string, title: string, description: string, action: () => void): HTMLButtonElement {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'ttt-mode-card';

  const iconBox = document.createElement('span');
  iconBox.className = 'ttt-mode-icon';
  iconBox.innerHTML = icon;

  const text = document.createElement('span');
  text.className = 'ttt-mode-text';
  const name = document.createElement('strong');
  name.textContent = title;
  const detail = document.createElement('span');
  detail.textContent = description;
  text.append(name, detail);

  const chevron = document.createElement('span');
  chevron.className = 'ttt-mode-chevron';
  chevron.innerHTML = ICONS.chevron;

  card.append(iconBox, text, chevron);
  card.addEventListener('click', action);
  return card;
}

async function boot(): Promise<void> {
  const app = await bootstrapGamePage();
  if (!app) return;

  let current: GameScreen | null = null;

  function switchTo(screen: GameScreen): void {
    current?.destroy();
    current = screen;
    app!.replaceChildren(screen.element);
  }

  // Seasonal icon variants: the game owns what its icons mean, the kit
  // supplies the art — christmas trims the phone with holly, puts a santa
  // hat on the robot and turns the online globe into a bauble.
  function themedIcons(): { localIcon: string; botIcon: string; onlineIcon: string } {
    return {
      localIcon: seasonalAsset('phone-holly.svg') ?? ICONS.local,
      botIcon: seasonalAsset('robot-santa.svg') ?? ICONS.bot,
      onlineIcon: seasonalAsset('ornament-globe.svg') ?? ICONS.online,
    };
  }

  function showModes(): void {
    current?.destroy();
    current = null;
    app!.replaceChildren(modePicker());
  }

  function modePicker(): HTMLElement {
    const chrome = pageShell(t(`${NS}.title`), null, t(`${NS}.game.mainMenu`));

    const hero = document.createElement('div');
    hero.className = 'ttt-hero';
    const board = document.createElement('div');
    board.className = 'ttt-hero-board';
    board.setAttribute('aria-hidden', 'true');
    for (const [cls, glyph] of [['x', 'X'], ['o', 'O'], ['x', 'X'], ['o', 'O'], ['x', 'X'], ['', ''], ['x', 'X'], ['', ''], ['o', 'O']] as const) {
      const cell = document.createElement('span');
      if (cls) cell.className = cls;
      cell.textContent = glyph;
      board.appendChild(cell);
    }
    const tagline = document.createElement('p');
    tagline.textContent = t(`${NS}.modes.title`);
    hero.append(board, tagline);

    const list = document.createElement('div');
    list.className = 'ttt-modes';
    const { localIcon, botIcon, onlineIcon } = themedIcons();
    const onlineCard = modeCard(onlineIcon, t(`${NS}.modes.online`), t(`${NS}.modes.onlineDescription`), () =>
      app!.replaceChildren(onlineSetup()),
    );
    list.append(
      modeCard(localIcon, t(`${NS}.modes.local`), t(`${NS}.modes.localDescription`), () =>
        switchTo(startLocalGame(showModes)),
      ),
      modeCard(botIcon, t(`${NS}.modes.bot`), t(`${NS}.modes.botDescription`), () => {
        const preset = defaultBotDifficulty();
        if (preset) switchTo(startBotGame(preset, showModes));
        else app!.replaceChildren(difficultyPicker());
      }),
      onlineCard,
    );

    // Grey out online play when the server cannot be reached — a dead-end
    // click is worse than an honest unavailable state.
    void serverReachable().then((reachable) => {
      if (reachable || !onlineCard.isConnected) return;
      onlineCard.disabled = true;
      onlineCard.classList.add('ttt-mode-unavailable');
      const detail = onlineCard.querySelector('.ttt-mode-text span');
      if (detail) detail.textContent = t(`${NS}.online.unavailable`);
    });

    chrome.body.append(hero, list);
    return chrome.page;
  }

  function difficultyPicker(): HTMLElement {
    const { botIcon } = themedIcons();
    const chrome = pageShell(t(`${NS}.bot.difficulty`), showModes, t(`${NS}.game.backToMenu`));
    const list = document.createElement('div');
    list.className = 'ttt-modes ttt-difficulty';
    const blurbs: Record<Difficulty, string> = {
      easy: t(`${NS}.bot.easyDescription`),
      medium: t(`${NS}.bot.mediumDescription`),
      hard: t(`${NS}.bot.hardDescription`),
    };
    for (const difficulty of ['easy', 'medium', 'hard'] as Difficulty[]) {
      list.appendChild(
        modeCard(botIcon, t(`${NS}.bot.${difficulty}`), blurbs[difficulty], () =>
          switchTo(startBotGame(difficulty, showModes)),
        ),
      );
    }
    chrome.body.appendChild(list);
    return chrome.page;
  }

  function onlineSetup(): HTMLElement {
    const chrome = pageShell(t(`${NS}.modes.online`), showModes, t(`${NS}.game.backToMenu`));
    const setup = document.createElement('div');
    setup.className = 'ttt-setup';

    // Quick options.
    const playSection = document.createElement('div');
    playSection.className = 'ttt-setup-section';
    const playHeading = document.createElement('h2');
    playHeading.textContent = t(`${NS}.modes.online`);
    const quick = document.createElement('button');
    quick.type = 'button';
    quick.className = 'ttt-btn';
    quick.dataset['primary'] = '';
    quick.textContent = t(`${NS}.online.quickplay`);
    quick.addEventListener('click', () => startOnline({ mode: 'quickplay' }));
    const create = document.createElement('button');
    create.type = 'button';
    create.className = 'ttt-btn';
    create.textContent = t(`${NS}.online.create`);
    create.addEventListener('click', () => startOnline({ mode: 'create' }));
    playSection.append(playHeading, quick, create);

    // Join by typed code.
    const joinSection = document.createElement('div');
    joinSection.className = 'ttt-setup-section';
    const joinHeading = document.createElement('h2');
    joinHeading.textContent = t(`${NS}.online.codeLabel`);
    const input = document.createElement('input');
    input.className = 'ttt-code-input';
    input.placeholder = 'ABC123';
    input.maxLength = 6;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', t(`${NS}.online.codeLabel`));
    const join = document.createElement('button');
    join.type = 'button';
    join.className = 'ttt-btn';
    join.textContent = t(`${NS}.online.join`);
    const tryJoin = (): void => {
      const code = input.value.trim().toUpperCase();
      if (code.length === 6) startOnline({ mode: 'join', roomCode: code });
      else input.focus();
    };
    join.addEventListener('click', tryJoin);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') tryJoin();
    });
    joinSection.append(joinHeading, input, join);

    setup.append(playSection, joinSection);
    chrome.body.appendChild(setup);
    return chrome.page;
  }

  function startOnline(intent: OnlineIntent): void {
    switchTo(startOnlineGame(intent, showModes));
  }

  showModes();
}

void boot();
