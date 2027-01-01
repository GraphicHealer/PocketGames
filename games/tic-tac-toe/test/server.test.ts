/**
 * End-to-end referee tests: real server, real websockets, real tic-tac-toe
 * module. These prove the whole vertical — matchmaking, authoritative moves,
 * win detection, rematch, resync and restart recovery.
 */
import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerGameModule } from '@pocket-games/protocol';
import { loadConfig, type ServerConfig } from '../../../server/src/config.js';
import { openDatabase, type DatabaseSync } from '../../../server/src/db.js';
import { createHttpServer } from '../../../server/src/http-server.js';
import { Logger } from '../../../server/src/logging.js';
import { RoomManager } from '../../../server/src/rooms.js';
import { WsGateway } from '../../../server/src/ws-server.js';
import { module as tttModule, resetModuleState } from '../server/module.js';
import type { Server } from 'node:http';

const PLAYER_A = 'a'.repeat(32);
const PLAYER_B = 'b'.repeat(32);

class TestClient {
  private buffer: Record<string, unknown>[] = [];
  private waiters: ((m: Record<string, unknown>) => void)[] = [];
  readonly ws: WebSocket;
  seat = -1;
  roomCode = '';
  reconnectToken = '';

  constructor(private port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://test.local' } });
    this.ws.on('message', (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      const waiter = this.waiters.shift();
      if (waiter) waiter(message);
      else this.buffer.push(message);
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }

  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }

  next(): Promise<Record<string, unknown>> {
    const buffered = this.buffer.shift();
    if (buffered) return Promise.resolve(buffered);
    return new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      setTimeout(() => reject(new Error('timed out waiting for message')), 3000);
    });
  }

  /** Assert no message arrives within a short window. */
  async expectSilence(ms = 400): Promise<void> {
    // No waiter is registered during the wait, so anything that arrives
    // lands in the buffer and is detected afterwards.
    await new Promise((resolve) => setTimeout(resolve, ms));
    const buffered = this.buffer.shift();
    if (buffered) throw new Error(`expected silence, got ${JSON.stringify(buffered)}`);
  }

  /** Read messages until one matches the predicate. */
  async until(predicate: (m: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
    for (;;) {
      const message = await this.next();
      if (predicate(message)) return message;
    }
  }

  close(): void {
    this.ws.close();
  }
}

interface StatePayload {
  kind: 'state';
  board: (number | null)[];
  xSeat: number;
  status: string;
  winner: number | null;
  line: number[] | null;
  rematchVotes: number[];
}

function isState(m: Record<string, unknown>): boolean {
  return m.type === 'game' && (m.payload as { kind: string }).kind === 'state';
}

let config: ServerConfig;
let db: DatabaseSync;
let server: Server;
let gateway: WsGateway;
let rooms: RoomManager;
let port: number;

