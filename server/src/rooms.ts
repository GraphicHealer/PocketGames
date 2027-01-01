/**
 * In-memory room manager. The core handles connections, seats and lifecycle;
 * it knows nothing about individual game rules. Room rows are mirrored into
 * SQLite so restart recovery can be built on top; queue/matchmaking state is
 * transient by design.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerGameModule } from '@pocket-games/protocol';
import type { Logger } from './logging.js';

/** Unambiguous alphabet for typed codes: no 0/O, 1/I/L confusion. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export type RoomLifecycle = 'waiting' | 'active' | 'finished' | 'expired';

export interface Seat {
  index: number;
  playerToken: string;
  reconnectToken: string;
  displayName: string;
  connected: boolean;
}

export interface Room {
  id: string;
  code: string;
  gameId: string;
  lifecycle: RoomLifecycle;
  seats: (Seat | null)[];
  hostSeat: number;
  createdAt: number;
  updatedAt: number;
  seq: number;
}

export type JoinResult =
  | { ok: true; room: Room; seat: Seat; resumed: boolean }
  | { ok: false; code: 'room-not-found' | 'room-full' };

export type CreateResult =
  | { ok: true; room: Room; seat: Seat }
  | { ok: false; code: 'unknown-game' | 'server-busy' };

export function generateRoomCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return code;
}

export function generateToken(): string {
  return randomBytes(24).toString('base64url');
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly byCode = new Map<string, string>();
  private readonly roomsPerIp = new Map<string, number>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly modules: Map<string, ServerGameModule>,
    private readonly logger: Logger,
    private readonly limits: { maxRoomsPerIp: number; maxRoomsGlobal: number },
  ) {}

  /** On startup no module snapshots can be trusted yet; close leftovers cleanly. */
  closeLeftoverRooms(): void {
    const rows = this.db.prepare('SELECT room_id FROM rooms').all() as { room_id: string }[];
    for (const row of rows) {
      this.db.prepare('DELETE FROM rooms WHERE room_id = ?').run(row.room_id);
    }
    if (rows.length > 0) {
      this.logger.info('closed unrestorable leftover rooms after restart', { count: rows.length });
    }
  }

  createRoom(
    gameId: string,
    playerToken: string,
    displayName: string,
    ip: string,
  ): CreateResult {
    const module = this.modules.get(gameId);
    if (!module) return { ok: false, code: 'unknown-game' };
    if (this.rooms.size >= this.limits.maxRoomsGlobal) {
      return { ok: false, code: 'server-busy' };
    }
    if ((this.roomsPerIp.get(ip) ?? 0) >= this.limits.maxRoomsPerIp) {
      return { ok: false, code: 'server-busy' };
    }

    let code = generateRoomCode();
    while (this.byCode.has(code)) code = generateRoomCode();

    const room: Room = {
      id: randomUUID(),
      code,
      gameId,
      lifecycle: 'waiting',
      seats: new Array<Seat | null>(module.maxPlayers).fill(null),
      hostSeat: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      seq: 0,
    };
    const seat: Seat = {
      index: 0,
      playerToken,
      reconnectToken: generateToken(),
      displayName,
      connected: true,
    };
    room.seats[0] = seat;

    this.rooms.set(room.id, room);
    this.byCode.set(code, room.id);
    this.roomsPerIp.set(ip, (this.roomsPerIp.get(ip) ?? 0) + 1);
    this.persistRoom(room, module);
    this.logger.info('room created', { roomId: room.id, gameId });
    return { ok: true, room, seat };
  }

  joinByCode(
    code: string,
    playerToken: string,
    displayName: string,
    reconnectToken?: string,
  ): JoinResult {
    const roomId = this.byCode.get(code.toUpperCase());
    const room = roomId ? this.rooms.get(roomId) : undefined;
    if (!room) return { ok: false, code: 'room-not-found' };

    // Reconnection: matching player + reconnect token restores the same seat.
    if (reconnectToken) {
      const seat = room.seats.find(
        (s) => s !== null && s.playerToken === playerToken && s.reconnectToken === reconnectToken,
      );
      if (seat) {
        seat.connected = true;
        room.updatedAt = Date.now();
        return { ok: true, room, seat, resumed: true };
      }
    }

    const freeIndex = room.seats.findIndex((s) => s === null);
    if (freeIndex === -1) return { ok: false, code: 'room-full' };

    const seat: Seat = {
      index: freeIndex,
      playerToken,
      reconnectToken: generateToken(),
      displayName,
      connected: true,
    };
    room.seats[freeIndex] = seat;
    room.updatedAt = Date.now();
    this.logger.info('seat joined', { roomId: room.id, seat: freeIndex });
    return { ok: true, room, seat, resumed: false };
  }

  /** Newest connection for a seat takes over; the older one is displaced. */
  markSeatConnected(room: Room, seat: Seat): void {
    seat.connected = true;
    room.updatedAt = Date.now();
  }

  markSeatDisconnected(room: Room, seat: Seat): void {
    seat.connected = false;
    room.updatedAt = Date.now();
  }

  /** Next room-scoped sequence number for gap/duplicate detection. */
  nextSeq(room: Room): number {
    room.seq += 1;
    return room.seq;
  }

  closeRoom(room: Room, reason: string, ipHint?: string): void {
    room.lifecycle = 'expired';
    this.rooms.delete(room.id);
    this.byCode.delete(room.code);
    if (ipHint) {
      const count = (this.roomsPerIp.get(ipHint) ?? 1) - 1;
      if (count <= 0) this.roomsPerIp.delete(ipHint);
      else this.roomsPerIp.set(ipHint, count);
    }
    this.db.prepare('DELETE FROM rooms WHERE room_id = ?').run(room.id);
    this.logger.info('room closed', { roomId: room.id, reason });
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  get size(): number {
    return this.rooms.size;
  }

  private persistRoom(room: Room, module: ServerGameModule): void {
    this.db
      .prepare(
        `INSERT INTO rooms (room_id, game_id, lifecycle, state_snapshot, module_version, snapshot_version, expires_at)
         VALUES (?, ?, ?, NULL, ?, NULL, NULL)`,
      )
      .run(room.id, room.gameId, room.lifecycle, module.moduleVersion);
  }
}
