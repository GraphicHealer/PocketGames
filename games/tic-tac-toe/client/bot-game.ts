/** Vs-computer mode: human is X, the minimax bot is O, blunder-scaled. */
import { chooseMove, type Difficulty } from '../shared/bot.js';
import { applyMove, emptyBoard, evaluate, turnOf, type Board } from '../shared/rules.js';
import { createBoard } from './board.js';
import { t } from '../../../client/src/i18n.js';
import type { GameScreen } from './local.js';

const NS = 'games.tic-tac-toe.game';
const BOT_DELAY_MS = 450;

export function startBotGame(difficulty: Difficulty, onExit: () => void): GameScreen {
  const root = document.createElement('div');
  root.className = 'ttt-shell';

  const status = document.createElement('p');
  status.className = 'ttt-status';
  status.setAttribute('role', 'status');

  const actions = document.createElement('div');
  actions.className = 'ttt-actions';
  const again = document.createElement('button');
  again.type = 'button';
  again.dataset['primary'] = '';
  const back = document.createElement('button');
  back.type = 'button';
  back.textContent = t(`${NS}.backToModes`);
  back.addEventListener('click', onExit);
  actions.append(again, back);

  let board: Board = emptyBoard();
  let over = false;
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
    if (result.status === 'won') {
      status.textContent = t(result.seat === 0 ? `${NS}.youWon` : `${NS}.youLost`);
    } else if (result.status === 'draw') {
      status.textContent = t(`${NS}.draw`);
    } else {
      status.textContent = t(turnOf(board) === 0 ? `${NS}.yourTurn` : `${NS}.theirTurn`);
    }
    view.render(board, {
      interactive: !over && !botThinking && turnOf(board) === 0,
      line: result.status === 'won' ? result.line : null,
    });
    again.textContent = t(`${NS}.playAgain`);
    again.style.visibility = over ? 'visible' : 'hidden';
  }

  again.addEventListener('click', () => {
    if (botTimer) clearTimeout(botTimer);
    botThinking = false;
    board = emptyBoard();
    over = false;
    update();
  });

  root.append(status, view.element, actions);
  update();
  return {
    element: root,
    destroy() {
      if (botTimer) clearTimeout(botTimer);
      root.remove();
    },
  };
}
