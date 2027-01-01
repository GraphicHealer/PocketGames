/**
 * Tic-tac-toe rules engine. Pure functions, no I/O: the same code drives
 * the client UI, the bots and the server referee. Players are seats 0 and 1;
 * seat 0 is X and moves first.
 */

export type Cell = 0 | 1 | null;
export type Board = Cell[]; // 9 cells, row-major
export type WinResult =
  | { status: 'playing' }
  | { status: 'won'; seat: 0 | 1; line: number[] }
  | { status: 'draw' };

export const LINES: number[][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function emptyBoard(): Board {
  return new Array<Cell>(9).fill(null);
}

export function legalMoves(board: Board): number[] {
  const moves: number[] = [];
  for (let i = 0; i < 9; i++) {
    if (board[i] === null) moves.push(i);
  }
  return moves;
}

/** Whose turn it is, derived purely from board state. X (seat 0) starts. */
export function turnOf(board: Board): 0 | 1 {
  const played = board.filter((c) => c !== null).length;
  return (played % 2) as 0 | 1;
}

export function evaluate(board: Board): WinResult {
  for (const line of LINES) {
    const [a, b, c] = line as [number, number, number];
    const cell = board[a];
    if ((cell === 0 || cell === 1) && cell === board[b] && cell === board[c]) {
      return { status: 'won', seat: cell, line };
    }
  }
  if (legalMoves(board).length === 0) return { status: 'draw' };
  return { status: 'playing' };
}

/** Apply a move; returns the new board or null when the move is illegal. */
export function applyMove(board: Board, cell: number, seat: 0 | 1): Board | null {
  if (cell < 0 || cell > 8 || board[cell] !== null) return null;
  if (evaluate(board).status !== 'playing') return null;
  if (turnOf(board) !== seat) return null;
  const next = [...board];
  next[cell] = seat;
  return next;
}
