/**
 * Game-domain protocol for tic-tac-toe: the payloads inside the core's
 * opaque game envelopes. The server referee broadcasts authoritative state;
 * clients never trust each other.
 */
import type { Board } from './rules.js';

/** Client → server. */
export type ClientPayload = { kind: 'move'; cell: number } | { kind: 'rematch' };

export function parseClientPayload(raw: unknown): ClientPayload | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const payload = raw as Record<string, unknown>;
  if (payload['kind'] === 'move' && typeof payload['cell'] === 'number') {
    const cell = payload['cell'];
    if (Number.isInteger(cell) && cell >= 0 && cell <= 8) return { kind: 'move', cell };
    return null;
  }
  if (payload['kind'] === 'rematch') return { kind: 'rematch' };
  return null;
}

/** Server → client: full authoritative state, small enough to send whole. */
export interface GameState {
  kind: 'state';
  board: Board;
  /** Which seat plays X (and therefore moves first). Alternates on rematch. */
  xSeat: 0 | 1;
  status: 'playing' | 'won' | 'draw';
  winner: 0 | 1 | null;
  line: number[] | null;
  /** Seats that have voted for a rematch. */
  rematchVotes: number[];
}

/** Server → client: the opponent permanently left; the game is over. */
export interface OpponentLeft {
  kind: 'opponent-left';
}

export type ServerPayload = GameState | OpponentLeft;
