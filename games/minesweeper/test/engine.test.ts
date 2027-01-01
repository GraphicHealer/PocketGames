/**
 * The official rules, encoded as tests. Two harnesses: rigged boards for
 * precise rule verification (mine positions placed by hand) and seeded
 * natural generation for the first-click guarantees.
 */
import { describe, expect, it } from 'vitest';
import {
  autoFlag,
  chord,
  createGame,
  DIFFICULTIES,
  reveal,
  toggleFlag,
  visibleState,
  type BoardConfig,
  type EngineState,
} from '../shared/engine.js';

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const at = (config: BoardConfig, row: number, col: number) => row * config.cols + col;

/** Hand-placed mine layout; generation skipped, clock starts at 0. */
function rigged(config: BoardConfig, mineSpots: [number, number][]): EngineState {
  const state = createGame(config);
  for (const [r, c] of mineSpots) state.cells[at(config, r, c)]!.mine = true;
  for (let i = 0; i < state.cells.length; i++) {
    if (state.cells[i]!.mine) continue;
    const row = Math.floor(i / config.cols);
    const col = i % config.cols;
    let n = 0;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= config.rows || c < 0 || c >= config.cols) continue;
        if (state.cells[at(config, r, c)]!.mine) n++;
      }
    }
    state.cells[i]!.adjacent = n;
  }
  state.generated = true;
  state.phase = 'playing';
  state.startedAt = 0;
  return state;
}

const clock = (t: number) => () => t;

describe('first-click safety', () => {
  it('the clicked cell is never a mine, across seeds and positions', () => {
    const config = DIFFICULTIES.beginner;
    for (let seed = 1; seed <= 30; seed++) {
      for (const [row, col] of [[0, 0], [4, 4], [8, 8], [0, 8], [3, 5]] as const) {
        const state = createGame(config);
        reveal(state, row, col, mulberry32(seed), clock(0));
        expect(state.cells[at(config, row, col)]!.mine).toBe(false);
      }
    }
  });

  it('all eight neighbours of the first click are mine-free, guaranteeing an opening', () => {
    const config = DIFFICULTIES.beginner;
    for (let seed = 1; seed <= 30; seed++) {
      const state = createGame(config);
      reveal(state, 4, 4, mulberry32(seed), clock(0));
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          expect(state.cells[at(config, 4 + dr, 4 + dc)]!.mine).toBe(false);
        }
      }
      // The guarantee exists to produce a cascade: more than one cell opens.
      expect(state.revealedCount).toBeGreaterThan(1);
    }
  });

  it('places exactly the configured number of mines', () => {
    const config = DIFFICULTIES.intermediate;
    const state = createGame(config, mulberry32(7), clock(0));
    reveal(state, 8, 8, mulberry32(7), clock(0));
    expect(state.cells.filter((c) => c.mine).length).toBe(40);
  });

  it('timer starts at the first reveal, not before', () => {
    const state = createGame(DIFFICULTIES.beginner);
    expect(visibleState(state, clock(5000)).elapsedMs).toBeNull();
    reveal(state, 4, 4, mulberry32(1), clock(1000));
    expect(state.startedAt).toBe(1000);
  });
});

