/**
 * Stats tallies: durable counting semantics. The critical correctness
 * property is that finishRoom calls — not lifecycle transitions — count
 * completions, because a room hosting five rematches is five games.
 */
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerGameModule } from '@pocket-games/protocol';
import { loadConfig, type ServerConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createHttpServer } from '../src/http-server.js';
import { Logger } from '../src/logging.js';
import { RoomManager } from '../src/rooms.js';
import {
  incrementTally,
  notePeakConcurrency,
  peakConcurrency,
  playerCounts,
  readOutcomes,
  readTallies,
  recordClientReport,
  recordOutcome,
  recordPlayerSighting,
} from '../src/stats.js';
import { WsGateway } from '../src/ws-server.js';
import type { Server } from 'node:http';

const PLAYER_A = 'a'.repeat(32);
const PLAYER_B = 'b'.repeat(32);

describe('tally storage', () => {
  it('increments counters atomically from zero', () => {
    const db = openDatabase(':memory:');
    incrementTally(db, 'game-x', 'started');
    incrementTally(db, 'game-x', 'completed');
    incrementTally(db, 'game-x', 'completed');
    incrementTally(db, 'game-x', 'reported', 5);
    const [row] = readTallies(db);
    expect(row).toMatchObject({ gameId: 'game-x', gamesStarted: 1, gamesCompleted: 2, gamesReported: 5 });
    db.close();
  });

  it('dedupes client reports by report id', () => {
    const db = openDatabase(':memory:');
    const first = recordClientReport(db, 'report-0000000000001', 'game-x', 4);
    const retry = recordClientReport(db, 'report-0000000000001', 'game-x', 4);
    expect(first).toEqual({ accepted: true, duplicate: false });
    expect(retry).toEqual({ accepted: true, duplicate: true });
    expect(readTallies(db)[0]?.gamesReported).toBe(4); // not 8
    db.close();
  });
});

describe('finishRoom counting over websocket', () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  it('counts every finishRoom call as a completed game', async () => {
    const config: ServerConfig = loadConfig({ NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://test.local' });
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());

    let finishCount = 0;
    const countingModule: ServerGameModule = {
      gameId: 'count-game',
      moduleVersion: 1,
      minPlayers: 2,
      maxPlayers: 2,
      trustModel: 'referee',
      reconnectGraceMs: 60_000,
      onMessage(ctx, roomId) {
        // Any payload ends a game; three messages simulate game + two rematches.
        if (finishCount < 3) {
          finishCount++;
          ctx.finishRoom(roomId);
        }
      },
    };

    const modules = new Map([['count-game', countingModule]]);
    const rooms = new RoomManager(db, modules, new Logger('error'), { maxRoomsPerIp: 10, maxRoomsGlobal: 100 });
    const gateway = new WsGateway(config, new Logger('error'), rooms, modules, db);
    const server: Server = createHttpServer(config, new Logger('error'), rooms, modules, db);
    gateway.attach(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(async () => {
      await gateway.shutdown();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    const port = (server.address() as AddressInfo).port;

    const connect = (token: string) =>
      new Promise<WebSocket>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'http://test.local' } });
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'quickplay', gameId: 'count-game', playerToken: token }));
          resolve(ws);
        });
      });
    const a = await connect(PLAYER_A);
    const b = await connect(PLAYER_B);
    cleanups.push(() => { a.close(); b.close(); });
    await new Promise((r) => setTimeout(r, 300));

    // Three game-ends in the same room (game + two rematches).
    for (let i = 0; i < 3; i++) {
      a.send(JSON.stringify({ type: 'game', payload: { end: true } }));
      await new Promise((r) => setTimeout(r, 120));
    }
    await new Promise((r) => setTimeout(r, 200));

    const [row] = readTallies(db);
    expect(row?.gamesCompleted).toBe(3); // NOT 1 — rematches are games
    expect(row?.gamesStarted).toBe(0); // lifecycle listener not wired in this harness
  });
});

describe('POST /api/stats/report', () => {
  const cleanups: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()!();
  });

  it('accepts, dedupes and rejects invalid reports', async () => {
    const config: ServerConfig = loadConfig({ NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://test.local' });
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());
    const rooms = new RoomManager(db, new Map(), new Logger('error'), { maxRoomsPerIp: 10, maxRoomsGlobal: 100 });
    const server: Server = createHttpServer(config, new Logger('error'), rooms, new Map(), db);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(async () => new Promise<void>((resolve) => server.close(() => resolve())));
    const port = (server.address() as AddressInfo).port;

    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/stats/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    // tic-tac-toe is in the generated catalog (allGameIds)
    const valid = { gameId: 'tic-tac-toe', reportId: 'r'.repeat(20), gamesCompleted: 2 };
    expect((await post(valid)).status).toBe(201);
    expect((await post(valid)).status).toBe(200); // duplicate acknowledged
    expect((await post({ ...valid, reportId: 's'.repeat(20), gamesCompleted: 0 })).status).toBe(422);
    expect((await post({ ...valid, reportId: 't'.repeat(20), gameId: 'not-a-game' })).status).toBe(422);

    const stats = await (await fetch(`http://127.0.0.1:${port}/api/stats`)).json() as {
      games: { gameId: string; tallies: { gamesReported: number } }[];
    };
    expect(stats.games.find((g) => g.gameId === 'tic-tac-toe')?.tallies.gamesReported).toBe(2);
  });
});

describe('unique players', () => {
  it('counts distinct tokens exactly, repeats do not multiply', () => {
    const db = openDatabase(':memory:');
    recordPlayerSighting(db, 'token-alpha-0000000000000000');
    recordPlayerSighting(db, 'token-alpha-0000000000000000');
    recordPlayerSighting(db, 'token-beta-00000000000000000');
    expect(playerCounts(db).total).toBe(2);
    expect(playerCounts(db).week).toBe(2);
    db.close();
  });

  it('never stores the raw token', () => {
    const db = openDatabase(':memory:');
    const raw = 'token-secret-000000000000000';
    recordPlayerSighting(db, raw);
    const rows = db.prepare('SELECT token_hash FROM players').all() as { token_hash: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toBe(raw);
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    db.close();
  });
});

describe('peak concurrency', () => {
  it('keeps the high-water mark, never drops', () => {
    const db = openDatabase(':memory:');
    notePeakConcurrency(db, 3);
    notePeakConcurrency(db, 7);
    notePeakConcurrency(db, 2);
    expect(peakConcurrency(db)).toBe(7);
    db.close();
  });
});

describe('outcomes', () => {
  it('tallies outcome vocabulary per game without interpretation', () => {
    const db = openDatabase(':memory:');
    recordOutcome(db, 'tic-tac-toe', 'x-win');
    recordOutcome(db, 'tic-tac-toe', 'x-win');
    recordOutcome(db, 'tic-tac-toe', 'draw');
    recordOutcome(db, 'other-game', 'victory');
    const outcomes = readOutcomes(db);
    expect(outcomes.get('tic-tac-toe')).toEqual({ 'x-win': 2, draw: 1 });
    expect(outcomes.get('other-game')).toEqual({ victory: 1 });
    db.close();
  });
});
