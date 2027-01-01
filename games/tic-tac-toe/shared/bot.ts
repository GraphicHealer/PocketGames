/**
 * Computer opponent: minimax for optimal moves, blunder-rate for difficulty.
 * Tic-tac-toe is solved — perfect play always draws — so hard mode can never
 * lose; easy/medium exist through controlled mistakes. The minimax core is
 * written to be reusable by future games with their own evaluation and depth
 * limits.
 */
import { applyMove, evaluate, legalMoves, turnOf, type Board } from './rules.js';

export type Difficulty = 'easy' | 'medium' | 'hard';

/** Blunder rate per difficulty: probability of ignoring the optimal move. */
const BLUNDER_RATES: Record<Difficulty, number> = {
  easy: 0.75,
  medium: 0.25,
  hard: 0,
};

interface MinimaxState<M> {
  legalMoves(): M[];
  apply(move: M): MinimaxState<M> | null;
  /** Positive when favorable for the player to move at the root. */
  outcomeForRoot(rootSeat: number): number | null;
}

/**
 * Generic depth-limited minimax with alpha-beta pruning. Returns the best
 * score for the player to move. Reusable beyond tic-tac-toe: games supply
 * state transitions and terminal scoring.
 */
export function minimax<M>(
  state: MinimaxState<M>,
  depth: number,
  rootSeat: number,
  maximizing: boolean,
  alpha = -Infinity,
  beta = Infinity,
): number {
  const outcome = state.outcomeForRoot(rootSeat);
  if (outcome !== null) return outcome;
  if (depth === 0) return 0;

  const moves = state.legalMoves();
  if (maximizing) {
    let best = -Infinity;
    for (const move of moves) {
      const next = state.apply(move);
      if (!next) continue;
      best = Math.max(best, minimax(next, depth - 1, rootSeat, false, alpha, beta));
      alpha = Math.max(alpha, best);
      if (beta <= alpha) break;
    }
    return best;
  }
  let best = Infinity;
  for (const move of moves) {
    const next = state.apply(move);
    if (!next) continue;
    best = Math.min(best, minimax(next, depth - 1, rootSeat, true, alpha, beta));
    beta = Math.min(beta, best);
    if (beta <= alpha) break;
  }
  return best;
}

class TttState implements MinimaxState<number> {
  constructor(
    readonly board: Board,
    readonly seatToMove: 0 | 1,
  ) {}

  legalMoves(): number[] {
    return legalMoves(this.board);
  }

  apply(move: number): TttState | null {
    const next = applyMove(this.board, move, this.seatToMove);
    return next ? new TttState(next, (1 - this.seatToMove) as 0 | 1) : null;
  }

  outcomeForRoot(rootSeat: number): number | null {
    const result = evaluate(this.board);
    if (result.status === 'draw') return 0;
    if (result.status === 'won') {
      // Prefer faster wins / slower losses via remaining-empty-cell count.
      const remaining = legalMoves(this.board).length;
      return result.seat === rootSeat ? 10 + remaining : -(10 + remaining);
    }
    return null;
  }
}

function optimalMoves(board: Board, seat: 0 | 1): number[] {
  const state = new TttState(board, seat);
  const scored = legalMoves(board).map((move) => {
    const next = state.apply(move);
    return { move, score: next ? minimax(next, 9, seat, false) : -Infinity };
  });
  const best = Math.max(...scored.map((s) => s.score));
  return scored.filter((s) => s.score === best).map((s) => s.move);
}

/**
 * Choose a move for a seat. Optimal play unless the difficulty's blunder
 * rate fires; equally good moves are chosen randomly so hard mode does not
 * repeat the same game. `rng` is injectable for deterministic tests.
 */
export function chooseMove(
  board: Board,
  seat: 0 | 1,
  difficulty: Difficulty,
  rng: () => number = Math.random,
): number | null {
  const moves = legalMoves(board);
  if (moves.length === 0 || turnOf(board) !== seat) return null;
  if (evaluate(board).status !== 'playing') return null;

  const blunder = rng() < BLUNDER_RATES[difficulty];
  if (blunder) {
    return moves[Math.floor(rng() * moves.length)]!;
  }
  const best = optimalMoves(board, seat);
  return best[Math.floor(rng() * best.length)]!;
}
