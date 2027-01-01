import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { createHttpServer } from '../src/http-server.js';
import { Logger } from '../src/logging.js';
import { RoomManager } from '../src/rooms.js';
import type { Server } from 'node:http';

let db: DatabaseSync;
let server: Server;
let port: number;

function seedScore(gameId: string, board: string, name: string, score: number, clientId: string): void {
  db.prepare(
    `INSERT INTO high_scores (game_id, board, score, display_name, client_score_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(gameId, board, score, name, clientId);
}

beforeEach(async () => {
  const config = loadConfig({ NODE_ENV: 'test', ALLOWED_ORIGINS: 'http://test.local' } as NodeJS.ProcessEnv);
  db = openDatabase(':memory:');
  const rooms = new RoomManager(db, new Map(), new Logger('error'), {
    maxRoomsPerIp: 10,
    maxRoomsGlobal: 100,
  });
  server = createHttpServer(config, new Logger('error'), rooms, new Map(), db);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

describe('GET /api/scores/:gameId', () => {
  it('returns entries ranked highest-first', async () => {
    seedScore('minesweeper', 'standard', 'Low', 100, 's1');
    seedScore('minesweeper', 'standard', 'High', 900, 's2');
    seedScore('minesweeper', 'standard', 'Mid', 500, 's3');

    const res = await fetch(`http://127.0.0.1:${port}/api/scores/minesweeper?board=standard`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.entries.map((e: { displayName: string }) => e.displayName)).toEqual([
      'High',
      'Mid',
      'Low',
    ]);
    expect(body.entries[0].rank).toBe(1);
  });

  it('limits boards to 10 entries', async () => {
    for (let i = 0; i < 15; i++) seedScore('testgame', 'b', `P${i}`, i * 100, `id${i}`);
    const res = await fetch(`http://127.0.0.1:${port}/api/scores/testgame?board=b`);
    const body = await res.json();
    expect(body.entries).toHaveLength(10);
    expect(body.entries[0].score).toBe(1400);
  });

  it('separates boards within a game', async () => {
    seedScore('testgame', 'easy', 'EasyPlayer', 100, 'e1');
    seedScore('testgame', 'hard', 'HardPlayer', 200, 'h1');
    const res = await fetch(`http://127.0.0.1:${port}/api/scores/testgame?board=easy`);
    const body = await res.json();
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0].displayName).toBe('EasyPlayer');
  });

  it('returns an empty board for unknown games', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/scores/nope?board=standard`);
    expect(res.status).toBe(200);
    expect((await res.json()).entries).toEqual([]);
  });

  it('rejects missing board params', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/scores/minesweeper`);
    expect(res.status).toBe(400);
  });

  it('does not match paths outside the scores shape', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/scores/`);
    expect(res.status).toBe(404);
  });
});
