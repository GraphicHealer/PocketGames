/**
 * Offline play-count reporting. Games call recordGameCompleted() for
 * completions the server cannot see (local and bot play — never online,
 * which the server counts itself). Counts accumulate in IndexedDB and
 * flush when connectivity exists, idempotently by report id: retries are
 * safe, and the server applies positive deltas so nothing is lost even if
 * a confirmation goes missing mid-flight.
 */
import { serverOrigin } from './server-origin.js';
import { clearPendingStats, incrementPendingStats, pendingStats } from './db/database.js';

export async function recordGameCompleted(gameId: string): Promise<void> {
  try {
    await incrementPendingStats(gameId);
  } catch {
    // Persistence failure loses at most a statistic — never disrupt play.
  }
  void flushStatsReports().catch(() => {});
}

export interface StatsFlushResult {
  flushed: number;
  remaining: number;
}

export async function flushStatsReports(
  fetchImpl: typeof fetch = fetch,
  origin: string = serverOrigin(),
): Promise<StatsFlushResult> {
  const pending = await pendingStats();
  if (!origin || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return { flushed: 0, remaining: pending.length };
  }
  let flushed = 0;
  for (const record of pending) {
    try {
      const response = await fetchImpl(`${origin}/api/stats/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameId: record.gameId,
          reportId: record.reportId,
          gamesCompleted: record.count,
        }),
      });
      if (response.ok) {
        // Server confirmed — including duplicate acknowledgements, which
        // mean an earlier flush already landed. Either way: stop retrying.
        await clearPendingStats(record.gameId);
        flushed++;
      } else if (response.status === 422) {
        // Permanent rejection — the count is undeliverable, drop it.
        await clearPendingStats(record.gameId);
        flushed++;
      } else {
        break; // transient: stop hammering, keep the rest for later
      }
    } catch {
      break;
    }
  }
  return { flushed, remaining: pending.length - flushed };
}

/** Wire automatic flushing on reconnect and startup, like the score queue. */
export function startStatsSync(): () => void {
  const flush = (): void => {
    void flushStatsReports().catch(() => {});
  };
  window.addEventListener('online', flush);
  flush();
  return () => window.removeEventListener('online', flush);
}
