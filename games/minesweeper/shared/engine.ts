/**
 * Minesweeper core engine — pure game logic, no I/O, no DOM, no framework.
 * Implements the classic rules:
 *
 * - Win by revealing every non-mine cell; flags are never required.
 * - Revealing a mine loses instantly, by direct click or by chord.
 * - The first reveal is always safe: the board is generated at that moment
 *   with the clicked cell and its eight neighbours mine-free, guaranteeing
 *   an opening cascade. (On boards too dense for that, only the clicked
 *   cell is guaranteed safe.)
 * - Numbers count mines in the eight surrounding cells; zero-cells flood.
 * - Flags toggle freely (even beyond the mine count, driving the counter
 *   negative, as in the classic game), block reveals and cascades, and
 *   never receive correctness feedback during play.
 * - Chording a revealed number whose adjacent flag count matches reveals
 *   all remaining covered neighbours — wrong flags can detonate.
 * - On a loss all mines are exposed, wrong flags marked, the detonated
 *   mine highlighted. On a win remaining mines auto-flag.
 *
 * The engine is isomorphic: the same code runs client-side for solo play
 * and inside the server referee for online co-op. RNG and clock are
 * injectable for deterministic tests. Mine positions live in the internal
 * state only — visibleState() is the projection safe to ship to players.
 */

export interface BoardConfig {
  rows: number;
  cols: number;
  mines: number;
}

export const DIFFICULTIES: Record<string, BoardConfig & { label: string }> = {
  beginner: { rows: 9, cols: 9, mines: 10, label: 'Beginner' },
  intermediate: { rows: 16, cols: 16, mines: 40, label: 'Intermediate' },
  expert: { rows: 16, cols: 30, mines: 99, label: 'Expert' },
};

export type Phase = 'idle' | 'playing' | 'won' | 'lost';

/** Internal per-cell truth. Never serialize this to clients mid-game. */
interface Cell {
  mine: boolean;
  adjacent: number;
  revealed: boolean;
  flagged: boolean;
  /** Set only at game end: flagged but no mine. */
  wrongFlag: boolean;
  /** The mine whose reveal ended the game. */
  detonated: boolean;
}

export interface EngineState {
  config: BoardConfig;
  phase: Phase;
  cells: Cell[];
  generated: boolean;
  revealedCount: number;
  flagCount: number;
  startedAt: number | null;
  endedAt: number | null;
}

export interface VisibleCell {
  state: 'covered' | 'flagged' | 'revealed';
  /** Present only when revealed. */
  adjacent?: number;
  /** Game-end annotations. */
  mine?: boolean;
  wrongFlag?: boolean;
  detonated?: boolean;
}

export interface VisibleState {
  rows: number;
  cols: number;
  mines: number;
  phase: Phase;
  cells: VisibleCell[];
  flagCount: number;
  /** mines - flagCount; negative is legal, classic-style. */
  counter: number;
  elapsedMs: number | null;
}

function idx(config: BoardConfig, row: number, col: number): number {
  return row * config.cols + col;
}

function neighbours(config: BoardConfig, row: number, col: number): [number, number][] {
  const out: [number, number][] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const r = row + dr;
      const c = col + dc;
      if (r >= 0 && r < config.rows && c >= 0 && c < config.cols) out.push([r, c]);
    }
  }
  return out;
}

export function createGame(config: BoardConfig): EngineState {
  if (config.mines >= config.rows * config.cols) {
    throw new Error('mine count must leave at least one safe cell');
  }
  return {
    config,
    phase: 'idle',
    cells: Array.from({ length: config.rows * config.cols }, () => ({
      mine: false,
      adjacent: 0,
      revealed: false,
      flagged: false,
      wrongFlag: false,
      detonated: false,
    })),
    generated: false,
    revealedCount: 0,
    flagCount: 0,
    startedAt: null,
    endedAt: null,
  };
}

/**
 * Mines are placed at the first reveal, never under the clicked cell nor
 * its neighbours — the opening cascade is guaranteed when density allows.
 */
function generate(state: EngineState, safeRow: number, safeCol: number, rng: () => number): void {
  const { config } = state;
  const total = config.rows * config.cols;
  const excluded = new Set<number>();
  const open = total - 9 >= config.mines;
  excluded.add(idx(config, safeRow, safeCol));
  if (open) {
    for (const [r, c] of neighbours(config, safeRow, safeCol)) excluded.add(idx(config, r, c));
  }

  // Partial Fisher–Yates over eligible positions, placement-in-one-pass.
  const eligible: number[] = [];
  for (let i = 0; i < total; i++) if (!excluded.has(i)) eligible.push(i);
  for (let placed = 0; placed < config.mines; placed++) {
    const pick = placed + Math.floor(rng() * (eligible.length - placed));
    [eligible[placed], eligible[pick]] = [eligible[pick]!, eligible[placed]!];
    state.cells[eligible[placed]!]!.mine = true;
  }

  for (let i = 0; i < total; i++) {
    if (state.cells[i]!.mine) continue;
    const row = Math.floor(i / config.cols);
    const col = i % config.cols;
    state.cells[i]!.adjacent = neighbours(config, row, col)
      .filter(([r, c]) => state.cells[idx(config, r, c)]!.mine).length;
  }
  state.generated = true;
}

/** Flood fill from a zero-cell; cascade stops at numbers and flags. */
function cascade(state: EngineState, row: number, col: number): void {
  const { config } = state;
  const queue: [number, number][] = [[row, col]];
  while (queue.length) {
    const [r, c] = queue.pop()!;
    const cell = state.cells[idx(config, r, c)]!;
    if (cell.revealed || cell.flagged) continue;
    cell.revealed = true;
    state.revealedCount++;
    if (cell.adjacent === 0 && !cell.mine) {
      for (const n of neighbours(config, r, c)) queue.push(n);
    }
  }
}

