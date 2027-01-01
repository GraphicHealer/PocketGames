import { describe, expect, it, beforeEach } from 'vitest';
import type { ServerGameModule } from '@pocket-games/protocol';
import { openDatabase } from '../src/db.js';
import { Logger } from '../src/logging.js';
import { generateRoomCode, RoomManager } from '../src/rooms.js';
import type { DatabaseSync } from 'node:sqlite';

const testModule: ServerGameModule = {
  gameId: 'test-game',
  moduleVersion: 1,
  minPlayers: 2,
  maxPlayers: 2,
  trustModel: 'relay',
  reconnectGraceMs: 60_000,
};

let db: DatabaseSync;
let rooms: RoomManager;

beforeEach(() => {
  db = openDatabase(':memory:');
  rooms = new RoomManager(db, new Map([['test-game', testModule]]), new Logger('error'), {
    maxRoomsPerIp: 10,
    maxRoomsGlobal: 100,
  });
});

describe('generateRoomCode', () => {
  it('uses an unambiguous alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
      expect(code).not.toMatch(/[01OIL]/);
    }
  });
});

describe('RoomManager', () => {
  it('creates a room with the creator in seat 0', () => {
    const result = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.seat.index).toBe(0);
    expect(result.room.lifecycle).toBe('waiting');
    expect(result.room.code).toHaveLength(6);
  });

  it('rejects unknown games', () => {
    const result = rooms.createRoom('nope', 'player-a-token-0000', 'A', '1.1.1.1');
    expect(result.ok).toBe(false);
  });

  it('joins by code and fills seats', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');
    const joined = rooms.joinByCode(created.room.code, 'player-b-token-0000', 'B');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.seat.index).toBe(1);

    const third = rooms.joinByCode(created.room.code, 'player-c-token-0000', 'C');
    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.code).toBe('room-full');
  });

  it('rejects unknown room codes', () => {
    const result = rooms.joinByCode('ZZZZZZ', 'player-a-token-0000', 'A');
    expect(result.ok).toBe(false);
  });

  it('restores the same seat with a valid reconnect token', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');
    const token = created.seat.reconnectToken;

    const rejoined = rooms.joinByCode(created.room.code, 'player-a-token-0000', 'A', token);
    expect(rejoined.ok).toBe(true);
    if (!rejoined.ok) return;
    expect(rejoined.resumed).toBe(true);
    expect(rejoined.seat.index).toBe(0);
  });

  it('does not resume with a wrong reconnect token', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');
    const result = rooms.joinByCode(created.room.code, 'player-a-token-0000', 'A', 'wrong-token');
    // Falls through to a new seat instead of hijacking seat 0.
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resumed).toBe(false);
    expect(result.seat.index).toBe(1);
  });

  it('enforces per-ip room limits', () => {
    const limited = new RoomManager(db, new Map([['test-game', testModule]]), new Logger('error'), {
      maxRoomsPerIp: 1,
      maxRoomsGlobal: 100,
    });
    expect(limited.createRoom('test-game', 'player-a-token-0000', 'A', '2.2.2.2').ok).toBe(true);
    const second = limited.createRoom('test-game', 'player-a-token-0000', 'A', '2.2.2.2');
    expect(second.ok).toBe(false);
  });

  it('persists and cleans up room rows', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');
    const rows = db.prepare('SELECT room_id FROM rooms').all();
    expect(rows).toHaveLength(1);
    rooms.closeRoom(created.room, 'test', '1.1.1.1');
    expect(db.prepare('SELECT room_id FROM rooms').all()).toHaveLength(0);
  });

  it('restores rooms across a restart with seats disconnected', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');
    const token = created.seat.reconnectToken;
    const roomId = created.room.id;

    // Simulate a restart: fresh manager over the same database file state.
    const restarted = new RoomManager(db, new Map([['test-game', testModule]]), new Logger('error'), {
      maxRoomsPerIp: 10,
      maxRoomsGlobal: 100,
    });
    const ctx = {
      broadcast: () => {},
      sendToSeat: () => {},
      notifyTurn: () => {},
        finishRoom: () => {},
    };
    restarted.restoreRooms(ctx);

    const restored = restarted.getRoom(roomId);
    expect(restored).toBeDefined();
    expect(restored?.seats[0]?.reconnectToken).toBe(token);
    expect(restored?.seats[0]?.connected).toBe(false);

    // The player can resume their seat with the same reconnect token.
    const resumed = restarted.joinByCode(restored!.code, 'player-a-token-0000', 'A', token);
    expect(resumed.ok).toBe(true);
    if (resumed.ok) expect(resumed.resumed).toBe(true);
  });

  it('closes unrestorable rooms when the module is missing', () => {
    const created = rooms.createRoom('test-game', 'player-a-token-0000', 'A', '1.1.1.1');
    if (!created.ok) throw new Error('setup failed');

    const restarted = new RoomManager(db, new Map(), new Logger('error'), {
      maxRoomsPerIp: 10,
      maxRoomsGlobal: 100,
    });
    const ctx = { broadcast: () => {}, sendToSeat: () => {}, notifyTurn: () => {}, finishRoom: () => {} };
    restarted.restoreRooms(ctx);
    expect(restarted.size).toBe(0);
    expect(db.prepare('SELECT room_id FROM rooms').all()).toHaveLength(0);
  });
});
