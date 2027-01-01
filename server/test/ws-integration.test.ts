import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerGameModule } from '@pocket-games/protocol';
import { loadConfig, type ServerConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createHttpServer } from '../src/http-server.js';
import { Logger } from '../src/logging.js';
import { RoomManager } from '../src/rooms.js';
import { recordPlayerSighting } from '../src/stats.js';
import { WsGateway } from '../src/ws-server.js';
import type { Server } from 'node:http';

const testModule: ServerGameModule = {
  gameId: 'test-game',
  moduleVersion: 1,
  minPlayers: 2,
  maxPlayers: 2,
  trustModel: 'relay',
  reconnectGraceMs: 60_000,
};

const PLAYER_A = 'a'.repeat(32);
const PLAYER_B = 'b'.repeat(32);

let config: ServerConfig;
let server: Server;
let gateway: WsGateway;
let port: number;
let cleanups: (() => Promise<void> | void)[];

function connectWs(origin?: string): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: origin ? { Origin: origin } : {},
  });
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    ws.once('message', (data) => resolve(JSON.parse(String(data))));
    ws.once('error', reject);
    setTimeout(() => reject(new Error('timed out waiting for message')), 3000);
  });
}

/** Buffering ws test client: messages never get lost between awaits. */
class TestClient {
  private buffer: Record<string, unknown>[] = [];
  private waiters: ((m: Record<string, unknown>) => void)[] = [];
  readonly ws: WebSocket;

  constructor(port: number, origin = 'http://test.local') {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: origin } });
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

  close(): void {
    this.ws.close();
  }
}

function waitOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
}

