/**
 * Client networking layer: one WebSocket per room session with automatic
 * reconnection, seat resume and typed failure states.
 *
 * Retry policy: exponential backoff with jitter, automatic retries stop
 * after repeated failure and the UI must offer a manual retry instead of
 * hammering the server. Offline (the browser knows it has no network) is
 * distinguished from server-unreachable (network up, connection refused),
 * and permanent server-side failures — room expired, version mismatch,
 * opened-elsewhere — never retry at all.
 */
import { serverMessageSchema, type ErrorCode, type JoinedMessage } from '@pocket-games/protocol';
import { Backoff } from './backoff.js';

export type NetState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'failed'
  | 'closed';

export type NetFailReason =
  | 'opened-elsewhere'
  | 'version-mismatch'
  | 'room-expired'
  | 'server-unreachable'
  | 'server-error'
  | 'offline';

export interface GameSocketEvents {
  onState(state: NetState, reason?: NetFailReason): void;
  /** Fires on first join and on every successful resume. */
  onJoined(info: JoinedMessage, resumed: boolean): void;
  /** Game-domain payload; seq is per-room monotonic for gap detection. */
  onGame(payload: unknown, seq: number): void;
}

export interface SeatCredentials {
  roomCode: string;
  reconnectToken: string;
  playerToken: string;
  displayName?: string;
}

