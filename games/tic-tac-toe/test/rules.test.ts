import { describe, expect, it } from 'vitest';
import { applyMove, emptyBoard, evaluate, legalMoves, turnOf, type Board } from '../shared/rules.js';

function playSequence(moves: number[]): Board {
  let board = emptyBoard();
  for (const move of moves) {
    const seat = turnOf(board);
    const next = applyMove(board, move, seat);
    if (!next) throw new Error(`illegal move in sequence: ${move}`);
    board = next;
  }
  return board;
}

describe('rules engine', () => {
  it('starts with 9 legal moves and X to move', () => {
    const board = emptyBoard();
    expect(legalMoves(board)).toHaveLength(9);
    expect(turnOf(board)).toBe(0);
  });

  it('alternates turns based on move count', () => {
    const board = playSequence([0]);
    expect(turnOf(board)).toBe(1);
    expect(legalMoves(board)).toHaveLength(8);
  });

  it('rejects moves to occupied cells', () => {
    const board = playSequence([4]);
    expect(applyMove(board, 4, 1)).toBeNull();
  });

  it('rejects out-of-turn moves', () => {
    const board = playSequence([4]);
    expect(applyMove(board, 0, 0)).toBeNull();
  });

  it('rejects out-of-range cells', () => {
    expect(applyMove(emptyBoard(), 9, 0)).toBeNull();
    expect(applyMove(emptyBoard(), -1, 0)).toBeNull();
  });

  it('detects row wins with the winning line', () => {
    const board = playSequence([0, 3, 1, 4, 2]); // X completes top row
    const result = evaluate(board);
    expect(result.status).toBe('won');
    if (result.status === 'won') {
      expect(result.seat).toBe(0);
      expect(result.line).toEqual([0, 1, 2]);
    }
  });

  it('detects column and diagonal wins', () => {
    const col = playSequence([0, 1, 3, 2, 6]); // X left column
    const colResult = evaluate(col);
    expect(colResult.status).toBe('won');
    if (colResult.status === 'won') expect(colResult.line).toEqual([0, 3, 6]);

    const diagBoard = playSequence([0, 1, 4, 2, 8]); // X main diagonal
    const result = evaluate(diagBoard);
    expect(result.status).toBe('won');
    if (result.status === 'won') expect(result.line).toEqual([0, 4, 8]);
  });

  it('detects draws on a full board', () => {
    // Known draw sequence.
    const board = playSequence([4, 0, 8, 2, 6, 3, 5, 7, 1]);
    expect(evaluate(board).status).toBe('draw');
  });

  it('rejects moves after the game ended', () => {
    const board = playSequence([0, 3, 1, 4, 2]);
    expect(applyMove(board, 5, 1)).toBeNull();
  });
});