beforeEach(async () => {
  cleanups = [];
  config = loadConfig({ NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://test.local' } as NodeJS.ProcessEnv);
  const db = openDatabase(':memory:');
  cleanups.push(() => db.close());
  const modules = new Map([['test-game', testModule]]);
  const rooms = new RoomManager(db, modules, new Logger('error'), {
    maxRoomsPerIp: 10,
    maxRoomsGlobal: 100,
  });
  gateway = new WsGateway(config, new Logger('error'), rooms, modules);
  server = createHttpServer(config, new Logger('error'), rooms, modules, db);
  gateway.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await gateway.shutdown();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const cleanup of cleanups) await cleanup();
});

describe('WebSocket gateway', () => {
  it('rejects connections from disallowed origins', async () => {
    const ws = connectWs('http://evil.example');
    await expect(waitOpen(ws)).rejects.toThrow();
  });

  it('accepts connections from allowed origins', async () => {
    const ws = connectWs('http://test.local');
    await waitOpen(ws);
    ws.close();
  });

  it('answers ping with pong', async () => {
    const ws = connectWs('http://test.local');
    await waitOpen(ws);
    ws.send(JSON.stringify({ type: 'ping' }));
    const msg = await nextMessage(ws);
    expect(msg.type).toBe('pong');
    ws.close();
  });

  it('rejects malformed messages without crashing', async () => {
    const ws = connectWs('http://test.local');
    await waitOpen(ws);
    ws.send('this is not json');
    const msg = await nextMessage(ws);
    expect(msg).toMatchObject({ type: 'error', code: 'malformed' });

    ws.send(JSON.stringify({ type: 'join' }));
    const msg2 = await nextMessage(ws);
    expect(msg2).toMatchObject({ type: 'error', code: 'malformed' });
    ws.close();
  });

  it('serves health and version endpoints', async () => {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    const version = await fetch(`http://127.0.0.1:${port}/api/version`);
    const body = await version.json();
    expect(body).toHaveProperty('protocol');
    expect(body.modules).toHaveLength(1);
  });

  it('creates a room, joins by code and relays game messages with sequence numbers', async () => {
    const wsA = connectWs('http://test.local');
    await waitOpen(wsA);
    wsA.send(JSON.stringify({ type: 'create', gameId: 'test-game', playerToken: PLAYER_A }));
    const joinedA = await nextMessage(wsA);
    expect(joinedA.type).toBe('joined');
    expect(joinedA.roomCode).toMatch(/^[A-Z2-9]{6}$/);

    const wsB = connectWs('http://test.local');
    await waitOpen(wsB);
    wsB.send(
      JSON.stringify({ type: 'join', roomCode: joinedA.roomCode, playerToken: PLAYER_B }),
    );
    const joinedB = await nextMessage(wsB);
    expect(joinedB.type).toBe('joined');
    expect(joinedB.seat).toBe(1);

    // A sends a game payload; B receives it with seq and fromSeat.
    const incoming = nextMessage(wsB);
    wsA.send(JSON.stringify({ type: 'game', payload: { move: 'x3' } }));
    const relayed = await incoming;
    expect(relayed).toMatchObject({ type: 'game', seq: 1, fromSeat: 0 });
    expect(relayed.payload).toEqual({ move: 'x3' });

    wsA.close();
    wsB.close();
  });

  it('rejects joins to unknown rooms', async () => {
    const ws = connectWs('http://test.local');
    await waitOpen(ws);
    ws.send(JSON.stringify({ type: 'join', roomCode: 'NOROOM', playerToken: PLAYER_A }));
    const msg = await nextMessage(ws);
    expect(msg).toMatchObject({ type: 'error', code: 'room-not-found' });
    ws.close();
  });

  it('newest connection for a seat displaces the older one', async () => {
    const wsA = connectWs('http://test.local');
    await waitOpen(wsA);
    wsA.send(JSON.stringify({ type: 'create', gameId: 'test-game', playerToken: PLAYER_A }));
    const joinedA = await nextMessage(wsA);

    // Same seat reconnects from a second tab with its reconnect token.
    const wsA2 = connectWs('http://test.local');
    await waitOpen(wsA2);
    wsA2.send(
      JSON.stringify({
        type: 'join',
        roomCode: joinedA.roomCode,
        playerToken: PLAYER_A,
        reconnectToken: joinedA.reconnectToken,
      }),
    );

    const displaced = await nextMessage(wsA);
    expect(displaced).toMatchObject({ type: 'error', code: 'opened-elsewhere' });

    const resumed = await nextMessage(wsA2);
    expect(resumed).toMatchObject({ type: 'joined', seat: 0 });
    wsA2.close();
  });
});

describe('quickplay over websocket', () => {
  it('matches two players into the same room and notifies the waiter', async () => {
    const wsA = connectWs('http://test.local');
    cleanups.push(() => wsA.close());
    await waitOpen(wsA);
    wsA.send(JSON.stringify({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_A }));
    const helloA = await nextMessage(wsA);
    expect(helloA.type).toBe('joined');
    expect(helloA.seat).toBe(0);

    const wsB = connectWs('http://test.local');
    cleanups.push(() => wsB.close());
    await waitOpen(wsB);
    wsB.send(JSON.stringify({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_B }));

    // B joins the same room; A is notified that an opponent arrived.
    const [helloB, notifyA] = await Promise.all([nextMessage(wsB), nextMessage(wsA)]);
    expect(helloB.type).toBe('joined');
    expect(helloB.room).toBe(helloA.room);
    expect(helloB.seat).toBe(1);
    expect(notifyA.type).toBe('game');
    expect((notifyA.payload as { kind: string }).kind).toBe('opponent-joined');
  });

  it('reports unknown games cleanly', async () => {
    const ws = connectWs('http://test.local');
    cleanups.push(() => ws.close());
    await waitOpen(ws);
    ws.send(JSON.stringify({ type: 'quickplay', gameId: 'no-such-game', playerToken: PLAYER_A }));
    const reply = await nextMessage(ws);
    expect(reply.type).toBe('error');
  });
});

describe('trust model isolation and module hooks', () => {
  const refereeModule: ServerGameModule = {
    gameId: 'referee-game',
    moduleVersion: 1,
    minPlayers: 2,
    maxPlayers: 2,
    trustModel: 'referee',
    reconnectGraceMs: 60_000,
    onRoomStart(ctx, roomId) {
      ctx.broadcast(roomId, { kind: 'started' });
    },
    onSeatJoin(ctx, roomId, seat, resumed) {
      ctx.sendToSeat(roomId, seat, { kind: 'state-sync', resumed });
    },
    onMessage(ctx, roomId, seat, payload) {
      // The referee re-broadcasts a validated form; raw payloads must never leak.
      ctx.broadcast(roomId, { kind: 'validated', from: seat, payload });
    },
  };

  async function setupRefereeRoom() {
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());
    const modules = new Map([['referee-game', refereeModule]]);
    const rooms = new RoomManager(db, modules, new Logger('error'), {
      maxRoomsPerIp: 10,
      maxRoomsGlobal: 100,
    });
    const refereeGateway = new WsGateway(config, new Logger('error'), rooms, modules);
    rooms.lifecycleListener = (room, lifecycle) => {
      if (lifecycle !== 'active') return;
      const module = modules.get(room.gameId);
      module?.onRoomStart?.(refereeGateway, room.id, room.seats.filter((s) => s !== null).length);
    };
    const httpServer = createHttpServer(config, new Logger('error'), rooms, modules, db);
    refereeGateway.attach(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    cleanups.push(async () => {
      await refereeGateway.shutdown();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });
    return (httpServer.address() as AddressInfo).port;
  }

  it('fires onRoomStart when the room fills and syncs joining seats', async () => {
    const refereePort = await setupRefereeRoom();
    const a = new TestClient(refereePort);
    cleanups.push(() => a.close());
    await a.open();
    a.send({ type: 'quickplay', gameId: 'referee-game', playerToken: PLAYER_A });
    expect((await a.next()).type).toBe('joined');
    const syncA = await a.next();
    expect((syncA.payload as { kind: string }).kind).toBe('state-sync');
    expect((syncA.payload as { resumed: boolean }).resumed).toBe(false);

    const b = new TestClient(refereePort);
    cleanups.push(() => b.close());
    await b.open();
    b.send({ type: 'quickplay', gameId: 'referee-game', playerToken: PLAYER_B });
    expect((await b.next()).type).toBe('joined');
    const syncB = await b.next();
    expect((syncB.payload as { kind: string }).kind).toBe('state-sync');

    // B filled the room: A receives the referee start broadcast.
    const startedA = await a.next();
    expect((startedA.payload as { kind: string }).kind).toBe('started');
  });

  it('never relays raw payloads for referee games, only module broadcasts', async () => {
    const refereePort = await setupRefereeRoom();
    const a = new TestClient(refereePort);
    const b = new TestClient(refereePort);
    cleanups.push(() => { a.close(); b.close(); });
    await Promise.all([a.open(), b.open()]);
    a.send({ type: 'quickplay', gameId: 'referee-game', playerToken: PLAYER_A });
    await a.next(); // joined
    await a.next(); // state-sync
    b.send({ type: 'quickplay', gameId: 'referee-game', playerToken: PLAYER_B });
    await b.next(); // joined
    await b.next(); // state-sync
    await a.next(); // started broadcast
    await a.next(); // opponent-joined control message

    a.send({ type: 'game', payload: { evil: true } });
    const received = await b.next();
    const payload = received.payload as { kind: string; payload?: { evil?: boolean }; evil?: boolean };
    expect(payload.kind).toBe('validated');
    // The raw client payload is nested inside the referee's own envelope —
    // it never arrives as a bare relayed message impersonating game state.
    expect(payload.evil).toBeUndefined();
  });

  it('marks resumed seats so modules can resync them', async () => {
    const refereePort = await setupRefereeRoom();
    const a = new TestClient(refereePort);
    cleanups.push(() => a.close());
    await a.open();
    a.send({ type: 'quickplay', gameId: 'referee-game', playerToken: PLAYER_A });
    const joined = await a.next();
    const roomCode = joined.roomCode as string;
    const reconnectToken = joined.reconnectToken as string;
    await a.next(); // state-sync

    // Drop and resume with the stored credentials.
    a.close();
    await new Promise((r) => setTimeout(r, 100));
    const a2 = new TestClient(refereePort);
    cleanups.push(() => a2.close());
    await a2.open();
    a2.send({ type: 'join', roomCode, playerToken: PLAYER_A, reconnectToken });
    expect((await a2.next()).type).toBe('joined');
    const resync = await a2.next();
    expect((resync.payload as { kind: string }).kind).toBe('state-sync');
    expect((resync.payload as { resumed: boolean }).resumed).toBe(true);
  });
});

describe('player sightings', () => {
  async function setupSightingRoom() {
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());
    const modules = new Map([['test-game', testModule]]);
    const rooms = new RoomManager(db, modules, new Logger('error'), {
      maxRoomsPerIp: 10,
      maxRoomsGlobal: 100,
    });
    const sightingGateway = new WsGateway(config, new Logger('error'), rooms, modules, db);
    // Mirrors the production wiring in index.ts: sightings land at
    // activation for seated players, never for waiting-room passers-by.
    rooms.lifecycleListener = (room, lifecycle) => {
      if (lifecycle !== 'active') return;
      for (const seat of room.seats) {
        if (seat) recordPlayerSighting(db, seat.playerToken);
      }
    };
    const httpServer = createHttpServer(config, new Logger('error'), rooms, modules, db);
    sightingGateway.attach(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    cleanups.push(async () => {
      await sightingGateway.shutdown();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });
    const count = () =>
      (db.prepare('SELECT COUNT(*) AS n FROM players').get() as { n: number }).n;
    return { port: (httpServer.address() as AddressInfo).port, count };
  }

  it('a lone quickplay waiter records nobody', async () => {
    const { port: p, count } = await setupSightingRoom();
    const a = new TestClient(p);
    cleanups.push(() => a.close());
    await a.open();
    a.send({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_A });
    expect((await a.next()).type).toBe('joined');
    await new Promise((r) => setTimeout(r, 100));
    expect(count()).toBe(0);
  });

  it('activation records every seated player exactly once', async () => {
    const { port: p, count } = await setupSightingRoom();
    const a = new TestClient(p);
    const b = new TestClient(p);
    cleanups.push(() => { a.close(); b.close(); });
    await Promise.all([a.open(), b.open()]);
    a.send({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_A });
    await a.next();
    b.send({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_B });
    await b.next();
    await new Promise((r) => setTimeout(r, 100));
    expect(count()).toBe(2);
  });

  it('reconnects never multiply rows', async () => {
    const { port: p, count } = await setupSightingRoom();
    const a = new TestClient(p);
    const b = new TestClient(p);
    cleanups.push(() => { a.close(); b.close(); });
    await Promise.all([a.open(), b.open()]);
    a.send({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_A });
    const joined = await a.next();
    b.send({ type: 'quickplay', gameId: 'test-game', playerToken: PLAYER_B });
    await b.next();
    await new Promise((r) => setTimeout(r, 100));
    expect(count()).toBe(2);

    // A drops and resumes into the active room.
    a.close();
    await new Promise((r) => setTimeout(r, 100));
    const a2 = new TestClient(p);
    cleanups.push(() => a2.close());
    await a2.open();
    a2.send({
      type: 'join',
      roomCode: joined.roomCode,
      playerToken: PLAYER_A,
      reconnectToken: joined.reconnectToken,
    });
    expect((await a2.next()).type).toBe('joined');
    await new Promise((r) => setTimeout(r, 100));
    expect(count()).toBe(2);
  });
});
