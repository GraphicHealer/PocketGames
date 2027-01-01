/**
 * Board renderer: a 3x3 grid of real buttons (keyboard navigable, screen
 * reader friendly), win-line highlighting, and input that degrades cleanly
 * across the three experience classes. Pure DOM, no framework.
 */
import type { Board } from '../shared/rules.js';

export interface BoardView {
  element: HTMLElement;
  /** Update marks, enablement and win-line highlight. */
  render(board: Board, options: { interactive: boolean; line?: number[] | null }): void;
}

const MARKS: Record<string, string> = { '0': 'X', '1': 'O' };

export function createBoard(onCell: (cell: number) => void): BoardView {
  const grid = document.createElement('div');
  grid.className = 'ttt-board';
  grid.setAttribute('role', 'group');

  const buttons: HTMLButtonElement[] = [];
  for (let i = 0; i < 9; i++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ttt-cell';
    button.dataset['cell'] = String(i);
    button.addEventListener('click', () => onCell(i));
    buttons.push(button);
    grid.appendChild(button);
  }

  return {
    element: grid,
    render(board, { interactive, line }) {
      for (let i = 0; i < 9; i++) {
        const button = buttons[i]!;
        const cell = board[i];
        const mark = cell === null || cell === undefined ? '' : MARKS[String(cell)];
        button.textContent = mark ?? '';
        if (mark) button.dataset['mark'] = mark;
        else delete button.dataset['mark'];
        button.disabled = !interactive || cell !== null;
        button.setAttribute(
          'aria-label',
          cell === null ? `Cell ${i + 1}, empty` : `Cell ${i + 1}, ${mark}`,
        );
        button.classList.toggle('ttt-win', line?.includes(i) === true);
      }
    },
  };
}
