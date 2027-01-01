import { describe, expect, it } from 'vitest';
import { chooseMove } from '../shared/bot.js';
import { applyMove, emptyBoard, evaluate, legalMoves, turnOf, type Board } from '../shared/rules.js';

function playGame(
  botSeat: 0 | 1,
  difficulty: 'easy' | 'medium' | 'hard',
  opponentMoves: (board: Board) => number,
  rng: () => number,
): ReturnType<typeof evaluate> {
  let board = emptyBoard();
  while (evaluate(board).status === 'playing') {
    const seat = turnOf(board);
    const move = seat === botSeat ? chooseMove(board, seat, difficulty, rng) : opponentMoves(board);
    const next = applyMove(board, move, seat);
    if (!next) throw new Error('illegal move chosen');
    board = next;
  }
  return evaluate(board);
}

/** Perfect opponent: picks the minimax-optimal move itself. */
function perfectOpponent(board: Board): number {
  const move = chooseMove(board, turnOf(board), 'hard', () => 0.5);
  if (move === null) throw new Error('no move');
  return move;
}

/** First-available-move opponent: weak but deterministic. */
function naiveOpponent(board: Board): number {
  return legalMoves(board)[0]!;
}

describe('bot legality', () => {
  it('always returns legal moves across random games', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let game = 0; game < 30; game++) {
      let board = emptyBoard();
      while (evaluate(board).status === 'playing') {
        const seat = turnOf(board);
        const move = chooseMove(board, seat, 'medium', rng);
        expect(move).not.toBeNull();
        expect(legalMoves(board)).toContain(move);
        board = applyMove(board, move!, seat)!;
      }
    }
  });

  it('returns null when the game is over or not the bot turn', () => {
    const full = [0, 3, 1, 4, 2].reduce((b, m) => applyMove(b, m, turnOf(b))!, emptyBoard());
    expect(chooseMove(full, 1, 'hard')).toBeNull();
  });
});

describe('hard bot is perfect', () => {
  it('never loses against a perfect opponent (always draws)', () => {
    for (const botSeat of [0, 1] as const) {
      const result = playGame(botSeat, 'hard', perfectOpponent, () => 0.99); // never blunder anyway
      expect(result.status).toBe('draw');
    }
  });

  it('beats a naive opponent consistently', () => {
    const result = playGame(0, 'hard', naiveOpponent, () => 0.5);
    expect(result.status).toBe('won');
    if (result.status === 'won') expect(result.seat).toBe(0);
  });

  it('takes an immediate win when available', () => {
    // X to move with two in a row at 0,1 — must win at 2.
    let board = emptyBoard();
    board = applyMove(board, 0, 0)!;
    board = applyMove(board, 3, 1)!;
    board = applyMove(board, 1, 0)!;
    board = applyMove(board, 4, 1)!;
    expect(chooseMove(board, 0, 'hard', () => 0.5)).toBe(2);
  });

  it('blocks an immediate loss', () => {
    // O threatens to win at 2; X must block.
    let board = emptyBoard();
    board = applyMove(board, 4, 0)!;
    board = applyMove(board, 0, 1)!;
    board = applyMove(board, 8, 0)!;
    board = applyMove(board, 1, 1)!;
    expect(chooseMove(board, 0, 'hard', () => 0.5)).toBe(2);
  });
});

describe('difficulty through blunder rates', () => {
  it('easy bot blunders most of the time', () => {
    // rng sequence of 0.1 always triggers blunder for easy (0.75) but never hard.
    const lowRng = () => 0.1;
    const board = emptyBoard();
    // With blunder forced, easy picks randomly — legal but not necessarily optimal.
    expect(legalMoves(board)).toContain(chooseMove(board, 0, 'easy', lowRng));
    // Hard bot with the same rng still plays optimally: center or corner are the
    // optimal opening moves — never an edge midpoint.
    const hardMove = chooseMove(board, 0, 'hard', lowRng);
    expect([0, 2, 4, 6, 8]).toContain(hardMove);
  });

  it('easy loses more often than hard against a perfect opponent', () => {
    // Statistical sanity check with a seeded rng.
    function lossRate(difficulty: 'easy' | 'medium' | 'hard', games: number): number {
      let losses = 0;
      let seed = 7;
      const rng = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };
      for (let i = 0; i < games; i++) {
        const result = playGame(0, difficulty, perfectOpponent, rng);
        if (result.status === 'won' && result.seat !== 0) losses++;
      }
      return losses / games;
    }
    expect(lossRate('easy', 20)).toBeGreaterThan(lossRate('hard', 20));
  });
});