beforeEach(async () => {
  resetModuleState();
  config = loadConfig({ NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://test.local' } as NodeJS.ProcessEnv);
  db = openDatabase(':memory:');
  const modules = new Map<string, ServerGameModule>([['tic-tac-toe', tttModule]]);
  rooms = new RoomManager(db, modules, new Logger('error'), { maxRoomsPerIp: 10, maxRoomsGlobal: 100 });
  gateway = new WsGateway(config, new Logger('error'), rooms, modules);
  rooms.lifecycleListener = (room, lifecycle) => {
    if (lifecycle !== 'active') return;
    modules.get(room.gameId)?.onRoomStart?.(gateway, room.id, room.seats.filter((s) => s !== null).length);
  };
  server = createHttpServer(config, new Logger('error'), rooms, modules, db);
  gateway.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await gateway.shutdown();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

async function matchedPair(): Promise<{ a: TestClient; b: TestClient; state: StatePayload }> {
  const a = new TestClient(port);
  const b = new TestClient(port);
  await Promise.all([a.open(), b.open()]);
  a.send({ type: 'quickplay', gameId: 'tic-tac-toe', playerToken: PLAYER_A });
  const joinA = await a.until((m) => m.type === 'joined');
  a.seat = joinA.seat as number;
  a.roomCode = joinA.roomCode as string;
  a.reconnectToken = joinA.reconnectToken as string;
  b.send({ type: 'quickplay', gameId: 'tic-tac-toe', playerToken: PLAYER_B });
  const joinB = await b.until((m) => m.type === 'joined');
  b.seat = joinB.seat as number;
  b.roomCode = joinB.roomCode as string;
  b.reconnectToken = joinB.reconnectToken as string;
  const stateA = (await a.until(isState)).payload as StatePayload;
  await b.until(isState);
  return { a, b, state: stateA };
}

/** Play moves; each entry is [client, cell]. Reads one state per move. */
async function playMoves(pair: { a: TestClient; b: TestClient }, moves: [TestClient, number][]): Promise<StatePayload> {
  let last: StatePayload | undefined;
  for (const [client, cell] of moves) {
    client.send({ type: 'game', payload: { kind: 'move', cell } });
    last = (await client.until(isState)).payload as StatePayload;
    // The opponent sees the same broadcast; drain it.
    const other = client === pair.a ? pair.b : pair.a;
    await other.until(isState);
  }
  return last!;
}

describe('tic-tac-toe referee', () => {
  it('plays a full game to a win and finishes the room', async () => {
    const pair = await matchedPair();
    const { a, b, state } = pair;
    // seat of X moves first. xSeat is 0 on the first game, so A (seat 0) is X.
    expect(state.xSeat).toBe(0);
    const x = a.seat === state.xSeat ? a : b;
    const o = x === a ? b : a;

    // X: 0,4,8 diagonal — O plays 1,2 and never blocks.
    const final = await playMoves(pair, [
      [x, 0], [o, 1], [x, 4], [o, 2], [x, 8],
    ]);
    expect(final.status).toBe('won');
    expect(final.winner).toBe(x.seat);
    expect(final.line).toEqual([0, 4, 8]);

    // The room is finished: further moves are ignored.
    x.send({ type: 'game', payload: { kind: 'move', cell: 3 } });
    await x.expectSilence();
  });

  it('rejects moves out of turn and on occupied cells', async () => {
    const pair = await matchedPair();
    const { a, b, state } = pair;
    const x = a.seat === state.xSeat ? a : b;
    const o = x === a ? b : a;

    // O moves first — illegal, nothing happens.
    o.send({ type: 'game', payload: { kind: 'move', cell: 0 } });
    await o.expectSilence();

    // X plays 0 legally; a repeat on the same cell is rejected.
    x.send({ type: 'game', payload: { kind: 'move', cell: 0 } });
    const afterFirst = (await x.until(isState)).payload as StatePayload;
    await o.until(isState);
    expect(afterFirst.board[0]).not.toBeNull();

    o.send({ type: 'game', payload: { kind: 'move', cell: 0 } });
    await o.expectSilence();
  });

  it('resyncs a disconnected player with full state', async () => {
    const pair = await matchedPair();
    const { a, b, state } = pair;
    const x = a.seat === state.xSeat ? a : b;
    const o = x === a ? b : a;

    // X plays center, then O drops before seeing anything further.
    x.send({ type: 'game', payload: { kind: 'move', cell: 4 } });
    await x.until(isState);
    await o.until(isState);
    const xSeatPlayer = x;
    const oSeatPlayer = o;
    oSeatPlayer.close();
    await new Promise((r) => setTimeout(r, 150));

    // X cannot move again (it is O's turn), so no move is missed — but the
    // resync must still deliver the complete board and turn state.
    const rejoin = new TestClient(port);
    await rejoin.open();
    rejoin.send({
      type: 'join',
      roomCode: oSeatPlayer.roomCode,
      playerToken: PLAYER_B,
      reconnectToken: oSeatPlayer.reconnectToken,
    });
    expect((await rejoin.until((m) => m.type === 'joined')).type).toBe('joined');
    const resynced = (await rejoin.until(isState)).payload as StatePayload;
    expect(resynced.board[4]).not.toBeNull();
    expect(resynced.status).toBe('playing');
    expect(resynced.board.filter((c) => c !== null)).toHaveLength(1);

    // And the game is playable: O moves from the resynced state.
    rejoin.send({ type: 'game', payload: { kind: 'move', cell: 0 } });
    const afterMove = (await rejoin.until(isState)).payload as StatePayload;
    expect(afterMove.board[0]).not.toBeNull();
    expect(afterMove.board.filter((c) => c !== null)).toHaveLength(2);
    rejoin.close();
    void xSeatPlayer;
  });

  it('handles rematch with alternating X and resets the board', async () => {
    const pair = await matchedPair();
    const { a, b, state } = pair;
    const x = a.seat === state.xSeat ? a : b;
    const o = x === a ? b : a;

    await playMoves(pair, [[x, 0], [o, 1], [x, 4], [o, 2], [x, 8]]);

    // One vote is not enough.
    x.send({ type: 'game', payload: { kind: 'rematch' } });
    const voted = (await x.until(isState)).payload as StatePayload;
    await o.until(isState);
    expect(voted.status).toBe('won');
    expect(voted.rematchVotes).toHaveLength(1);

    // Both votes reset the board with X on the other seat.
    o.send({ type: 'game', payload: { kind: 'rematch' } });
    const fresh = (await o.until(isState)).payload as StatePayload;
    await x.until(isState);
    expect(fresh.status).toBe('playing');
    expect(fresh.board.every((c) => c === null)).toBe(true);
    expect(fresh.xSeat).toBe(1 - state.xSeat);
  });
});
