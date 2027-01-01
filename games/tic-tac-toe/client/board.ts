/**
 * Board renderer: a 3x3 grid of real buttons (keyboard navigable, screen
 * reader friendly), win-line highlighting, and input that degrades cleanly
 * across the three experience classes. Pure DOM, no framework.
 */
import type { Board } from '../shared/rules.js';
import { seasonalAsset } from '../../../client/src/seasonal-engine.js';

/**
 * Seasonal mark overrides: when a seasonal kit provides them, X and O become
 * themed versions of themselves (christmas: crossed canes and a wreath).
 * Text glyphs remain the default and the accessibility labels are unchanged
 * — a crossed-canes X is still X.
 */
function seasonalMarks(): { x: string; o: string } | null {
  const x = seasonalAsset('crossed-canes.svg');
  const o = seasonalAsset('wreath.svg');
  return x && o ? { x, o } : null;
}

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
        const seasonal = seasonalMarks();
        const themed = mark === 'X' ? seasonal?.x : mark === 'O' ? seasonal?.o : null;
        if (themed) {
          button.innerHTML = themed;
          button.classList.add('ttt-svg-mark');
        } else {
          button.textContent = mark ?? '';
          button.classList.remove('ttt-svg-mark');
        }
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
