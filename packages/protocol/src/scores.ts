import { z } from 'zod';

/** Shared contract for the high-score HTTP API. */

export const scoreEntrySchema = z.object({
  rank: z.number().int().min(1),
  displayName: z.string().max(32),
  score: z.number(),
  createdAt: z.string(),
});

export type ScoreEntry = z.infer<typeof scoreEntrySchema>;

export const scoreBoardResponseSchema = z.object({
  gameId: z.string(),
  board: z.string(),
  entries: z.array(scoreEntrySchema).max(10),
});

export type ScoreBoardResponse = z.infer<typeof scoreBoardResponseSchema>;

/* ---------------- score submission ---------------- */

/** What a client sends when submitting a score. */
export const scoreSubmissionSchema = z.object({
  board: z.string().min(1).max(64),
  score: z.number().finite().safe(),
  displayName: z.string().min(1).max(32),
  /** Unique client-generated idempotency key; retries must reuse it. */
  clientScoreId: z.string().min(8).max(64),
  /** Optional provenance: a scored-run token or server-observed match ref. */
  provenance: z
    .object({
      type: z.enum(['scored-run-token', 'match', 'self-reported']),
      ref: z.string().max(128).optional(),
    })
    .optional(),
  /** Minimal gameplay metadata for sanity checks, e.g. duration/move count. */
  meta: z.record(z.string(), z.number()).optional(),
});

export type ScoreSubmission = z.infer<typeof scoreSubmissionSchema>;

/** Response to a submission attempt. */
export const scoreSubmissionResponseSchema = z.object({
  accepted: z.boolean(),
  /** Whether the score made the visible top-10 board. */
  qualified: z.boolean(),
  rank: z.number().int().min(1).optional(),
  reason: z
    .enum(['duplicate', 'filtered-name', 'invalid', 'rate-limited'])
    .optional(),
});

export type ScoreSubmissionResponse = z.infer<typeof scoreSubmissionResponseSchema>;

/** Scored-run token issuance (provenance, not verification). */
export const scoredRunTokenSchema = z.object({
  token: z.string(),
  gameId: z.string(),
  board: z.string(),
  expiresAt: z.string(),
});

export type ScoredRunToken = z.infer<typeof scoredRunTokenSchema>;

/** A manifest-declared score board, as generated into both registries. */
export interface ScoreBoardDef {
  id: string;
  direction: 'asc' | 'desc';
  format: 'integer' | 'time';
}

/** True when score `a` beats score `b` under the board's direction. */
export function beatsScore(direction: 'asc' | 'desc', a: number, b: number): boolean {
  return direction === 'asc' ? a < b : a > b;
}

/** Comparator sorting best-first under the board's direction. */
export function scoreComparator(direction: 'asc' | 'desc'): (a: number, b: number) => number {
  return direction === 'asc' ? (a, b) => a - b : (a, b) => b - a;
}

/**
 * Shared display formatting so the menu, the scores dialog and the server
 * dashboard never disagree about what a number means.
 */
export function formatScore(score: number, format: 'integer' | 'time'): string {
  if (format === 'integer') return score.toLocaleString();
  const tenths = Math.round(score / 100) / 10;
  const minutes = Math.floor(tenths / 60);
  const seconds = tenths - minutes * 60;
  const padded = seconds < 10 ? '0' + seconds.toFixed(1) : seconds.toFixed(1);
  return `${minutes}:${padded}`;
}
