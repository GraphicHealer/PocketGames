/**
 * One small SQLite database, kept clear by default: durable top-10 scores
 * plus ephemeral room, scored-run token and push-subscription state in
 * separate tables with separate retention rules. Uses node:sqlite to keep
 * the image free of native build tooling.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE high_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id TEXT NOT NULL,
        board TEXT NOT NULL,
        score INTEGER NOT NULL,
        display_name TEXT NOT NULL,
        provenance_type TEXT,
        provenance_ref TEXT,
        client_score_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE (game_id, board, client_score_id)
      );
      CREATE INDEX idx_high_scores_board ON high_scores (game_id, board, score DESC);

      CREATE TABLE rooms (
        room_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        lifecycle TEXT NOT NULL,
        state_snapshot TEXT,
        module_version INTEGER,
        snapshot_version INTEGER,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        expires_at TEXT
      );

      CREATE TABLE scored_run_tokens (
        token TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        board TEXT NOT NULL,
        issued_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        expires_at TEXT NOT NULL,
        used_at TEXT
      );

      CREATE TABLE push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        player_token TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        keys_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
    `,
  },
  {
    version: 2,
    sql: `
      -- Durable per-game tallies. Rooms are ephemeral and deleted on sweep,
      -- so anything the dashboard shows all-time must live here. started/
      -- completed are observed by the server itself (online play); reported
      -- is the sum of client-reported offline play.
      CREATE TABLE game_tallies (
        game_id TEXT PRIMARY KEY,
        games_started INTEGER NOT NULL DEFAULT 0,
        games_completed INTEGER NOT NULL DEFAULT 0,
        games_reported INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      -- Idempotency keys for client stats reports: a retrying client must
      -- never double-count. Reports are tiny and kept indefinitely.
      CREATE TABLE stats_reports (
        report_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        games_completed INTEGER NOT NULL,
        received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
    `,
  },
  {
    version: 3,
    sql: `
      -- Unique players, privacy-hardened: only a keyed HMAC of the player
      -- token is stored, never the token itself. The key lives in
      -- server_meta; rotating it forgets all players, which is the intended
      -- expiry mechanism. Counting distinct players is exact, but the table
      -- cannot be used to correlate a player with anything else.
      CREATE TABLE players (
        token_hash TEXT PRIMARY KEY,
        first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );

      -- Server-level key/value state: the player-hashing secret, the
      -- all-time peak concurrency high-water mark.
      CREATE TABLE server_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Per-game outcome tallies. The outcome vocabulary belongs to each
      -- game (x-win, draw, abandoned...) — the core counts whatever modules
      -- report and never interprets it.
      CREATE TABLE game_outcomes (
        game_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (game_id, outcome)
      );
    `,
  },
];

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')))',
  );
  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(migration.version);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
