/**
 * High-score submission service. Casual top-10 boards: non-qualifying
 * submissions are evaluated and discarded, only displayed rows persist.
 * Provenance is abuse friction, never verification — determined users can
 * still fake client-side results, and offline scores stay acceptable as
 * self-reported because offline play must be able to feed the leaderboard.
 */
import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  englishDataset,
  englishRecommendedTransformers,
  RegExpMatcher,
} from 'obscenity';
import type { ScoreSubmission, ScoreSubmissionResponse } from '@pocket-games/protocol';

const BOARD_SIZE = 10;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // offline prefetch window

const matcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

/**
 * Normalize a public score name: Unicode NFC, strip control characters,
 * collapse whitespace. Returns null when nothing usable remains.
 */
export function normalizeName(name: string): string | null {
  const normalized = name
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
  return normalized.length > 0 ? normalized : null;
}

/** Server-side offensive-name filtering; one layer, never perfect. */
export function isOffensiveName(name: string): boolean {
  return matcher.hasMatch(name);
}

export interface SubmissionResult extends ScoreSubmissionResponse {
  httpStatus: number;
}

export function submitScore(
  db: DatabaseSync,
  gameId: string,
  submission: ScoreSubmission,
  direction: 'asc' | 'desc' = 'desc',
): SubmissionResult {
  const displayName = normalizeName(submission.displayName);
  if (!displayName) {
    return { accepted: false, qualified: false, reason: 'invalid', httpStatus: 422 };
  }
  if (isOffensiveName(displayName)) {
    return { accepted: false, qualified: false, reason: 'filtered-name', httpStatus: 422 };
  }

  // Idempotency: a retry of the same submission reports the existing state.
  const existing = db
    .prepare('SELECT id, score FROM high_scores WHERE game_id = ? AND board = ? AND client_score_id = ?')
    .get(gameId, submission.board, submission.clientScoreId) as
    | { id: number; score: number }
    | undefined;
  if (existing) {
    const rank = rankOf(db, gameId, submission.board, existing.id, direction);
    return {
      accepted: true,
      qualified: rank !== null,
      rank: rank ?? undefined,
      reason: 'duplicate',
      httpStatus: 200,
    };
  }

  // Provenance: consume a scored-run token when one is presented. Invalid or
  // expired tokens do not reject the score — they downgrade it to
  // self-reported, because provenance is friction rather than verification.
  let provenanceType: string = submission.provenance?.type ?? 'self-reported';
  let provenanceRef: string | null = submission.provenance?.ref ?? null;
  if (submission.provenance?.type === 'scored-run-token' && submission.provenance.ref) {
    provenanceType = consumeScoredRunToken(db, submission.provenance.ref, gameId, submission.board)
      ? 'scored-run-token'
      : 'self-reported';
    if (provenanceType === 'self-reported') provenanceRef = null;
  }

  const cmp = direction === 'asc' ? '<' : '>';
  const betterCount = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM high_scores WHERE game_id = ? AND board = ? AND score ${cmp} ?`)
      .get(gameId, submission.board, submission.score) as { n: number }
  ).n;
  const qualifies = betterCount < BOARD_SIZE;

  if (!qualifies) {
    // Evaluated and discarded: nothing persists for non-qualifying scores.
    return { accepted: true, qualified: false, httpStatus: 200 };
  }

  const result = db
    .prepare(
      `INSERT INTO high_scores (game_id, board, score, display_name, provenance_type, provenance_ref, client_score_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(gameId, submission.board, submission.score, displayName, provenanceType, provenanceRef, submission.clientScoreId);

  // Top-10-only retention: trim anything beyond the board size.
  const order = direction === 'asc' ? 'ASC' : 'DESC';
  db.prepare(
    `DELETE FROM high_scores WHERE game_id = ? AND board = ? AND id NOT IN (
       SELECT id FROM high_scores WHERE game_id = ? AND board = ?
       ORDER BY score ${order}, id ASC LIMIT ?
     )`,
  ).run(gameId, submission.board, gameId, submission.board, BOARD_SIZE);

  const rank = rankOf(db, gameId, submission.board, Number(result.lastInsertRowid), direction);
  return { accepted: true, qualified: true, rank: rank ?? undefined, httpStatus: 201 };
}

function rankOf(db: DatabaseSync, gameId: string, board: string, id: number, direction: 'asc' | 'desc'): number | null {
  const order = direction === 'asc' ? 'ASC' : 'DESC';
  const rows = db
    .prepare(`SELECT id FROM high_scores WHERE game_id = ? AND board = ? ORDER BY score ${order}, id ASC LIMIT ?`)
    .all(gameId, board, BOARD_SIZE) as { id: number }[];
  const index = rows.findIndex((r) => r.id === id);
  return index === -1 ? null : index + 1;
}

export function issueScoredRunToken(
  db: DatabaseSync,
  gameId: string,
  board: string,
): { token: string; gameId: string; board: string; expiresAt: string } {
  const token = randomBytes(24).toString('base64url');
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MS).toISOString();
  db.prepare(
    'INSERT INTO scored_run_tokens (token, game_id, board, expires_at) VALUES (?, ?, ?, ?)',
  ).run(token, gameId, board, expiresAt);
  return { token, gameId, board, expiresAt };
}

function consumeScoredRunToken(db: DatabaseSync, token: string, gameId: string, board: string): boolean {
  const row = db
    .prepare('SELECT game_id, board, expires_at, used_at FROM scored_run_tokens WHERE token = ?')
    .get(token) as { game_id: string; board: string; expires_at: string; used_at: string | null } | undefined;
  if (!row || row.used_at !== null) return false;
  if (row.game_id !== gameId || row.board !== board) return false;
  if (new Date(row.expires_at).getTime() < Date.now()) return false;
  db.prepare("UPDATE scored_run_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE token = ?").run(token);
  return true;
}

/** Token state is ephemeral: clean up after use or expiry. */
export function cleanupScoredRunTokens(db: DatabaseSync): void {
  db.prepare(
    "DELETE FROM scored_run_tokens WHERE used_at IS NOT NULL OR expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')",
  ).run();
}
