/**
 * Client persistence: identity, room seat credentials, solo saves, the
 * offline score queue and prefetched scored-run tokens. IndexedDB is the
 * durable choice — it survives longer than localStorage under browser
 * storage pressure and is what the reconnection design assumes.
 *
 * The offline score queue is the piece that makes offline play able to
 * feed leaderboards: submissions made while offline are queued locally
 * with their idempotency key and flushed when connectivity returns, and
 * the server's idempotency handling makes retries safe.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ScoreSubmission } from '@pocket-games/protocol';

export interface SeatRecord {
  roomCode: string;
  gameId: string;
  playerToken: string;
  reconnectToken: string;
  displayName?: string;
  updatedAt: number;
}

export interface SaveRecord {
  /** `${gameId}/${slot}` primary key. */
  key: string;
  gameId: string;
  slot: string;
  /** Opaque game-domain serialized state. */
  state: unknown;
  stateVersion: number;
  updatedAt: number;
}

export interface QueuedScore {
  /** The idempotency key doubles as the queue primary key. */
  clientScoreId: string;
  gameId: string;
  submission: ScoreSubmission;
  queuedAt: number;
  attempts: number;
}

export interface PrefetchedToken {
  token: string;
  gameId: string;
  board: string;
  expiresAt: string;
}

interface PocketGamesDB extends DBSchema {
  identity: { key: string; value: { key: string; value: string } };
  seats: { key: string; value: SeatRecord };
  saves: {
    key: string;
    value: SaveRecord;
    indexes: { 'by-game': string };
  };
  'score-queue': { key: string; value: QueuedScore };
  'scored-run-tokens': { key: string; value: PrefetchedToken };
}

const DB_NAME = 'pocket-games';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<PocketGamesDB>> | null = null;

/** Close and reset the cached connection — test teardown and recovery. */
export async function closePocketGamesDB(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise.catch(() => null);
    db?.close();
    dbPromise = null;
  }
}

export function openPocketGamesDB(): Promise<IDBPDatabase<PocketGamesDB>> {
  dbPromise ??= openDB<PocketGamesDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore('identity', { keyPath: 'key' });
      db.createObjectStore('seats', { keyPath: 'roomCode' });
      const saves = db.createObjectStore('saves', { keyPath: 'key' });
      saves.createIndex('by-game', 'gameId');
      db.createObjectStore('score-queue', { keyPath: 'clientScoreId' });
      db.createObjectStore('scored-run-tokens', { keyPath: 'token' });
    },
  });
  return dbPromise;
}

/* ---------------- identity ---------------- */

/** Stable per-device anonymous player token, created once. */
export async function getOrCreatePlayerToken(): Promise<string> {
  const db = await openPocketGamesDB();
  const existing = await db.get('identity', 'playerToken');
  if (existing) return existing.value;
  const value = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '');
  await db.put('identity', { key: 'playerToken', value });
  return value;
}

/* ---------------- seat credentials ---------------- */

export async function rememberSeat(record: SeatRecord): Promise<void> {
  const db = await openPocketGamesDB();
  await db.put('seats', record);
}

export async function getSeat(roomCode: string): Promise<SeatRecord | undefined> {
  const db = await openPocketGamesDB();
  return db.get('seats', roomCode.toUpperCase());
}

export async function forgetSeat(roomCode: string): Promise<void> {
  const db = await openPocketGamesDB();
  await db.delete('seats', roomCode.toUpperCase());
}

/** Seats for games still in progress, for a per-device "your games" list. */
export async function listSeats(): Promise<SeatRecord[]> {
  const db = await openPocketGamesDB();
  return db.getAll('seats');
}

/* ---------------- solo saves ---------------- */

export async function writeSave(gameId: string, slot: string, state: unknown, stateVersion: number): Promise<void> {
  const db = await openPocketGamesDB();
  await db.put('saves', {
    key: `${gameId}/${slot}`,
    gameId,
    slot,
    state,
    stateVersion,
    updatedAt: Date.now(),
  });
}

export async function readSave(gameId: string, slot: string): Promise<SaveRecord | undefined> {
  const db = await openPocketGamesDB();
  return db.get('saves', `${gameId}/${slot}`);
}

export async function deleteSave(gameId: string, slot: string): Promise<void> {
  const db = await openPocketGamesDB();
  await db.delete('saves', `${gameId}/${slot}`);
}

export async function listSaves(gameId: string): Promise<SaveRecord[]> {
  const db = await openPocketGamesDB();
  return db.getAllFromIndex('saves', 'by-game', gameId);
}

/* ---------------- offline score queue ---------------- */

export async function enqueueScore(gameId: string, submission: ScoreSubmission): Promise<void> {
  const db = await openPocketGamesDB();
  await db.put('score-queue', {
    clientScoreId: submission.clientScoreId,
    gameId,
    submission,
    queuedAt: Date.now(),
    attempts: 0,
  });
}

export async function pendingScores(): Promise<QueuedScore[]> {
  const db = await openPocketGamesDB();
  return db.getAll('score-queue');
}

export async function removeQueuedScore(clientScoreId: string): Promise<void> {
  const db = await openPocketGamesDB();
  await db.delete('score-queue', clientScoreId);
}

export async function markQueueAttempt(clientScoreId: string): Promise<void> {
  const db = await openPocketGamesDB();
  const record = await db.get('score-queue', clientScoreId);
  if (record) await db.put('score-queue', { ...record, attempts: record.attempts + 1 });
}

/* ---------------- scored-run token prefetch ---------------- */

export async function storeToken(token: PrefetchedToken): Promise<void> {
  const db = await openPocketGamesDB();
  await db.put('scored-run-tokens', token);
}

/** Take a valid unused token for a game/board, removing it from the store. */
export async function takeToken(gameId: string, board: string): Promise<PrefetchedToken | undefined> {
  const db = await openPocketGamesDB();
  const all = await db.getAll('scored-run-tokens');
  const now = Date.now();
  for (const token of all) {
    if (token.gameId === gameId && token.board === board && new Date(token.expiresAt).getTime() > now) {
      await db.delete('scored-run-tokens', token.token);
      return token;
    }
  }
  return undefined;
}

/** Drop expired tokens; runs opportunistically. */
export async function pruneExpiredTokens(): Promise<void> {
  const db = await openPocketGamesDB();
  const all = await db.getAll('scored-run-tokens');
  const now = Date.now();
  for (const token of all) {
    if (new Date(token.expiresAt).getTime() <= now) {
      await db.delete('scored-run-tokens', token.token);
    }
  }
}
