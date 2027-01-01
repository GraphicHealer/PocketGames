/**
 * In-memory room manager with SQLite snapshot persistence. The core handles
 * connections, seats and lifecycle; it knows nothing about game rules.
 *
 * Snapshots are a core envelope wrapping opaque module state plus the
 * core-owned seat table, so a server restart can restore both the game and
 * the reconnect tokens needed for players to resume their seats. Persistence
 * is synchronous per meaningful transition, which is correct for turn-based
 * scale; future high-frequency real-time games must batch instead.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerGameModule, ServerModuleContext } from '@pocket-games/protocol';
import type { Logger } from './logging.js';

/** Unambiguous alphabet for typed codes: no 0/O, 1/I/L confusion. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const SNAPSHOT_FORMAT_VERSION = 1;
/** Finished rooms are retained briefly for final sync and rematch. */
const FINISHED_RETENTION_MS = 15 * 60 * 1000;
/** Public/private waiting rooms expire quickly when abandoned. */
const WAITING_EXPIRY_MS = 30 * 60 * 1000;

export type RoomLifecycle = 'waiting' | 'active' | 'finished' | 'expired';

export interface Seat {
  index: number;
  playerToken: string;
  reconnectToken: string;
  displayName: string;
  connected: boolean;
  disconnectedAt: number | null;
}

export interface Room {
  id: string;
  code: string;
  gameId: string;
  private: boolean;
  lifecycle: RoomLifecycle;
  seats: (Seat | null)[];
  hostSeat: number;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
  seq: number;
}

export type JoinResult =
  | { ok: true; room: Room; seat: Seat; resumed: boolean }
  | { ok: false; code: 'room-not-found' | 'room-full' };

export type CreateResult =
  | { ok: true; room: Room; seat: Seat }
  | { ok: false; code: 'unknown-game' | 'server-busy' };

interface SnapshotEnvelope {
  snapshotVersion: number;
  core: {
    lifecycle: RoomLifecycle;
    seats: (Omit<Seat, 'connected' | 'disconnectedAt'> | null)[];
    hostSeat: number;
    seq: number;
    finishedAt: number | null;
  };
  module: unknown;
}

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