function checkWin(state: EngineState, now: () => number): void {
  const safe = state.config.rows * state.config.cols - state.config.mines;
  if (state.revealedCount !== safe) return;
  state.phase = 'won';
  state.endedAt = now();
  for (const cell of state.cells) {
    if (cell.mine && !cell.flagged) {
      cell.flagged = true;
      state.flagCount++;
    }
  }
}

function lose(state: EngineState, detonatedIndex: number, now: () => number): void {
  state.phase = 'lost';
  state.endedAt = now();
  state.cells[detonatedIndex]!.detonated = true;
  for (const cell of state.cells) {
    if (cell.mine && !cell.flagged) cell.revealed = true;
    if (!cell.mine && cell.flagged) cell.wrongFlag = true;
  }
}

/** Reveal a covered cell. No-op on flags, revealed cells, or after game end. */
export function reveal(
  state: EngineState,
  row: number,
  col: number,
  rng: () => number = Math.random,
  now: () => number = Date.now,
): void {
  if (state.phase === 'won' || state.phase === 'lost') return;
  const cell = state.cells[idx(state.config, row, col)];
  if (!cell || cell.flagged || cell.revealed) return;

  if (!state.generated) {
    generate(state, row, col, rng);
    state.startedAt = now();
    state.phase = 'playing';
  }

  if (cell.mine) {
    cell.revealed = true;
    lose(state, idx(state.config, row, col), now);
    return;
  }
  cascade(state, row, col);
  checkWin(state, now);
}

/** Toggle a flag on a covered cell. Legal before the first reveal. */
export function toggleFlag(state: EngineState, row: number, col: number): void {
  if (state.phase === 'won' || state.phase === 'lost') return;
  const cell = state.cells[idx(state.config, row, col)];
  if (!cell || cell.revealed) return;
  cell.flagged = !cell.flagged;
  state.flagCount += cell.flagged ? 1 : -1;
}

/**
 * Chord a revealed number: when adjacent flags exactly match the clue,
 * every remaining covered unflagged neighbour is revealed at once. Wrong
 * flags can make this detonate a mine — the game trusts your flags.
 */
export function chord(
  state: EngineState,
  row: number,
  col: number,
  now: () => number = Date.now,
): void {
  if (state.phase !== 'playing') return;
  const { config } = state;
  const cell = state.cells[idx(config, row, col)];
  if (!cell || !cell.revealed || cell.adjacent === 0) return;

  const around = neighbours(config, row, col);
  const flags = around.filter(([r, c]) => state.cells[idx(config, r, c)]!.flagged).length;
  if (flags !== cell.adjacent) return;

  for (const [r, c] of around) {
    const target = state.cells[idx(config, r, c)]!;
    if (target.revealed || target.flagged) continue;
    if (target.mine) {
      target.revealed = true;
      lose(state, idx(config, r, c), now);
      return;
    }
    cascade(state, r, c);
  }
  checkWin(state, now);
}

/**
 * Auto-flag a revealed number: when the count of covered unflagged
 * neighbours exactly equals the clue's remaining mines (clue minus flags
 * already placed), every one of those neighbours must be a mine — flag
 * them all. This is deduction the player would do by hand, offered as a
 * convenience tap; like chording it trusts existing flags. Chording and
 * auto-flagging are mutually exclusive on the same cell: a satisfied clue
 * (zero remaining) is chord territory, never auto-flag.
 */
export function autoFlag(state: EngineState, row: number, col: number): void {
  if (state.phase !== 'playing') return;
  const { config } = state;
  const cell = state.cells[idx(config, row, col)];
  if (!cell || !cell.revealed || cell.adjacent === 0) return;

  const around = neighbours(config, row, col);
  const flags = around.filter(([r, c]) => state.cells[idx(config, r, c)]!.flagged).length;
  const remaining = cell.adjacent - flags;
  if (remaining <= 0) return;

  const covered = around.filter(([r, c]) => {
    const target = state.cells[idx(config, r, c)]!;
    return !target.revealed && !target.flagged;
  });
  if (covered.length !== remaining) return;

  for (const [r, c] of covered) {
    state.cells[idx(config, r, c)]!.flagged = true;
    state.flagCount++;
  }
}

/**
 * The projection safe to show players: mine positions are hidden unless
 * the game is over. Solo clients hold the full engine anyway (offline
 * cheating is victimless), but online co-op ships only this — the server
 * referee keeps the truth.
 */
export function visibleState(state: EngineState, now: () => number = Date.now): VisibleState {
  const over = state.phase === 'won' || state.phase === 'lost';
  return {
    rows: state.config.rows,
    cols: state.config.cols,
    mines: state.config.mines,
    phase: state.phase,
    flagCount: state.flagCount,
    counter: state.config.mines - state.flagCount,
    elapsedMs: state.startedAt === null
      ? null
      : (state.endedAt ?? now()) - state.startedAt,
    cells: state.cells.map((cell) => {
      if (cell.revealed) {
        if (cell.mine) {
          return { state: 'revealed', mine: true, detonated: cell.detonated || undefined };
        }
        return { state: 'revealed', adjacent: cell.adjacent };
      }
      const base: VisibleCell = { state: cell.flagged ? 'flagged' : 'covered' };
      if (over) {
        if (cell.mine && !cell.flagged) {
          return { state: 'revealed', mine: true, detonated: cell.detonated || undefined };
        }
        if (cell.wrongFlag) return { ...base, wrongFlag: true };
      }
      return base;
    }),
  };
}