describe('reveal and cascade', () => {
  it('zero-cells flood through connected blanks and stop at numbers', () => {
    // 5x5, single mine in the corner: cells near it are numbered, the rest blank.
    const config = { rows: 5, cols: 5, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    reveal(state, 4, 4, Math.random, clock(0));
    // Everything except the mine's neighbourhood cascades open.
    expect(state.cells[at(config, 4, 4)]!.revealed).toBe(true);
    expect(state.cells[at(config, 0, 4)]!.revealed).toBe(true);
    // Numbered cells adjacent to the mine are revealed as numbers at the fringe.
    expect(state.cells[at(config, 0, 1)]!.revealed).toBe(true);
    expect(state.cells[at(config, 0, 1)]!.adjacent).toBe(1);
    // The mine itself stays covered.
    expect(state.cells[at(config, 0, 0)]!.revealed).toBe(false);
  });

  it('revealing an already-revealed cell is a no-op', () => {
    const state = rigged({ rows: 5, cols: 5, mines: 1 }, [[0, 0]]);
    reveal(state, 4, 4, Math.random, clock(0));
    const count = state.revealedCount;
    reveal(state, 4, 4, Math.random, clock(0));
    expect(state.revealedCount).toBe(count);
  });
});

describe('flags', () => {
  const config5 = { rows: 5, cols: 5, mines: 1 };

  it('toggle on covered cells only, never on revealed ones', () => {
    const state = rigged({ rows: 5, cols: 5, mines: 1 }, [[0, 0]]);
    // A numbered cell reveals singly — the game stays in progress.
    reveal(state, 0, 1, Math.random, clock(0));
    toggleFlag(state, 0, 0);
    expect(state.cells[at(config5, 0, 0)]!.flagged).toBe(true);
    toggleFlag(state, 0, 0);
    expect(state.cells[at(config5, 0, 0)]!.flagged).toBe(false);
    toggleFlag(state, 0, 1); // revealed — must not flag
    expect(state.cells[at(config5, 0, 1)]!.flagged).toBe(false);
  });

  it('a flag blocks direct reveal', () => {
    const state = rigged(config5, [[0, 0]]);
    toggleFlag(state, 2, 2);
    reveal(state, 2, 2, Math.random, clock(0));
    expect(state.cells[at(config5, 2, 2)]!.revealed).toBe(false);
  });

  it('a flag stops the cascade', () => {
    const state = rigged(config5, [[0, 0]]);
    toggleFlag(state, 3, 3);
    reveal(state, 4, 4, Math.random, clock(0));
    expect(state.cells[at(config5, 3, 3)]!.revealed).toBe(false);
  });

  it('flags beyond the mine count are legal and drive the counter negative', () => {
    const state = rigged(config5, [[0, 0]]);
    toggleFlag(state, 0, 0);
    toggleFlag(state, 1, 1);
    toggleFlag(state, 2, 2);
    expect(state.flagCount).toBe(3);
    expect(visibleState(state, clock(0)).counter).toBe(-2);
  });

  it('flags may be placed before the first reveal', () => {
    const state = createGame(DIFFICULTIES.beginner);
    toggleFlag(state, 0, 0);
    expect(state.cells[0]!.flagged).toBe(true);
    expect(state.phase).toBe('idle');
  });
});

describe('chording', () => {
  // 3x3 with mines at (0,0) and (2,2): the centre is a 2.
  const config = { rows: 3, cols: 3, mines: 2 };

  it('reveals all remaining neighbours when flags match the clue', () => {
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 1, Math.random, clock(0));
    toggleFlag(state, 0, 0);
    toggleFlag(state, 2, 2);
    chord(state, 1, 1, clock(0));
    expect(state.phase).toBe('won'); // everything safe opened in one chord
  });

  it('does nothing when the flag count does not match', () => {
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 1, Math.random, clock(0));
    toggleFlag(state, 0, 0); // only one of two
    chord(state, 1, 1, clock(0));
    expect(state.cells[at(config, 0, 1)]!.revealed).toBe(false);
  });

  it('detonates when a flag is wrong — the game trusts your flags', () => {
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 1, Math.random, clock(0));
    toggleFlag(state, 0, 0);
    toggleFlag(state, 0, 2); // wrong: safe cell flagged, mine at 2,2 unflagged
    chord(state, 1, 1, clock(0));
    expect(state.phase).toBe('lost');
  });

  it('does nothing on empty cells or before the game starts', () => {
    const state = rigged(config, [[0, 0], [2, 2]]);
    chord(state, 0, 1, clock(0)); // not revealed yet
    expect(state.cells[at(config, 0, 1)]!.revealed).toBe(false);
  });
});

