/** Vs-computer mode: human is X, the minimax bot is O, blunder-scaled. */
import { chooseMove, type Difficulty } from '../shared/bot.js';
import { applyMove, emptyBoard, evaluate, turnOf, type Board } from '../shared/rules.js';
import { createBoard } from './board.js';
import { pageShell } from './chrome.js';
import { createStatusPill, type GameScreen } from './local.js';
import { t } from '../../../client/src/i18n.js';
import { recordGameCompleted } from '../../../client/src/stats-reporter.js';
import { trackGameActivity } from '../../../client/src/game-activity.js';

const NS = 'games.tic-tac-toe.game';
const BOT_DELAY_MS = 450;

export function startBotGame(difficulty: Difficulty, onExit: () => void): GameScreen {
  const chrome = pageShell(t(`games.tic-tac-toe.bot.${difficulty}`), onExit, t(`${NS}.backToModes`));
  const shell = document.createElement('div');
  shell.className = 'ttt-shell';

  const pill = createStatusPill();
  const actions = document.createElement('div');
  actions.className = 'ttt-actions';
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'ttt-btn';
  again.dataset['primary'] = '';
  again.textContent = t(`${NS}.playAgain`);
  actions.append(again);

  let board: Board = emptyBoard();
  let over = false;
  // Reported once per completion; resets with the board so rematches count.
  let completionReported = false;
  const activity = trackGameActivity();
  activity.set(true);
  let botTimer: ReturnType<typeof setTimeout> | null = null;
  let botThinking = false;

  const view = createBoard((cell) => {
    if (over || botThinking) return;
    if (turnOf(board) !== 0) return; // humans are always X
    const next = applyMove(board, cell, 0);
    if (!next) return;
    board = next;
    update();
    scheduleBot();
  });

  function scheduleBot(): void {
    if (evaluate(board).status !== 'playing') return;
    botThinking = true;
    update(); // disable input while the bot thinks
    botTimer = setTimeout(() => {
      botThinking = false;
      const move = chooseMove(board, 1, difficulty);
      if (move !== null) {
        const next = applyMove(board, move, 1);
        if (next) board = next;
      }
      update();
    }, BOT_DELAY_MS);
  }

  function update(): void {
    const result = evaluate(board);
    over = result.status !== 'playing';
    if (over) activity.set(false);
    if (over && !completionReported) {
      completionReported = true;
      // Bot play is invisible to the server — report the completion so the
      // stats tally includes it when connectivity exists.
      void recordGameCompleted('tic-tac-toe');
    }
    if (result.status === 'won') {
      pill.set(t(result.seat === 0 ? `${NS}.youWon` : `${NS}.youLost`), result.seat === 0);
    } else if (result.status === 'draw') {
      pill.set(t(`${NS}.draw`), false);
    } else {
      const mine = turnOf(board) === 0;
      pill.set(t(mine ? `${NS}.yourTurn` : `${NS}.theirTurn`), mine);
    }
    view.render(board, {
      interactive: !over && !botThinking && turnOf(board) === 0,
      line: result.status === 'won' ? result.line : null,
    });
    again.style.visibility = over ? 'visible' : 'hidden';
  }

  again.addEventListener('click', () => {
    if (botTimer) clearTimeout(botTimer);
    botThinking = false;
    board = emptyBoard();
    over = false;
    completionReported = false;
    activity.set(true);
    update();
  });

  shell.append(pill.element, view.element, actions);
  chrome.body.appendChild(shell);
  update();
  return {
    element: chrome.page,
    destroy() {
      activity.dispose();
      if (botTimer) clearTimeout(botTimer);
      chrome.page.remove();
    },
  };
}