/** Structural subset of the DOM WebSocket so tests can inject fakes. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

const WS_OPEN = 1;

function defaultFactory(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

interface PendingJoin {
  kind: 'quickplay' | 'create' | 'join';
  gameId?: string;
  roomCode?: string;
  playerToken: string;
  displayName?: string;
  isPrivate?: boolean;
}

export class GameSocket {
  private ws: WebSocketLike | null = null;
  private state: NetState = 'idle';
  private backoff: Backoff;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pending: PendingJoin | null = null;
  private credentials: SeatCredentials | null = null;
  private hasJoinedOnce = false;
  private intentionalClose = false;
  /** Last game-message seq seen; the game layer uses gaps to trigger resync. */
  lastSeq = 0;

  constructor(
    private readonly url: string,
    private readonly events: GameSocketEvents,
    private readonly factory: WebSocketFactory = defaultFactory,
    backoff?: Backoff,
  ) {
    this.backoff = backoff ?? new Backoff();
  }

  getState(): NetState {
    return this.state;
  }

  quickplay(gameId: string, playerToken: string, displayName?: string): void {
    this.pending = { kind: 'quickplay', gameId, playerToken, displayName };
    this.connect();
  }

  createRoom(gameId: string, playerToken: string, displayName?: string, isPrivate = true): void {
    this.pending = { kind: 'create', gameId, playerToken, displayName, isPrivate };
    this.connect();
  }

  joinRoom(credentials: SeatCredentials): void {
    this.pending = {
      kind: 'join',
      roomCode: credentials.roomCode,
      playerToken: credentials.playerToken,
      displayName: credentials.displayName,
    };
    this.credentials = credentials;
    this.connect();
  }

  sendGame(payload: unknown): void {
    if (this.ws?.readyState === WS_OPEN) {
      this.ws.send(JSON.stringify({ type: 'game', payload }));
    }
  }

  leave(): void {
    if (this.ws?.readyState === WS_OPEN) {
      this.ws.send(JSON.stringify({ type: 'leave' }));
    }
    this.teardown();
  }

  /** Manual retry after automatic retries are exhausted or a failure. */
  retry(): void {
    if (this.state === 'failed' || this.state === 'offline') {
      this.backoff.reset();
      this.connect();
    }
  }

  close(): void {
    this.teardown();
  }

  private teardown(): void {
    this.intentionalClose = true;
    this.clearRetry();
    this.ws?.close();
    this.ws = null;
    this.setState('closed');
  }

  private setState(state: NetState, reason?: NetFailReason): void {
    this.state = state;
    this.events.onState(state, reason);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private connect(): void {
    this.clearRetry();
    this.intentionalClose = false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState('offline', 'offline');
      this.watchOnline();
      return;
    }
    this.setState(this.hasJoinedOnce ? 'reconnecting' : 'connecting');
    let ws: WebSocketLike;
    try {
      ws = this.factory(this.url);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.sendPendingJoin(ws);
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      this.handleMessage(typeof event.data === 'string' ? event.data : '');
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.intentionalClose) return;
      this.scheduleRetry();
    };
    ws.onerror = () => {
      // onclose always follows; nothing to do here.
    };
  }

  private sendPendingJoin(ws: WebSocketLike): void {
    if (!this.pending) return;
    // A reconnect resumes the seat instead of taking a new one.
    if (this.hasJoinedOnce && this.credentials) {
      ws.send(
        JSON.stringify({
          type: 'join',
          roomCode: this.credentials.roomCode,
          playerToken: this.credentials.playerToken,
          reconnectToken: this.credentials.reconnectToken,
          displayName: this.credentials.displayName,
        }),
      );
      return;
    }
    const p = this.pending;
    if (p.kind === 'quickplay') {
      ws.send(
        JSON.stringify({
          type: 'quickplay',
          gameId: p.gameId,
          playerToken: p.playerToken,
          displayName: p.displayName,
        }),
      );
    } else if (p.kind === 'create') {
      ws.send(
        JSON.stringify({
          type: 'create',
          gameId: p.gameId,
          playerToken: p.playerToken,
          displayName: p.displayName,
          private: p.isPrivate ?? true,
        }),
      );
    } else {
      ws.send(
        JSON.stringify({
          type: 'join',
          roomCode: p.roomCode,
          playerToken: p.playerToken,
          reconnectToken: this.credentials?.reconnectToken,
          displayName: p.displayName,
        }),
      );
    }
  }

  private handleMessage(raw: string): void {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = serverMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;

    switch (message.type) {
      case 'joined': {
        const resumed = this.hasJoinedOnce;
        this.hasJoinedOnce = true;
        this.backoff.reset();
        this.credentials = {
          roomCode: message.roomCode,
          reconnectToken: message.reconnectToken,
          playerToken: this.credentials?.playerToken ?? this.pending?.playerToken ?? '',
          displayName: this.pending?.displayName,
        };
        this.setState('connected');
        this.events.onJoined(message, resumed);
        return;
      }
      case 'game':
        if (message.seq <= this.lastSeq) return; // duplicate after resume
        this.lastSeq = message.seq;
        this.events.onGame(message.payload, message.seq);
        return;
      case 'error':
        this.handleServerError(message.code);
        return;
      case 'pong':
        return;
    }
  }

  private handleServerError(code: ErrorCode): void {
    // Permanent failures never auto-retry.
    if (code === 'opened-elsewhere') {
      this.fail('opened-elsewhere');
      return;
    }
    if (code === 'version-mismatch') {
      this.fail('version-mismatch');
      return;
    }
    // A missing room during a resume is the expired-room case; during a
    // first join it is a user-facing error the game layer handles itself.
    if (code === 'room-not-found' && this.hasJoinedOnce) {
      this.fail('room-expired');
      return;
    }
  }

  private fail(reason: NetFailReason): void {
    this.clearRetry();
    this.intentionalClose = true;
    this.ws?.close();
    this.ws = null;
    this.setState('failed', reason);
  }

  private scheduleRetry(): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.setState('offline', 'offline');
      this.watchOnline();
      return;
    }
    const delay = this.backoff.nextDelayMs();
    if (delay === null) {
      this.setState('failed', 'server-unreachable');
      return;
    }
    this.setState(this.hasJoinedOnce ? 'reconnecting' : 'connecting');
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private onlineHandler: (() => void) | null = null;

  private watchOnline(): void {
    if (typeof window === 'undefined' || this.onlineHandler) return;
    this.onlineHandler = () => {
      if (this.onlineHandler) window.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = null;
      if (this.state === 'offline') {
        this.backoff.reset();
        this.connect();
      }
    };
    window.addEventListener('online', this.onlineHandler);
  }
}
