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

/**
 * The offline-visible leaderboard: a game's local top-10 per board. Entries
 * are written whether or not the server is reachable — offline play must
 * still show records — and double as the filter for what is worth
 * submitting at all.
 */
export interface LocalScoreEntry {
  /** `${gameId}/${board}/${clientScoreId}` primary key. */
  key: string;
  /** `${gameId}/${board}` — the indexed grouping for board listings. */
  boardKey: string;
  gameId: string;
  board: string;
  clientScoreId: string;
  score: number;
  displayName: string;
  createdAt: number;
}

/**
 * Offline play counts waiting for server confirmation. One record per game;
 * the report id is stable across retries so the server can dedupe, and the
 * count only grows until confirmation deletes the record.
 */
export interface StatsPendingRecord {
  gameId: string;
  count: number;
  reportId: string;
  updatedAt: number;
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
  'local-scores': {
    key: string;
    value: LocalScoreEntry;
    indexes: { 'by-board': string };
  };
  'stats-pending': { key: string; value: StatsPendingRecord };
}

const DB_NAME = 'pocket-games';
const DB_VERSION = 2;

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
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('identity', { keyPath: 'key' });
        db.createObjectStore('seats', { keyPath: 'roomCode' });
        const saves = db.createObjectStore('saves', { keyPath: 'key' });
        saves.createIndex('by-game', 'gameId');
        db.createObjectStore('score-queue', { keyPath: 'clientScoreId' });
        db.createObjectStore('scored-run-tokens', { keyPath: 'token' });
      }
      if (oldVersion < 2) {
        const localScores = db.createObjectStore('local-scores', { keyPath: 'key' });
        localScores.createIndex('by-board', 'boardKey');
        db.createObjectStore('stats-pending', { keyPath: 'gameId' });
      }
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

/* ---------------- local top-10 ---------------- */

/**
 * Record a score in the offline-visible leaderboard, keeping the top 10 per
 * game+board. Returns true when the score made the board — the caller uses
 * that to decide whether the score is worth submitting to the server at
 * all, which is what keeps junk-volume submissions off the network.
 */
export async function recordLocalScore(
  gameId: string,
  board: string,
  entry: { clientScoreId: string; score: number; displayName: string },
  direction: 'asc' | 'desc' = 'desc',
): Promise<boolean> {
  const db = await openPocketGamesDB();
  const boardKey = `${gameId}/${board}`;
  const key = `${boardKey}/${entry.clientScoreId}`;
  await db.put('local-scores', {
    key,
    boardKey,
    gameId,
    board,
    clientScoreId: entry.clientScoreId,
    score: entry.score,
    displayName: entry.displayName,
    createdAt: Date.now(),
  });

  const all = await db.getAllFromIndex('local-scores', 'by-board', boardKey);
  all.sort((a, b) => (direction === 'asc' ? a.score - b.score : b.score - a.score) || a.createdAt - b.createdAt);
  const kept = all.slice(0, 10);
  for (const excess of all.slice(10)) {
    await db.delete('local-scores', excess.key);
  }
  return kept.some((e) => e.key === key);
}

/** The local top-10 for a game+board, best first. */
export async function localTopScores(
  gameId: string,
  board: string,
  direction: 'asc' | 'desc' = 'desc',
): Promise<LocalScoreEntry[]> {
  const db = await openPocketGamesDB();
  const all = await db.getAllFromIndex('local-scores', 'by-board', `${gameId}/${board}`);
  all.sort((a, b) => (direction === 'asc' ? a.score - b.score : b.score - a.score) || a.createdAt - b.createdAt);
  return all;
}

/* ---------------- stats reporting ---------------- */

/** Increment the unreported offline-play count for a game. */
export async function incrementPendingStats(gameId: string): Promise<void> {
  const db = await openPocketGamesDB();
  const existing = await db.get('stats-pending', gameId);
  if (existing) {
    existing.count += 1;
    existing.updatedAt = Date.now();
    await db.put('stats-pending', existing);
  } else {
    await db.put('stats-pending', {
      gameId,
      count: 1,
      reportId: crypto.randomUUID(),
      updatedAt: Date.now(),
    });
  }
}

export async function pendingStats(): Promise<StatsPendingRecord[]> {
  const db = await openPocketGamesDB();
  return db.getAll('stats-pending');
}

/** Confirmation received: the count is on the server, drop the record. */
export async function clearPendingStats(gameId: string): Promise<void> {
  const db = await openPocketGamesDB();
  await db.delete('stats-pending', gameId);
}
