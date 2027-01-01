/**
 * WebSocket gateway: origin filtering, connection limits, heartbeat,
 * schema validation of every message, seat management and message relay.
 * The core interprets envelopes only; game payloads stay opaque.
 */
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import { clientMessageSchema, type ServerModuleContext } from '@pocket-games/protocol';
import type { DatabaseSync } from 'node:sqlite';
import { incrementTally, notePeakConcurrency, recordOutcome, recordPlayerSighting } from './stats.js';
import { isOriginAllowed, type ServerConfig } from './config.js';
import type { Logger } from './logging.js';
import type { RoomManager, Room, Seat } from './rooms.js';
import { RateLimiter } from './rate-limit.js';
import type { ServerGameModule } from '@pocket-games/protocol';

const WS_PATH = '/ws';
const MAX_PAYLOAD_BYTES = 16 * 1024;
const HEARTBEAT_INTERVAL_MS = 30_000;

interface Connection {
  ws: WebSocket;
  ip: string;
  isAlive: boolean;
  room?: Room;
  seat?: Seat;
}

function send(ws: WebSocket, message: unknown): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

function sendError(ws: WebSocket, code: string, message: string): void {
  send(ws, { type: 'error', code, message });
}

export class WsGateway implements ServerModuleContext {
  private readonly wss: WebSocketServer;
  private readonly connections = new Set<Connection>();
  private readonly perIpCount = new Map<string, number>();
  private readonly messageRate = new RateLimiter(40, 20);
  private readonly joinRate = new RateLimiter(10, 1 / 5);
  private heartbeatTimer?: NodeJS.Timeout;