function newSeat(index: number, playerToken: string, displayName: string): Seat {
  return {
    index,
    playerToken,
    reconnectToken: generateToken(),
    displayName,
    connected: true,
    disconnectedAt: null,
  };
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly byCode = new Map<string, string>();
  private readonly roomsPerIp = new Map<string, number>();
  /**
   * Wired by the server after construction: fired on every lifecycle
   * transition so game modules can initialize state on activation.
   */
  lifecycleListener: ((room: Room, lifecycle: RoomLifecycle) => void) | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly modules: Map<string, ServerGameModule>,
    private readonly logger: Logger,
    private readonly limits: { maxRoomsPerIp: number; maxRoomsGlobal: number },
  ) {}

  createRoom(
    gameId: string,
    playerToken: string,
    displayName: string,
    ip: string,
    isPrivate = true,
  ): CreateResult {
    const module = this.modules.get(gameId);
    if (!module) return { ok: false, code: 'unknown-game' };
    if (this.rooms.size >= this.limits.maxRoomsGlobal) return { ok: false, code: 'server-busy' };
    if ((this.roomsPerIp.get(ip) ?? 0) >= this.limits.maxRoomsPerIp) {
      return { ok: false, code: 'server-busy' };
    }

    let code = generateRoomCode();
    while (this.byCode.has(code)) code = generateRoomCode();

    const room: Room = {
      id: randomUUID(),
      code,
      gameId,
      private: isPrivate,
      lifecycle: 'waiting',
      seats: new Array<Seat | null>(module.maxPlayers).fill(null),
      hostSeat: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      seq: 0,
    };
    const seat = newSeat(0, playerToken, displayName);
    room.seats[0] = seat;

    this.rooms.set(room.id, room);
    this.byCode.set(code, room.id);
    this.roomsPerIp.set(ip, (this.roomsPerIp.get(ip) ?? 0) + 1);
    this.persistSnapshot(room);
    this.logger.info('room created', { roomId: room.id, gameId });
    return { ok: true, room, seat };
  }

  /**
   * Simple matchmaking: join a compatible public waiting room with a free
   * seat, or create one. Queue state is transient by design — nothing here
   * needs to survive a restart.
   */
  quickplay(
    gameId: string,
    playerToken: string,
    displayName: string,
    ip: string,
  ): (JoinResult & { created: boolean }) | { ok: false; code: 'unknown-game' | 'server-busy' } {
    const module = this.modules.get(gameId);
    if (!module) return { ok: false, code: 'unknown-game' };

    for (const room of this.rooms.values()) {
      if (room.gameId !== gameId || room.private || room.lifecycle !== 'waiting') continue;

      const ownSeat = room.seats.find((s) => s !== null && s.playerToken === playerToken);
      if (ownSeat) {
        // Already waiting in this room — a second tab re-queueing resumes
        // the existing seat instead of spawning parallel queue entries or,
        // worse, becoming its own opponent. The connection handoff logic
        // then displaces the stale tab with "opened elsewhere".
        ownSeat.connected = true;
        ownSeat.disconnectedAt = null;
        room.updatedAt = Date.now();
        return { ok: true, room, seat: ownSeat, resumed: true, created: false };
      }

      if (room.seats.some((s) => s === null)) {
        const joined = this.joinRoom(room, playerToken, displayName);
        if (joined.ok) return { ...joined, created: false };
      }
    }

    const created = this.createRoom(gameId, playerToken, displayName, ip, false);
    if (!created.ok) return created;
    return {
      ok: true,
      room: created.room,
      seat: created.seat,
      resumed: false,
      created: true,
    };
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

    if (reconnectToken) {
      const seat = room.seats.find(
        (s) => s !== null && s.playerToken === playerToken && s.reconnectToken === reconnectToken,
      );
      if (seat) {
        seat.connected = true;
        seat.disconnectedAt = null;
        room.updatedAt = Date.now();
        return { ok: true, room, seat, resumed: true };
      }
    }
    return this.joinRoom(room, playerToken, displayName);
  }

  private joinRoom(room: Room, playerToken: string, displayName: string): JoinResult {
    const freeIndex = room.seats.findIndex((s) => s === null);
    if (freeIndex === -1) return { ok: false, code: 'room-full' };

    const seat = newSeat(freeIndex, playerToken, displayName);
    room.seats[freeIndex] = seat;
    room.updatedAt = Date.now();
    this.logger.info('seat joined', { roomId: room.id, seat: freeIndex });
    this.afterJoin(room);
    return { ok: true, room, seat, resumed: false };
  }

  /** A full waiting room starts automatically; partial-start rules are module territory. */
  private afterJoin(room: Room): void {
    if (room.lifecycle === 'waiting' && room.seats.every((s) => s !== null)) {
      this.setLifecycle(room, 'active');
    }
    this.persistSnapshot(room);
  }

  setLifecycle(room: Room, lifecycle: RoomLifecycle): void {
    if (room.lifecycle === lifecycle) return;
    room.lifecycle = lifecycle;
    room.updatedAt = Date.now();
    if (lifecycle === 'finished') room.finishedAt = Date.now();
    this.logger.info('room lifecycle', { roomId: room.id, lifecycle });
    this.lifecycleListener?.(room, lifecycle);
  }

  markSeatConnected(room: Room, seat: Seat): void {
    seat.connected = true;
    seat.disconnectedAt = null;
    room.updatedAt = Date.now();
  }

  markSeatDisconnected(room: Room, seat: Seat): void {
    seat.connected = false;
    seat.disconnectedAt = Date.now();
    room.updatedAt = Date.now();
  }

  nextSeq(room: Room): number {
    room.seq += 1;
    return room.seq;
  }

  /**
   * Live, in-memory activity for the stats dashboard: rooms currently
   * active per game and seats currently connected. Ephemeral by nature —
   * durable all-time numbers live in the tallies table.
   */
  liveStats(): { totalRooms: number; activeRoomsByGame: Map<string, number>; connectedPlayers: number } {
    const activeRoomsByGame = new Map<string, number>();
    let connectedPlayers = 0;
    let totalRooms = 0;
    for (const room of this.rooms.values()) {
      if (room.lifecycle === 'expired' || room.lifecycle === 'finished') continue;
      totalRooms++;
      if (room.lifecycle === 'active') {
        activeRoomsByGame.set(room.gameId, (activeRoomsByGame.get(room.gameId) ?? 0) + 1);
      }
      for (const seat of room.seats) {
        if (seat?.connected) connectedPlayers++;
      }
    }
    return { totalRooms, activeRoomsByGame, connectedPlayers };
  }

  /**
   * Persist the snapshot envelope after a meaningful state transition.
   * Modules without serialize() still get core seat/lifecycle persistence so
   * reconnect tokens survive restarts; their game state does not.
   */
  persistSnapshot(room: Room): void {
    const module = this.modules.get(room.gameId);
    const envelope: SnapshotEnvelope = {
      snapshotVersion: SNAPSHOT_FORMAT_VERSION,
      core: {
        lifecycle: room.lifecycle,
        seats: room.seats.map((s) =>
          s === null
            ? null
            : {
                index: s.index,
                playerToken: s.playerToken,
                reconnectToken: s.reconnectToken,
                displayName: s.displayName,
              },
        ),
        hostSeat: room.hostSeat,
        seq: room.seq,
        finishedAt: room.finishedAt,
      },
      module: module?.serialize ? module.serialize(room.id) : null,
    };
    this.db
      .prepare(
        `INSERT INTO rooms (room_id, game_id, lifecycle, state_snapshot, module_version, snapshot_version, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(room_id) DO UPDATE SET
           lifecycle = excluded.lifecycle,
           state_snapshot = excluded.state_snapshot,
           module_version = excluded.module_version,
           snapshot_version = excluded.snapshot_version,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      )
      .run(
        room.id,
        room.gameId,
        room.lifecycle,
        JSON.stringify(envelope),
        module?.moduleVersion ?? 0,
        SNAPSHOT_FORMAT_VERSION,
      );
  }

  /**
   * Restore rooms after a restart. Every seat comes back disconnected: the
   * reconnection grace period is what makes container updates survivable.
   * Rooms whose module is missing, version-mismatched or unrestorable are
   * closed cleanly.
   */
  restoreRooms(ctx: ServerModuleContext): void {
    const rows = this.db
      .prepare('SELECT room_id, game_id, state_snapshot, module_version FROM rooms')
      .all() as { room_id: string; game_id: string; state_snapshot: string | null; module_version: number }[];

    let restored = 0;
    let closed = 0;
    for (const row of rows) {
      const module = this.modules.get(row.game_id);
      let ok = false;
      if (module && row.state_snapshot) {
        try {
          const envelope = JSON.parse(row.state_snapshot) as SnapshotEnvelope;
          if (
            envelope.snapshotVersion === SNAPSHOT_FORMAT_VERSION &&
            module.moduleVersion === row.module_version
          ) {
            ok = this.restoreRoom(row.room_id, row.game_id, envelope, module, ctx);
          }
        } catch (err) {
          this.logger.warn('snapshot parse failed', {
            roomId: row.room_id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if (!ok) {
        this.db.prepare('DELETE FROM rooms WHERE room_id = ?').run(row.room_id);
        closed++;
      } else {
        restored++;
      }
    }
    if (restored || closed) {
      this.logger.info('restart recovery complete', { restored, closed });
    }
  }

  private restoreRoom(
    roomId: string,
    gameId: string,
    envelope: SnapshotEnvelope,
    module: ServerGameModule,
    ctx: ServerModuleContext,
  ): boolean {
    if (module.restore && !module.restore(ctx, roomId, envelope.module)) {
      return false;
    }
    // Modules without restore hooks only survive when no game state existed.
    if (!module.restore && envelope.module !== null) return false;

    const seats = envelope.core.seats.map((s) =>
      s === null ? null : { ...s, connected: false, disconnectedAt: Date.now() },
    );
    const room: Room = {
      id: roomId,
      code: this.findOrphanedCode(),
      gameId,
      private: true,
      lifecycle: envelope.core.lifecycle === 'expired' ? 'expired' : envelope.core.lifecycle,
      seats,
      hostSeat: envelope.core.hostSeat,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: envelope.core.finishedAt,
      seq: envelope.core.seq,
    };
    if (room.lifecycle === 'expired') return false;
    this.rooms.set(room.id, room);
    this.byCode.set(room.code, room.id);
    return true;
  }

  /** Room codes are not persisted; regenerate a unique one on restore. */
  private findOrphanedCode(): string {
    let code = generateRoomCode();
    while (this.byCode.has(code)) code = generateRoomCode();
    return code;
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

  /**
   * Periodic hygiene: expire abandoned waiting rooms, delete finished rooms
   * past retention, and drop seats whose reconnect grace has elapsed. Game
   * specific consequences of a dropped seat are module territory.
   */
  sweep(ctx: ServerModuleContext): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      if (room.lifecycle === 'waiting' && now - room.updatedAt > WAITING_EXPIRY_MS) {
        this.closeRoom(room, 'waiting-expired');
        continue;
      }
      if (
        room.lifecycle === 'finished' &&
        room.finishedAt !== null &&
        now - room.finishedAt > FINISHED_RETENTION_MS
      ) {
        this.closeRoom(room, 'finished-retention');
        continue;
      }
      if (room.lifecycle !== 'active') continue;

      const module = this.modules.get(room.gameId);
      if (!module) continue;
      for (const seat of room.seats) {
        if (
          seat &&
          !seat.connected &&
          seat.disconnectedAt !== null &&
          now - seat.disconnectedAt > module.reconnectGraceMs
        ) {
          module.onSeatVacated?.(ctx, room.id, seat.index, true);
          this.logger.info('seat grace expired', { roomId: room.id, seat: seat.index });
        }
      }
    }
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  get size(): number {
    return this.rooms.size;
  }
}
