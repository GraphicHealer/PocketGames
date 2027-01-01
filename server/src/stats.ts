/**
 * Server-side statistics: durable per-game tallies and the intake for
 * client-reported offline play. Online games are counted by the server
 * itself on lifecycle transitions; offline-capable clients report their
 * local play counts when connectivity returns, deduplicated by report id
 * so retries never double-count.
 */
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
