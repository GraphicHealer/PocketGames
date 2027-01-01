import { describe, expect, it, beforeEach } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db.js';
import {
  cleanupScoredRunTokens,
  issueScoredRunToken,
  isOffensiveName,
  normalizeName,
  submitScore,
} from '../src/scores.js';

function seed(db: DatabaseSync, n: number): void {
  for (let i = 1; i <= n; i++) {
    db.prepare(
      `INSERT INTO high_scores (game_id, board, score, display_name, provenance_type, provenance_ref, client_score_id)
       VALUES ('gg', 'main', ?, 'Seed', 'self-reported', NULL, ?)`,
    ).run(i * 100, `seed-${i}`);
  }
}

describe('score submission', () => {
  let db: DatabaseSync;
  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  it('accepts a qualifying score and reports rank', () => {
    seed(db, 3);
    const result = submitScore(db, 'gg', {
      board: 'main', score: 250, displayName: 'Winner', clientScoreId: 'client-0001',
    });
    expect(result.accepted).toBe(true);
    expect(result.qualified).toBe(true);
    expect(result.rank).toBe(2); // 300 > 250 > 200
  });

  it('discards non-qualifying scores once the board is full', () => {
    seed(db, 10);
    const result = submitScore(db, 'gg', {
      board: 'main', score: 50, displayName: 'Loser', clientScoreId: 'client-0002',
    });
    expect(result.accepted).toBe(true);
    expect(result.qualified).toBe(false);
    const count = db.prepare("SELECT COUNT(*) AS n FROM high_scores WHERE game_id = 'gg'").get() as { n: number };
    expect(count.n).toBe(10);
  });

  it('keeps only top 10 after inserting a better score', () => {
    seed(db, 10);
    const result = submitScore(db, 'gg', {
      board: 'main', score: 1500, displayName: 'Champion', clientScoreId: 'client-0003',
    });
    expect(result.rank).toBe(1);
    const rows = db.prepare("SELECT score FROM high_scores WHERE game_id = 'gg' ORDER BY score DESC").all() as { score: number }[];
    expect(rows).toHaveLength(10);
    expect(rows[0]!.score).toBe(1500);
    expect(rows.at(-1)!.score).toBe(200); // 100 got trimmed
  });

  it('is idempotent under retry with the same clientScoreId', () => {
    seed(db, 3);
    const submission = { board: 'main', score: 250, displayName: 'Retry', clientScoreId: 'client-0004' };
    const first = submitScore(db, 'gg', submission);
    const second = submitScore(db, 'gg', submission);
    expect(second.reason).toBe('duplicate');
    expect(second.rank).toBe(first.rank);
    const count = db.prepare("SELECT COUNT(*) AS n FROM high_scores WHERE game_id = 'gg'").get() as { n: number };
    expect(count.n).toBe(4);
  });

  it('consumes scored-run tokens once and downgrades invalid ones', () => {
    seed(db, 3);
    const issued = issueScoredRunToken(db, 'gg', 'main');
    const submission = {
      board: 'main', score: 250, displayName: 'Proven', clientScoreId: 'client-0005',
      provenance: { type: 'scored-run-token' as const, ref: issued.token },
    };
    const result = submitScore(db, 'gg', submission);
    expect(result.accepted).toBe(true);
    const row = db.prepare("SELECT provenance_type FROM high_scores WHERE client_score_id = 'client-0005'").get() as { provenance_type: string };
    expect(row.provenance_type).toBe('scored-run-token');

    // Reusing the consumed token downgrades to self-reported rather than rejecting.
    const second = submitScore(db, 'gg', {
      ...submission, clientScoreId: 'client-0006', score: 240,
    });
    expect(second.accepted).toBe(true);
    const row2 = db.prepare("SELECT provenance_type FROM high_scores WHERE client_score_id = 'client-0006'").get() as { provenance_type: string };
    expect(row2.provenance_type).toBe('self-reported');
  });

  it('rejects tokens for the wrong board', () => {
    seed(db, 3);
    const issued = issueScoredRunToken(db, 'gg', 'other-board');
    const result = submitScore(db, 'gg', {
      board: 'main', score: 250, displayName: 'Sneaky', clientScoreId: 'client-0007',
      provenance: { type: 'scored-run-token', ref: issued.token },
    });
    expect(result.accepted).toBe(true);
    const row = db.prepare("SELECT provenance_type FROM high_scores WHERE client_score_id = 'client-0007'").get() as { provenance_type: string };
    expect(row.provenance_type).toBe('self-reported');
  });

  it('cleans up used and expired tokens', () => {
    const issued = issueScoredRunToken(db, 'gg', 'main');
    seed(db, 1);
    submitScore(db, 'gg', {
      board: 'main', score: 500, displayName: 'T', clientScoreId: 'client-0008',
      provenance: { type: 'scored-run-token', ref: issued.token },
    });
    cleanupScoredRunTokens(db);
    const count = db.prepare('SELECT COUNT(*) AS n FROM scored_run_tokens').get() as { n: number };
    expect(count.n).toBe(0);
  });
});

describe('display-name filtering', () => {
  it('normalizes whitespace, control characters and length', () => {
    expect(normalizeName('  spaced   out  ')).toBe('spaced out');
    expect(normalizeName('abcd')).toBe('abcd');
    expect(normalizeName('x'.repeat(40))).toHaveLength(32);
    expect(normalizeName('   ')).toBeNull();
  });

  it('blocks offensive names', () => {
    expect(isOffensiveName('shit')).toBe(true);
    expect(isOffensiveName('Friendly Player')).toBe(false);
  });

  it('rejects offensive submissions without persisting them', () => {
    const db = openDatabase(':memory:');
    const result = submitScore(db, 'gg', {
      board: 'main', score: 100, displayName: 'fuck', clientScoreId: 'client-0009',
    });
    expect(result.accepted).toBe(false);
    expect(result.reason).toBe('filtered-name');
    const count = db.prepare('SELECT COUNT(*) AS n FROM high_scores').get() as { n: number };
    expect(count.n).toBe(0);
  });
});
