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
