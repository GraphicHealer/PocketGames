import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteDB } from 'idb';
import { closePocketGamesDB } from '../../src/db/database.js';
import { enqueueScore, pendingScores } from '../../src/db/database.js';
import { flushScoreQueue } from '../../src/db/score-sync.js';

const submission = (id: string) => ({
  board: 'standard',
  score: 100,
  displayName: 'Player',
  clientScoreId: id,
});

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('offline score queue', () => {
  beforeEach(async () => {
    await closePocketGamesDB();
    await deleteDB('pocket-games');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('flushes queued scores in order and removes them', async () => {
    await enqueueScore('testgame', submission('q-1'));
    await enqueueScore('testgame', submission('q-2'));
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { accepted: true, qualified: true }));
    const result = await flushScoreQueue(fetchMock as typeof fetch, 'http://server.test');
    expect(result.flushed).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await pendingScores()).toHaveLength(0);
  });

  it('keeps entries when the server is unreachable and stops early', async () => {
    await enqueueScore('testgame', submission('q-3'));
    await enqueueScore('testgame', submission('q-4'));
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('network down'));
    const result = await flushScoreQueue(fetchMock as typeof fetch, 'http://server.test');
    expect(result.flushed).toBe(0);
    expect(result.remaining).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1); // stopped after first failure
    expect(await pendingScores()).toHaveLength(2);
  });

  it('drops permanent rejections instead of retrying forever', async () => {
    await enqueueScore('testgame', submission('q-5'));
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(422, { accepted: false, reason: 'filtered-name' }));
    const result = await flushScoreQueue(fetchMock as typeof fetch, 'http://server.test');
    expect(result.flushed).toBe(1);
    expect(await pendingScores()).toHaveLength(0);
  });

  it('does nothing without a configured server origin', async () => {
    await enqueueScore('testgame', submission('q-6'));
    const result = await flushScoreQueue(vi.fn() as unknown as typeof fetch, '');
    expect(result.flushed).toBe(0);
    expect(result.remaining).toBe(1);
  });
});
