import { describe, expect, it, beforeEach } from 'vitest';
import type { ServerGameModule } from '@pocket-games/protocol';
import { openDatabase } from '../src/db.js';
import { Logger } from '../src/logging.js';
import { RoomManager } from '../src/rooms.js';

const testModule: ServerGameModule = {
  gameId: 'test-game',
  moduleVersion: 1,
  minPlayers: 2,
  maxPlayers: 2,
  trustModel: 'referee',
  reconnectGraceMs: 60_000,
};

function makeManager() {
  const db = openDatabase(':memory:');
  const manager = new RoomManager(db, new Map([['test-game', testModule]]), new Logger('error'), {
    maxRoomsPerIp: 10,
    maxRoomsGlobal: 100,
  });
  return { db, manager };
}

describe('quickplay matchmaking', () => {
  let manager: RoomManager;
  beforeEach(() => {
    manager = makeManager().manager;
  });

  it('creates a public waiting room when nobody is waiting', () => {
    const result = manager.quickplay('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.created).toBe(true);
    expect(result.room.private).toBe(false);
    expect(result.room.lifecycle).toBe('waiting');
  });

  it('matches the second player into the waiting room and starts it', () => {
    const first = manager.quickplay('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    const second = manager.quickplay('test-game', 'player-b-token-0000', 'B', '2.2.2.2');
    if (!first.ok || !second.ok) throw new Error('setup failed');
    expect(second.created).toBe(false);
    expect(second.room.id).toBe(first.room.id);
    expect(second.room.lifecycle).toBe('active'); // full rooms auto-start
    expect(second.seat.index).toBe(1);
  });

  it('creates a fresh room once the queue is full', () => {
    manager.quickplay('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    manager.quickplay('test-game', 'player-b-token-0000', 'B', '2.2.2.2');
    const third = manager.quickplay('test-game', 'player-c-token-0000', 'C', '3.3.3.3');
    if (!third.ok) throw new Error('setup failed');
    expect(third.created).toBe(true);
  });

  it('never matches into private rooms', () => {
    const priv = manager.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1', true);
    if (!priv.ok) throw new Error('setup failed');
    const joined = manager.quickplay('test-game', 'player-b-token-0000', 'B', '2.2.2.2');
    if (!joined.ok) throw new Error('setup failed');
    expect(joined.created).toBe(true);
    expect(joined.room.id).not.toBe(priv.room.id);
  });

  it('auto-start only fires when every seat is filled', () => {
    const threePlayerModule: ServerGameModule = { ...testModule, gameId: 'three-game', maxPlayers: 3 };
    const db = openDatabase(':memory:');
    const mgr = new RoomManager(db, new Map([['three-game', threePlayerModule]]), new Logger('error'), {
      maxRoomsPerIp: 10, maxRoomsGlobal: 100,
    });
    const first = mgr.quickplay('three-game', 'player-a-token-0000', 'A', '1.1.1.1');
    const second = mgr.quickplay('three-game', 'player-b-token-0000', 'B', '2.2.2.2');
    if (!first.ok || !second.ok) throw new Error('setup failed');
    expect(second.room.lifecycle).toBe('waiting'); // seat 3 still open
  });
});

describe('self-match prevention', () => {
  it('never seats a player against their own token', () => {
    const manager = makeManager().manager;
    const first = manager.quickplay('test-game', 'same-token-000000000', 'A', '1.1.1.1');
    const second = manager.quickplay('test-game', 'same-token-000000000', 'A-again', '1.1.1.1');
    if (!first.ok || !second.ok) throw new Error('setup failed');
    // Same room, same seat — a re-queue resumes the wait, never a mirror match.
    expect(second.room.id).toBe(first.room.id);
    expect(second.seat.index).toBe(first.seat.index);
    expect(second.resumed).toBe(true);
    expect(second.room.lifecycle).toBe('waiting'); // NOT started
  });

  it('still matches a genuinely different player normally', () => {
    const manager = makeManager().manager;
    manager.quickplay('test-game', 'same-token-000000000', 'A', '1.1.1.1');
    const other = manager.quickplay('test-game', 'other-token-00000000', 'B', '2.2.2.2');
    if (!other.ok) throw new Error('setup failed');
    expect(other.resumed).toBe(false);
    expect(other.room.lifecycle).toBe('active');
  });
});
