/** Same-device mode: two players alternate on one screen. No networking. */
import { applyMove, emptyBoard, evaluate, turnOf, type Board } from '../shared/rules.js';
import { createBoard } from './board.js';
import { pageShell } from './chrome.js';
import { t } from '../../../client/src/i18n.js';
import { recordGameCompleted } from '../../../client/src/stats-reporter.js';
import { trackGameActivity } from '../../../client/src/game-activity.js';

const NS = 'games.tic-tac-toe.game';

export interface GameScreen {
  element: HTMLElement;
  destroy(): void;
}

/** Shared status pill used by all three modes. */
export function createStatusPill(): { element: HTMLElement; set(text: string, hot: boolean): void } {
  const status = document.createElement('p');
  status.className = 'ttt-status';
  status.setAttribute('role', 'status');
  const pill = document.createElement('span');
  pill.className = 'ttt-status-text';
  status.appendChild(pill);
  return {
    element: status,
    set(text, hot) {
      pill.textContent = text;
      if (hot) pill.dataset['hot'] = '';
      else delete pill.dataset['hot'];
    },
  };
}

export function startLocalGame(onExit: () => void): GameScreen {
  const chrome = pageShell(t('games.tic-tac-toe.modes.local'), onExit, t(`${NS}.backToModes`));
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
  // A round in progress blocks automatic updates; ending or leaving frees them.
  const activity = trackGameActivity();
  activity.set(true);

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
    if (over) activity.set(false);
    if (over && !completionReported) {
      completionReported = true;
      // Local play is invisible to the server — report the completion so
      // the stats tally includes it when connectivity exists.
      void recordGameCompleted('tic-tac-toe');
    }
    if (result.status === 'won') {
      pill.set(t(`${NS}.won`, { name: result.seat === 0 ? 'X' : 'O' }), true);
    } else if (result.status === 'draw') {
      pill.set(t(`${NS}.draw`), false);
    } else {
      pill.set(t(turnOf(board) === 0 ? `${NS}.xTurn` : `${NS}.oTurn`), false);
    }
    view.render(board, {
      interactive: !over,
      line: result.status === 'won' ? result.line : null,
    });
    again.style.visibility = over ? 'visible' : 'hidden';
  }

  again.addEventListener('click', () => {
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
      chrome.page.remove();
    },
  };
}