  constructor(
    private readonly config: ServerConfig,
    private readonly logger: Logger,
    private readonly rooms: RoomManager,
    private readonly modules: Map<string, ServerGameModule>,
    private readonly db?: DatabaseSync,
  ) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  }

  attach(server: HttpServer): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== WS_PATH) {
        socket.destroy();
        return;
      }

      // Origin allowlisting is a first filter, not a complete boundary:
      // non-browser clients can send any Origin or none at all.
      const origin = req.headers.origin;
      if (origin !== undefined && !isOriginAllowed(origin, this.config)) {
        this.logger.warn('websocket rejected: origin not allowed');
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      const ip = this.clientIp(req);
      if (
        this.connections.size >= this.config.maxConnectionsGlobal ||
        (this.perIpCount.get(ip) ?? 0) >= this.config.maxConnectionsPerIp
      ) {
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.onConnection(ws, ip);
      });
    });

    this.heartbeatTimer = setInterval(() => this.heartbeat(), HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  clientIp(req: IncomingMessage): string {
    if (this.config.trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
      if (first) return first.trim();
    }
    return req.socket.remoteAddress ?? 'unknown';
  }

  private onConnection(ws: WebSocket, ip: string): void {
    const conn: Connection = { ws, ip, isAlive: true };
    this.connections.add(conn);
    this.perIpCount.set(ip, (this.perIpCount.get(ip) ?? 0) + 1);

    ws.on('pong', () => {
      conn.isAlive = true;
    });
    ws.on('message', (data) => this.onMessage(conn, data));
    ws.on('close', () => this.onClose(conn));
    ws.on('error', () => {
      // ws emits close after error; cleanup happens there.
    });
  }

  private onClose(conn: Connection): void {
    this.connections.delete(conn);
    const count = (this.perIpCount.get(conn.ip) ?? 1) - 1;
    if (count <= 0) this.perIpCount.delete(conn.ip);
    else this.perIpCount.set(conn.ip, count);

    if (conn.room && conn.seat) {
      // Backgrounding and flaky connections are temporary disconnects, not
      // leaves: the seat is held for the module's grace period.
      this.rooms.markSeatDisconnected(conn.room, conn.seat);
      // An entirely empty waiting room is cleaned up promptly.
      if (conn.room.seats.every((s) => s === null || !s.connected)) {
        if (conn.room.lifecycle === 'waiting' && conn.room.seats.every((s) => s === null)) {
          this.rooms.closeRoom(conn.room, 'empty', conn.ip);
        }
      }
    }
  }

  private heartbeat(): void {
    for (const conn of this.connections) {
      if (!conn.isAlive) {
        conn.ws.terminate();
        continue;
      }
      conn.isAlive = false;
      conn.ws.ping();
    }
  }

  private onMessage(conn: Connection, data: unknown): void {
    if (!this.messageRate.take(conn.ip)) {
      sendError(conn.ws, 'rate-limited', 'Too many messages. Slow down.');
      return;
    }

    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      sendError(conn.ws, 'malformed', 'Messages must be JSON.');
      return;
    }

    const parsed = clientMessageSchema.safeParse(raw);
    if (!parsed.success) {
      sendError(conn.ws, 'malformed', 'Message does not match the protocol schema.');
      return;
    }
    const message = parsed.data;

    switch (message.type) {
      case 'ping':
        send(conn.ws, { type: 'pong' });
        return;
      case 'create':
        this.handleCreate(conn, message);
        return;
      case 'quickplay':
        this.handleQuickplay(conn, message);
        return;
      case 'join':
        this.handleJoin(conn, message);
        return;
      case 'leave':
        this.handleLeave(conn);
        return;
      case 'game':
        this.handleGame(conn, message.payload);
        return;
    }
  }

  private handleCreate(
    conn: Connection,
    message: { gameId: string; playerToken: string; displayName?: string; private?: boolean },
  ): void {
    if (!this.joinRate.take(conn.ip)) {
      sendError(conn.ws, 'rate-limited', 'Too many room operations. Try again later.');
      return;
    }
    const result = this.rooms.createRoom(
      message.gameId,
      message.playerToken,
      message.displayName ?? 'Player',
      conn.ip,
      message.private ?? true,
    );
    if (!result.ok) {
      sendError(conn.ws, result.code === 'unknown-game' ? 'room-not-found' : result.code, result.code === 'server-busy' ? 'Server is busy.' : 'Unknown game.');
      return;
    }
    this.seatConnection(conn, result.room, result.seat);
  }

  private handleQuickplay(
    conn: Connection,
    message: { gameId: string; playerToken: string; displayName?: string },
  ): void {
    if (!this.joinRate.take(conn.ip)) {
      sendError(conn.ws, 'rate-limited', 'Too many room operations. Try again later.');
      return;
    }
    const result = this.rooms.quickplay(
      message.gameId,
      message.playerToken,
      message.displayName ?? 'Player',
      conn.ip,
    );
    if (!result.ok) {
      sendError(
        conn.ws,
        result.code === 'unknown-game' ? 'room-not-found' : result.code,
        result.code === 'server-busy' ? 'Server is busy.' : 'Unknown game.',
      );
      return;
    }
    this.seatConnection(conn, result.room, result.seat);

    // A matched opponent joins an existing room: tell the waiting players.
    if (!result.created) {
      for (const other of this.connections) {
        if (other !== conn && other.room === result.room) {
          send(other.ws, {
            type: 'game',
            seq: this.rooms.nextSeq(result.room),
            payload: { kind: 'opponent-joined', seat: result.seat.index },
          });
        }
      }
    }
  }

  private handleJoin(
    conn: Connection,
    message: { roomCode: string; playerToken: string; displayName?: string; reconnectToken?: string },
  ): void {
    if (!this.joinRate.take(conn.ip)) {
      sendError(conn.ws, 'rate-limited', 'Too many join attempts. Try again later.');
      return;
    }
    const result = this.rooms.joinByCode(
      message.roomCode,
      message.playerToken,
      message.displayName ?? 'Player',
      message.reconnectToken,
    );
    if (!result.ok) {
      sendError(
        conn.ws,
        result.code,
        result.code === 'room-full' ? 'That room is full.' : 'Room not found or expired.',
      );
      return;
    }
    this.seatConnection(conn, result.room, result.seat, result.resumed);
  }

  /** Newest connection for a seat takes over; the older one is displaced. */
  private seatConnection(conn: Connection, room: Room, seat: Seat, resumed = false): void {
    for (const other of this.connections) {
      if (other !== conn && other.room === room && other.seat?.index === seat.index) {
        sendError(other.ws, 'opened-elsewhere', 'This game was opened in another tab or device.');
        other.ws.close();
        other.room = undefined;
        other.seat = undefined;
      }
    }
    conn.room = room;
    conn.seat = seat;
    this.rooms.markSeatConnected(room, seat);
    if (this.db) {
      // Peak concurrency tracks every live connection, but unique players
      // are only counted once play actually happens: seats in active rooms.
      // Players present at activation are recorded by the lifecycle
      // listener in index.ts — this covers late joiners filling emptied
      // seats mid-game, and keeps last_seen fresh on resumes. Both are
      // best-effort statistics — a failure here must never break play.
      try {
        if (room.lifecycle === 'active') recordPlayerSighting(this.db, seat.playerToken);
        notePeakConcurrency(this.db, this.rooms.liveStats().connectedPlayers);
      } catch {
        this.logger.warn('stats recording failed');
      }
    }
    const module = this.modules.get(room.gameId);
    send(conn.ws, {
      type: 'joined',
      roomId: room.id,
      roomCode: room.code,
      seat: seat.index,
      reconnectToken: seat.reconnectToken,
      moduleVersion: module?.moduleVersion ?? 0,
    });
    // Modules hear about every join after the joined message lands: referee
    // modules send initial state on first join and full resync on resume.
    module?.onSeatJoin?.(this, room.id, seat.index, resumed);
  }

  private handleLeave(conn: Connection): void {
    if (!conn.room || !conn.seat) return;
    const room = conn.room;
    room.seats[conn.seat.index] = null;
    conn.room = undefined;
    conn.seat = undefined;
    if (room.seats.every((s) => s === null)) {
      this.rooms.closeRoom(room, 'empty', conn.ip);
    }
  }

  private handleGame(conn: Connection, payload: unknown): void {
    const room = conn.room;
    const seat = conn.seat;
    if (!room || !seat) {
      sendError(conn.ws, 'malformed', 'Join a room before sending game messages.');
      return;
    }

    const module = this.modules.get(room.gameId);

    // Referee/authoritative games: client payloads are never forwarded raw.
    // The module validates and its own broadcasts are the only state source.
    if (module && module.trustModel !== 'relay') {
      module.onMessage?.(this, room.id, seat.index, payload);
      this.rooms.persistSnapshot(room);
      return;
    }

    if (module?.onMessage) {
      const accepted = module.onMessage(this, room.id, seat.index, payload);
      if (accepted === false) return;
    }

    // Relay default: forward to every other seat with a room-scoped sequence
    // number so clients can detect duplicates, gaps and reordering.
    const envelope = {
      type: 'game',
      seq: this.rooms.nextSeq(room),
      fromSeat: seat.index,
      payload,
    };
    for (const other of this.connections) {
      if (other.room === room && other.seat && other.seat.index !== seat.index) {
        send(other.ws, envelope);
      }
    }
    this.rooms.persistSnapshot(room);
  }

  /* ---- ServerModuleContext (core services offered to game modules) ---- */

  broadcast(roomId: string, payload: unknown, exceptSeat?: number): void {
    let room;
    for (const conn of this.connections) {
      if (conn.room?.id === roomId && conn.seat && conn.seat.index !== exceptSeat) {
        room = conn.room;
        send(conn.ws, { type: 'game', seq: this.rooms.nextSeq(conn.room), payload });
      }
    }
    if (room) this.rooms.persistSnapshot(room);
  }

  sendToSeat(roomId: string, seat: number, payload: unknown): void {
    for (const conn of this.connections) {
      if (conn.room?.id === roomId && conn.seat?.index === seat) {
        send(conn.ws, { type: 'game', seq: this.rooms.nextSeq(conn.room), payload });
      }
    }
  }

  finishRoom(roomId: string, outcome?: string): void {
    const room = this.rooms.getRoom(roomId);
    if (room) {
      // Every finishRoom call is one completed game — modules call it per
      // game end, including each rematch inside the same room. Counting the
      // call rather than the lifecycle transition is what makes the tally
      // mean "games completed" instead of "rooms closed".
      if (this.db) {
        incrementTally(this.db, room.gameId, 'completed');
        if (outcome) recordOutcome(this.db, room.gameId, outcome);
      }
      this.rooms.setLifecycle(room, 'finished');
      this.rooms.persistSnapshot(room);
    }
  }

  notifyTurn(roomId: string, seat: number): void {
    // Web Push delivery lands with the turn-notification feature; for now the
    // notification is only meaningful while the player is connected.
    this.logger.debug('turn notification requested', { roomId, seat });
  }

  async shutdown(): Promise<void> {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    for (const conn of this.connections) {
      conn.ws.close(1001, 'server shutting down');
    }
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }

  get connectionCount(): number {
    return this.connections.size;
  }
}
