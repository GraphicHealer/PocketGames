/**
 * Server-side statistics: durable per-game tallies and the intake for
 * client-reported offline play. Online games are counted by the server
 * itself on lifecycle transitions; offline-capable clients report their
 * local play counts when connectivity returns, deduplicated by report id
 * so retries never double-count.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export type TallyKind = 'started' | 'completed' | 'reported';

const COLUMN: Record<TallyKind, string> = {
  started: 'games_started',
  completed: 'games_completed',
  reported: 'games_reported',
};

/** Increment a durable tally for a game, creating its row on first use. */
export function incrementTally(db: DatabaseSync, gameId: string, kind: TallyKind, amount = 1): void {
  db.prepare(
    `INSERT INTO game_tallies (game_id, ${COLUMN[kind]}) VALUES (?, ?)
     ON CONFLICT(game_id) DO UPDATE SET
       ${COLUMN[kind]} = ${COLUMN[kind]} + excluded.${COLUMN[kind]},
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(gameId, amount);
}

/**
 * Record a client-reported offline play count. Idempotent: a report id
 * already seen is acknowledged without counting again, because clients
 * retry flushes until the server confirms.
 */
export function recordClientReport(
  db: DatabaseSync,
  reportId: string,
  gameId: string,
  gamesCompleted: number,
): { accepted: boolean; duplicate: boolean } {
  // Counts under one report id only ever increase monotonically (the client
  // keeps incrementing the same pending record until the server confirms).
  // A duplicate retry therefore carries a count at least as high as the
  // recorded one — applying the positive delta closes the race where the
  // first response was lost after the server had already counted.
  const existing = db
    .prepare('SELECT games_completed FROM stats_reports WHERE report_id = ?')
    .get(reportId) as { games_completed: number } | undefined;
  if (existing) {
    const delta = gamesCompleted - existing.games_completed;
    if (delta > 0) {
      db.prepare('UPDATE stats_reports SET games_completed = ? WHERE report_id = ?').run(gamesCompleted, reportId);
      incrementTally(db, gameId, 'reported', delta);
    }
    return { accepted: true, duplicate: true };
  }
  db.prepare('INSERT INTO stats_reports (report_id, game_id, games_completed) VALUES (?, ?, ?)').run(
    reportId,
    gameId,
    gamesCompleted,
  );
  incrementTally(db, gameId, 'reported', gamesCompleted);
  return { accepted: true, duplicate: false };
}

export interface GameTally {
  gameId: string;
  gamesStarted: number;
  gamesCompleted: number;
  gamesReported: number;
}

export function readTallies(db: DatabaseSync): GameTally[] {
  const rows = db
    .prepare('SELECT game_id, games_started, games_completed, games_reported FROM game_tallies')
    .all() as { game_id: string; games_started: number; games_completed: number; games_reported: number }[];
  return rows.map((row) => ({
    gameId: row.game_id,
    gamesStarted: row.games_started,
    gamesCompleted: row.games_completed,
    gamesReported: row.games_reported,
  }));
}

/* ---------------- unique players (HMAC-pseudonymized) ---------------- */

/**
 * The keyed hash of a player token. The secret is generated once and kept
 * in server_meta — inside the same database, which means a stolen backup
 * can still correlate, but the live database never holds raw tokens and
 * casual inspection or exports expose nothing linkable. Rotating the secret
 * (delete the row) forgets all players cleanly.
 */
function playerHashSecret(db: DatabaseSync): string {
  const row = db.prepare("SELECT value FROM server_meta WHERE key = 'player-hash-secret'").get() as
    | { value: string }
    | undefined;
  if (row) return row.value;
  const secret = randomBytes(32).toString('hex');
  db.prepare("INSERT INTO server_meta (key, value) VALUES ('player-hash-secret', ?)").run(secret);
  return secret;
}

export function hashPlayerToken(db: DatabaseSync, playerToken: string): string {
  return createHmac('sha256', playerHashSecret(db)).update(playerToken).digest('hex');
}

/** Record a player sighting. Cheap upsert — called on every room join. */
export function recordPlayerSighting(db: DatabaseSync, playerToken: string): void {
  const hash = hashPlayerToken(db, playerToken);
  db.prepare(
    `INSERT INTO players (token_hash) VALUES (?)
     ON CONFLICT(token_hash) DO UPDATE SET last_seen = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(hash);
}

export function playerCounts(db: DatabaseSync): { total: number; week: number } {
  const total = (db.prepare('SELECT COUNT(*) AS n FROM players').get() as { n: number }).n;
  const week = (
    db
      .prepare("SELECT COUNT(*) AS n FROM players WHERE last_seen >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')")
      .get() as { n: number }
  ).n;
  return { total, week };
}

/* ---------------- peak concurrency ---------------- */

/** Raise the durable high-water mark when live concurrency exceeds it. */
export function notePeakConcurrency(db: DatabaseSync, concurrent: number): void {
  db.prepare(
    `INSERT INTO server_meta (key, value) VALUES ('peak-players', ?)
     ON CONFLICT(key) DO UPDATE SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))`,
  ).run(String(concurrent));
}

export function peakConcurrency(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM server_meta WHERE key = 'peak-players'").get() as
    | { value: string }
    | undefined;
  return row ? parseInt(row.value, 10) || 0 : 0;
}

/* ---------------- outcomes ---------------- */

/** Count one game outcome. The vocabulary belongs to the game. */
export function recordOutcome(db: DatabaseSync, gameId: string, outcome: string): void {
  db.prepare(
    `INSERT INTO game_outcomes (game_id, outcome, count) VALUES (?, ?, 1)
     ON CONFLICT(game_id, outcome) DO UPDATE SET count = count + 1`,
  ).run(gameId, outcome);
}

export function readOutcomes(db: DatabaseSync): Map<string, Record<string, number>> {
  const rows = db.prepare('SELECT game_id, outcome, count FROM game_outcomes').all() as {
    game_id: string;
    outcome: string;
    count: number;
  }[];
  const map = new Map<string, Record<string, number>>();
  for (const row of rows) {
    map.set(row.game_id, { ...(map.get(row.game_id) ?? {}), [row.outcome]: row.count });
  }
  return map;
}
