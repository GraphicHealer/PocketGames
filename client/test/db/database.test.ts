import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteDB } from 'idb';
import { closePocketGamesDB } from '../../src/db/database.js';
import {
  forgetSeat,
  getOrCreatePlayerToken,
  getSeat,
  listSaves,
  readSave,
  rememberSeat,
  storeToken,
  takeToken,
  writeSave,
} from '../../src/db/database.js';

describe('client database', () => {
  beforeEach(async () => {
    await closePocketGamesDB();
    await deleteDB('pocket-games');
  });

  it('creates a stable player token once', async () => {
    const first = await getOrCreatePlayerToken();
    const second = await getOrCreatePlayerToken();
    expect(first).toBe(second);
    expect(first.length).toBeGreaterThan(16);
  });

  it('remembers and retrieves seat credentials by room code', async () => {
    await rememberSeat({
      roomCode: 'ABCDEF',
      gameId: 'tic-tac-toe',
      playerToken: 'pt',
      reconnectToken: 'rt',
      updatedAt: Date.now(),
    });
    const seat = await getSeat('abcdef'); // case-insensitive lookup
    expect(seat?.reconnectToken).toBe('rt');
    await forgetSeat('ABCDEF');
    expect(await getSeat('ABCDEF')).toBeUndefined();
  });

  it('stores and lists saves per game', async () => {
    await writeSave('testgame', 'auto', { board: [1, 2] }, 1);
    await writeSave('testgame', 'auto2', { board: [3] }, 1);
    await writeSave('othergame', 'auto', { board: [] }, 1);
    const save = await readSave('testgame', 'auto');
    expect(save?.state).toEqual({ board: [1, 2] });
    expect(await listSaves('testgame')).toHaveLength(2);
  });

  it('takes valid tokens and skips expired ones', async () => {
    await storeToken({ token: 'expired', gameId: 'g', board: 'b', expiresAt: new Date(Date.now() - 1000).toISOString() });
    await storeToken({ token: 'fresh', gameId: 'g', board: 'b', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    const taken = await takeToken('g', 'b');
    expect(taken?.token).toBe('fresh');
    expect(await takeToken('g', 'b')).toBeUndefined();
  });
});