describe('winning', () => {
  it('winning needs no flags at all', () => {
    const config = { rows: 2, cols: 2, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    // No zero-cells exist on this board, so each safe cell reveals singly.
    reveal(state, 0, 1, Math.random, clock(0));
    reveal(state, 1, 0, Math.random, clock(0));
    expect(state.phase).toBe('playing');
    reveal(state, 1, 1, Math.random, clock(0));
    expect(state.phase).toBe('won');
    expect(state.flagCount).toBe(1); // the lone mine auto-flagged on win
  });

  it('auto-flags remaining mines and freezes the timer', () => {
    const config = { rows: 2, cols: 3, mines: 2 };
    const state = rigged(config, [[0, 0], [0, 1]]);
    for (const [r, c] of [[0, 2], [1, 0], [1, 1]] as const) reveal(state, r, c, Math.random, clock(0));
    expect(state.phase).toBe('playing');
    reveal(state, 1, 2, Math.random, clock(4000));
    expect(state.phase).toBe('won');
    expect(state.cells[at(config, 0, 0)]!.flagged).toBe(true);
    expect(state.cells[at(config, 0, 1)]!.flagged).toBe(true);
    expect(state.endedAt).toBe(4000);
    expect(visibleState(state, clock(99999)).elapsedMs).toBe(4000);
  });

  it('a wrong flag on a safe cell must be removed before the win lands', () => {
    const config = { rows: 2, cols: 2, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    toggleFlag(state, 0, 1); // wrong: that cell is safe
    reveal(state, 1, 1, Math.random, clock(0));
    expect(state.phase).toBe('playing'); // flagged safe cell cannot cascade
    expect(state.phase).not.toBe('won');
    toggleFlag(state, 0, 1); // remove it
    reveal(state, 0, 1, Math.random, clock(0));
    expect(state.phase).toBe('playing'); // (1,0) still covered
    reveal(state, 1, 0, Math.random, clock(0));
    expect(state.phase).toBe('won');
  });
});

describe('losing', () => {
  it('exposes all mines, marks wrong flags, highlights the detonated mine', () => {
    const config = { rows: 3, cols: 3, mines: 2 };
    const state = rigged(config, [[0, 0], [2, 2]]);
    toggleFlag(state, 0, 1); // wrong flag on a safe cell
    reveal(state, 0, 0, Math.random, clock(100));
    expect(state.phase).toBe('lost');

    const vis = visibleState(state, clock(200));
    // Both mines visible.
    expect(vis.cells[at(config, 0, 0)]!.mine).toBe(true);
    expect(vis.cells[at(config, 2, 2)]!.mine).toBe(true);
    // The clicked one is the detonated highlight.
    expect(vis.cells[at(config, 0, 0)]!.detonated).toBe(true);
    expect(vis.cells[at(config, 2, 2)]!.detonated).toBeUndefined();
    // Wrong flag marked.
    expect(vis.cells[at(config, 0, 1)]!.wrongFlag).toBe(true);
    // Timer frozen at the loss.
    expect(vis.elapsedMs).toBe(100);
  });

  it('is final — no further action changes anything', () => {
    const config = { rows: 3, cols: 3, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    reveal(state, 0, 0, Math.random, clock(0));
    const snapshot = state.revealedCount;
    reveal(state, 2, 2, Math.random, clock(10));
    toggleFlag(state, 2, 2);
    expect(state.revealedCount).toBe(snapshot);
    expect(state.cells[at(config, 2, 2)]!.flagged).toBe(false);
  });
});

describe('visibility projection', () => {
  it('never leaks mine positions mid-game', () => {
    const config = { rows: 3, cols: 3, mines: 2 };
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 0, Math.random, clock(0));
    const vis = visibleState(state, clock(0));
    expect(vis.cells.some((c) => c.mine)).toBe(false);
    expect(vis.phase).toBe('playing');
  });
});

describe('auto-flagging', () => {
  it('flags the lone covered neighbour of a satisfied-count 1', () => {
    // 3x3, mine at (0,0) only: corner clue (0,1) is a 1 with exactly one
    // covered neighbour once other cells open.
    const config = { rows: 3, cols: 3, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    reveal(state, 2, 2, Math.random, clock(0)); // cascade opens the blanks
    const clue = state.cells[at(config, 0, 1)]!;
    expect(clue.revealed).toBe(true);
    expect(clue.adjacent).toBe(1);
    autoFlag(state, 0, 1);
    expect(state.cells[at(config, 0, 0)]!.flagged).toBe(true);
    expect(state.flagCount).toBe(1);
  });

  it('flags only the unflagged remainder when some are already flagged', () => {
    // The user's case: a 2 with two covered neighbours, one already
    // flagged — tapping flags the other.
    const config = { rows: 3, cols: 3, mines: 2 };
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 1, Math.random, clock(0)); // the centre is a 2
    // Reveal every safe neighbour so exactly two covered squares remain —
    // the two mines. Flag one of them by hand.
    for (const [r, c] of [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]] as const) {
      reveal(state, r, c, Math.random, clock(0));
    }
    toggleFlag(state, 0, 0);
    autoFlag(state, 1, 1);
    expect(state.cells[at(config, 2, 2)]!.flagged).toBe(true);
    expect(state.flagCount).toBe(2);
  });

  it('does nothing when the situation is ambiguous', () => {
    const config = { rows: 4, cols: 4, mines: 2 };
    const state = rigged(config, [[0, 0], [3, 3]]);
    reveal(state, 1, 1, Math.random, clock(0)); // centre-adjacent clue
    // Many covered neighbours, no way to know which are mines.
    const before = state.flagCount;
    autoFlag(state, 1, 1);
    expect(state.flagCount).toBe(before);
  });

  it('does nothing when the clue is already satisfied — that is chord territory', () => {
    const config = { rows: 3, cols: 3, mines: 2 };
    const state = rigged(config, [[0, 0], [2, 2]]);
    reveal(state, 1, 1, Math.random, clock(0));
    toggleFlag(state, 0, 0);
    toggleFlag(state, 2, 2); // both mines flagged: remaining is zero
    const before = state.flagCount;
    autoFlag(state, 1, 1);
    expect(state.flagCount).toBe(before);
  });

  it('never acts on unrevealed cells or after the game ends', () => {
    const config = { rows: 3, cols: 3, mines: 1 };
    const state = rigged(config, [[0, 0]]);
    autoFlag(state, 0, 1); // covered — not a clue yet
    expect(state.flagCount).toBe(0);
    reveal(state, 0, 0, Math.random, clock(0)); // detonate: game over
    const before = state.flagCount;
    autoFlag(state, 0, 1);
    expect(state.flagCount).toBe(before);
  });
});
