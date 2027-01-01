import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteDB } from 'idb';
import {
  clearPendingStats,
  closePocketGamesDB,
  incrementPendingStats,
  localTopScores,
  pendingStats,
  recordLocalScore,
} from '../../src/db/database.js';
import { flushStatsReports } from '../../src/stats-reporter.js';

const ORIGIN = 'http://test.server';

describe('local top-10', () => {
  beforeEach(async () => {
    await closePocketGamesDB();
    await deleteDB('pocket-games');
  });

  it('keeps the best ten per board, best first', async () => {
    for (let i = 1; i <= 12; i++) {
      await recordLocalScore('game-x', 'standard', {
        clientScoreId: `id-${i}`,
        score: i * 100,
        displayName: 'P',
      });
    }
    const top = await localTopScores('game-x', 'standard');
    expect(top).toHaveLength(10);
    expect(top[0]?.score).toBe(1200);
    expect(top[9]?.score).toBe(300);
  });

  it('reports whether the score made the board', async () => {
    await recordLocalScore('game-x', 'standard', { clientScoreId: 'best', score: 500, displayName: 'P' });
    const made = await recordLocalScore('game-x', 'standard', { clientScoreId: 'ok', score: 600, displayName: 'P' });
    expect(made).toBe(true);
    for (let i = 0; i < 10; i++) {
      await recordLocalScore('game-x', 'standard', { clientScoreId: `filler-${i}`, score: 1000 + i, displayName: 'P' });
    }
    const missed = await recordLocalScore('game-x', 'standard', { clientScoreId: 'weak', score: 1, displayName: 'P' });
    expect(missed).toBe(false);
  });

  it('keeps boards separate', async () => {
    await recordLocalScore('game-x', 'easy', { clientScoreId: 'a', score: 100, displayName: 'P' });
    await recordLocalScore('game-x', 'hard', { clientScoreId: 'b', score: 200, displayName: 'P' });
    expect((await localTopScores('game-x', 'easy')).map((e) => e.score)).toEqual([100]);
    expect((await localTopScores('game-x', 'hard')).map((e) => e.score)).toEqual([200]);
  });
});

describe('stats reporting', () => {
  beforeEach(async () => {
    await closePocketGamesDB();
    await deleteDB('pocket-games');
  });

  it('accumulates counts per game under a stable report id', async () => {
    await incrementPendingStats('tic-tac-toe');
    await incrementPendingStats('tic-tac-toe');
    await incrementPendingStats('tic-tac-toe');
    const [record] = await pendingStats();
    expect(record?.count).toBe(3);
    expect(record?.reportId).toBeTruthy();
    const idAfter = (await pendingStats())[0]?.reportId;
    expect(idAfter).toBe(record?.reportId); // stable across increments
  });

  it('flushes reports and clears confirmed records', async () => {
    await incrementPendingStats('tic-tac-toe');
    await incrementPendingStats('tic-tac-toe');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    const result = await flushStatsReports(fetchMock as unknown as typeof fetch, ORIGIN);
    expect(result.flushed).toBe(1);
    expect(await pendingStats()).toHaveLength(0);

    const body = JSON.parse((fetchMock.mock.calls[0] as unknown[])[1]!.body as string);
    expect(body).toMatchObject({ gameId: 'tic-tac-toe', gamesCompleted: 2 });
    expect(typeof body.reportId).toBe('string');
  });

  it('keeps records when the server is unreachable', async () => {
    await incrementPendingStats('tic-tac-toe');
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const result = await flushStatsReports(fetchMock as unknown as typeof fetch, ORIGIN);
    expect(result.flushed).toBe(0);
    expect(await pendingStats()).toHaveLength(1);
  });

  it('drops permanently rejected records', async () => {
    await incrementPendingStats('tic-tac-toe');
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 422 });
    const result = await flushStatsReports(fetchMock as unknown as typeof fetch, ORIGIN);
    expect(result.flushed).toBe(1);
    expect(await pendingStats()).toHaveLength(0);
  });

  it('does nothing without a configured origin', async () => {
    await incrementPendingStats('tic-tac-toe');
    const fetchMock = vi.fn();
    const result = await flushStatsReports(fetchMock as unknown as typeof fetch, '');
    expect(result.flushed).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clearPendingStats removes only the target game', async () => {
    await incrementPendingStats('game-a');
    await incrementPendingStats('game-b');
    await clearPendingStats('game-a');
    const remaining = await pendingStats();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.gameId).toBe('game-b');
  });
});
