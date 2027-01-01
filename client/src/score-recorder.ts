/**
 * Score recording for games with high-score boards. One call does the right
 * thing in every connectivity state: the score lands in the offline-visible
 * local top-10 immediately, and — only if it actually makes that board —
 * goes to the server, queueing automatically when offline. The local board
 * doubles as the filter for what is worth submitting at all, which is what
 * the user means by "sent in and filtered": nobody needs the network
 * traffic of a score that would not make any leaderboard anywhere.
 */
import type { ScoreSubmission } from '@pocket-games/protocol';
import { recordLocalScore } from './db/database.js';
import { submitScore } from './db/score-sync.js';
import { boardDef } from './registry.js';

export interface RecordResult {
  /** Whether the score made the local top-10. */
  qualified: boolean;
  /** Server outcome when submission was attempted; absent when filtered out. */
  submission?: 'submitted' | 'queued' | 'rejected' | 'no-server';
}

export async function recordScore(
  gameId: string,
  board: string,
  score: number,
  displayName: string,
  options: { provenanceToken?: string } = {},
): Promise<RecordResult> {
  const clientScoreId = crypto.randomUUID();
  const def = boardDef(gameId, board);
  const qualified = await recordLocalScore(gameId, board, { clientScoreId, score, displayName }, def.direction);
  if (!qualified) return { qualified };

  const submission: ScoreSubmission = {
    board,
    score,
    displayName,
    clientScoreId,
    provenance: options.provenanceToken
      ? { type: 'scored-run-token', ref: options.provenanceToken }
      : { type: 'self-reported' },
  };
  const result = await submitScore(gameId, submission);
  return { qualified, submission: result.outcome };
}
