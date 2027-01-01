/** Same-device mode: two players alternate on one screen. No networking. */
import { applyMove, emptyBoard, evaluate, turnOf, type Board } from '../shared/rules.js';
import { createBoard } from './board.js';
import { t } from '../../../client/src/i18n.js';

const NS = 'games.tic-tac-toe.game';

export interface GameScreen {
  element: HTMLElement;
  destroy(): void;
}

export function startLocalGame(onExit: () => void): GameScreen {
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

  const view = createBoard((cell) => {
    if (over) return;
    const seat = turnOf(board);
    const next = applyMove(board, cell, seat);
    if (!next) return;
    board = next;
    update();
  });

  function update(): void {
    const result = evaluate(board);
    over = result.status !== 'playing';
    if (result.status === 'won') {
      status.textContent = t(`${NS}.won`, { name: result.seat === 0 ? 'X' : 'O' });
    } else if (result.status === 'draw') {
      status.textContent = t(`${NS}.draw`);
    } else {
      status.textContent = t(turnOf(board) === 0 ? `${NS}.xTurn` : `${NS}.oTurn`);
    }
    view.render(board, {
      interactive: !over,
      line: result.status === 'won' ? result.line : null,
    });
    again.textContent = t(`${NS}.playAgain`);
    again.style.visibility = over ? 'visible' : 'hidden';
  }

  again.addEventListener('click', () => {
    board = emptyBoard();
    over = false;
    update();
  });

  root.append(status, view.element, actions);
  update();
  return {
    element: root,
    destroy() {
      root.remove();
    },
  };
}
