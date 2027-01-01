/**
 * Tic-tac-toe server referee. The module owns authoritative state; clients
 * only ever see its broadcasts. Validation reuses the same shared rules
 * engine as the client and bots — one implementation, no drift.
 */
import type { ServerGameModule } from '@pocket-games/protocol';
import { applyMove, emptyBoard, evaluate, type Board } from '../shared/rules.js';
import { parseClientPayload, type GameState } from '../shared/protocol.js';

interface RoomState {
  board: Board;
  xSeat: 0 | 1;
  status: 'playing' | 'won' | 'draw';
  winner: 0 | 1 | null;
  line: number[] | null;
  rematchVotes: Set<number>;
  gamesPlayed: number;
}

const rooms = new Map<string, RoomState>();

function freshState(gamesPlayed: number): RoomState {
  return {
    board: emptyBoard(),
    // X alternates between seats across rematches so the same player does
    // not always move first.
    xSeat: (gamesPlayed % 2) as 0 | 1,
    status: 'playing',
    winner: null,
    line: null,
    rematchVotes: new Set(),
    gamesPlayed,
  };
}

function publicState(state: RoomState): GameState {
  return {
    kind: 'state',
    board: state.board,
    xSeat: state.xSeat,
    status: state.status,
    winner: state.winner,
    line: state.line,
    rematchVotes: [...state.rematchVotes],
  };
}

export const module: ServerGameModule = {
  gameId: 'tic-tac-toe',
  moduleVersion: 1,
  minPlayers: 2,
  maxPlayers: 2,
  trustModel: 'referee',
  reconnectGraceMs: 5 * 60 * 1000,

  onRoomStart(ctx, roomId) {
    rooms.set(roomId, freshState(0));
    ctx.broadcast(roomId, publicState(rooms.get(roomId)!));
  },

  onSeatJoin(ctx, roomId, seat) {
    const state = rooms.get(roomId);
    if (state) ctx.sendToSeat(roomId, seat, publicState(state));
  },

  onMessage(ctx, roomId, seat, raw) {
    const state = rooms.get(roomId);
    if (!state) return;
    const payload = parseClientPayload(raw);
    if (!payload) return;

    if (payload.kind === 'move') {
      if (state.status !== 'playing') return;
      // The board stores marks as 0/1 by seat-with-X semantics: X is 0 in
      // the rules engine, so map the physical seat to its mark.
      const mark = seat === state.xSeat ? 0 : 1;
      const seatAsRulesPlayer = mark as 0 | 1;
      const next = applyMove(state.board, payload.cell, seatAsRulesPlayer);
      if (!next) return; // illegal: not their turn, cell taken, game over
      state.board = next;
      state.rematchVotes.clear();

      const result = evaluate(state.board);
      if (result.status === 'won') {
        state.status = 'won';
        // Convert the rules-engine winner (mark) back to the physical seat.
        state.winner = result.seat === 0 ? state.xSeat : ((1 - state.xSeat) as 0 | 1);
        state.line = result.line;
      } else if (result.status === 'draw') {
        state.status = 'draw';
      }
      ctx.broadcast(roomId, publicState(state));
      if (state.status !== 'playing') {
        ctx.finishRoom(
          roomId,
          state.status === 'draw' ? 'draw' : state.winner === state.xSeat ? 'x-win' : 'o-win',
        );
      } else {
        ctx.notifyTurn(roomId, nextTurnSeat(state));
      }
      return;
    }

    // Rematch: both seats must vote; the board resets with X alternating.
    if (state.status === 'playing') return;
    state.rematchVotes.add(seat);
    if (state.rematchVotes.size >= 2) {
      const fresh = freshState(state.gamesPlayed + 1);
      rooms.set(roomId, fresh);
      ctx.broadcast(roomId, publicState(fresh));
    } else {
      ctx.broadcast(roomId, publicState(state));
    }
  },

  onSeatVacated(ctx, roomId, _seat, permanent) {
    if (!permanent) return; // grace period: wait for the reconnect
    const state = rooms.get(roomId);
    if (!state) return;
    state.status = 'won'; // frozen; opponent-left carries the meaning
    ctx.broadcast(roomId, { kind: 'opponent-left' });
    ctx.finishRoom(roomId, 'abandoned');
  },

  serialize(roomId) {
    const state = rooms.get(roomId);
    if (!state) return null;
    return {
      board: state.board,
      xSeat: state.xSeat,
      status: state.status,
      winner: state.winner,
      line: state.line,
      gamesPlayed: state.gamesPlayed,
    };
  },

  restore(_ctx, roomId, snapshot) {
    if (typeof snapshot !== 'object' || snapshot === null) return false;
    const data = snapshot as Record<string, unknown>;
    if (!Array.isArray(data['board']) || data['board'].length !== 9) return false;
    rooms.set(roomId, {
      board: data['board'] as Board,
      xSeat: data['xSeat'] === 1 ? 1 : 0,
      status: data['status'] === 'won' || data['status'] === 'draw' ? data['status'] : 'playing',
      winner: data['winner'] === 0 || data['winner'] === 1 ? data['winner'] : null,
      line: Array.isArray(data['line']) ? (data['line'] as number[]) : null,
      rematchVotes: new Set(),
      gamesPlayed: typeof data['gamesPlayed'] === 'number' ? data['gamesPlayed'] : 0,
    });
    return true;
  },
};

function nextTurnSeat(state: RoomState): number {
  const played = state.board.filter((c) => c !== null).length;
  const rulesTurn = (played % 2) as 0 | 1; // 0 = X to move
  return rulesTurn === 0 ? state.xSeat : ((1 - state.xSeat) as 0 | 1);
}

/** Test hook: reset module state between tests. */
export function resetModuleState(): void {
  rooms.clear();
}
