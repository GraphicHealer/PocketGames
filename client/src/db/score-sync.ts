/**
 * Offline score synchronization. Submissions attempted while offline (or
 * against an unreachable server) land in the local queue with their
 * idempotency key and flush in order when connectivity returns. The server
 * treats the idempotency key as authoritative, so a flush that retries a
 * submission the server already saw is harmless.
 */
import type { ScoreSubmission, ScoreSubmissionResponse } from '@pocket-games/protocol';
import { serverOrigin } from '../server-origin.js';
import {
  enqueueScore,
  markQueueAttempt,
  pendingScores,
  removeQueuedScore,
  type QueuedScore,
} from './database.js';

export interface SubmitResult {
  outcome: 'submitted' | 'queued' | 'rejected' | 'no-server';
  response?: ScoreSubmissionResponse;
}

/**
 * Submit a score now if possible, queue it for later if the network or
 * server is unavailable. Permanent rejections (invalid, filtered name) are
 * reported, not queued — retrying them would never succeed.
 */
export async function submitScore(gameId: string, submission: ScoreSubmission): Promise<SubmitResult> {
  const origin = serverOrigin();
  if (!origin) return { outcome: 'no-server' };

  try {
    const response = await postScore(origin, gameId, submission);
    if (response.ok) {
      return { outcome: 'submitted', response: await response.json() };
    }
    if (response.status === 422 || response.status === 404) {
      return { outcome: 'rejected', response: await response.json() };
    }
    // 429/5xx: transient — queue for the next flush.
    await enqueueScore(gameId, submission);
    return { outcome: 'queued' };
  } catch {
    await enqueueScore(gameId, submission);
    return { outcome: 'queued' };
  }
}

function postScore(origin: string, gameId: string, submission: ScoreSubmission): Promise<Response> {
  return fetch(`${origin}/api/scores/${encodeURIComponent(gameId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(submission),
  });
}

export interface FlushResult {
  flushed: number;
  remaining: number;
}

/**
 * Flush queued scores oldest-first. Stops at the first transient failure:
 * the queue is ordered, and hammering a struggling server helps nobody.
 * Permanent rejections are dropped from the queue — they will never
 * succeed, and the score is simply lost, which is the correct outcome for
 * e.g. a filtered name.
 */
export async function flushScoreQueue(
  fetchImpl: typeof fetch = fetch,
  origin: string = serverOrigin(),
): Promise<FlushResult> {
  if (!origin) return { flushed: 0, remaining: (await pendingScores()).length };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { flushed: 0, remaining: (await pendingScores()).length };
  }

  const queue = await pendingScores();
  queue.sort((a, b) => a.queuedAt - b.queuedAt);
  let flushed = 0;
  let remaining = 0;

  for (const record of queue) {
    const outcome = await flushOne(record, fetchImpl, origin);
    if (outcome === 'done') {
      flushed++;
    } else if (outcome === 'dropped') {
      flushed++;
    } else {
      // transient failure: count the rest as remaining and stop
      remaining = queue.length - flushed;
      break;
    }
  }
  return { flushed, remaining };
}

async function flushOne(
  record: QueuedScore,
  fetchImpl: typeof fetch,
  origin: string,
): Promise<'done' | 'dropped' | 'retry-later'> {
  try {
    await markQueueAttempt(record.clientScoreId);
    const response = await fetchImpl(`${origin}/api/scores/${encodeURIComponent(record.gameId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record.submission),
    });
    if (response.ok || response.status === 422) {
      // 2xx: accepted (or duplicate). 422: permanent — drop it.
      await removeQueuedScore(record.clientScoreId);
      return response.ok ? 'done' : 'dropped';
    }
    return 'retry-later';
  } catch {
    return 'retry-later';
  }
}

/**
 * Wire automatic flushing: on reconnect and once at startup. Returns an
 * unsubscribe function.
 */
export function startScoreQueueSync(): () => void {
  const flush = (): void => {
    void flushScoreQueue().catch(() => {});
  };
  window.addEventListener('online', flush);
  flush();
  return () => window.removeEventListener('online', flush);
}
