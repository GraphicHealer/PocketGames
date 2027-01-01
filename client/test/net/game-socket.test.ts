import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { GameSocket, type GameSocketEvents, type WebSocketLike } from '../../src/net/game-socket.js';
import { Backoff } from '../../src/net/backoff.js';

class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  dropConnection(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1006 });
  }
  lastSent(): Record<string, unknown> {
    return JSON.parse(this.sent.at(-1) ?? '{}');
  }
}

function joinedMessage(overrides: Record<string, unknown> = {}) {
  return {
    type: 'joined',
    roomId: 'room-1',
    roomCode: 'ABCDEF',
    seat: 0,
    reconnectToken: 'rtoken-123',
    moduleVersion: 1,
    ...overrides,
  };
}

function makeSocket(events: Partial<GameSocketEvents>) {
  const evts: GameSocketEvents = {
    onState: vi.fn(),
    onJoined: vi.fn(),
    onGame: vi.fn(),
    ...events,
  };
  // Zero-delay backoff so tests need no timers.
  const backoff = new Backoff({ baseMs: 0, random: () => 0.5 });
  const socket = new GameSocket('ws://server.test/ws', evts, (url) => new FakeWebSocket(url), backoff);
  return { socket, evts };
}

describe('GameSocket', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends quickplay once the socket opens', () => {
    const { socket } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc', 'Ada');
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.sent).toHaveLength(0);
    ws.open();
    expect(ws.lastSent()).toMatchObject({ type: 'quickplay', gameId: 'tic-tac-toe', playerToken: 'ptoken-abc' });
  });

  it('reports connected state and joined info', () => {
    const { socket, evts } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    ws.receive(joinedMessage());
    expect(evts.onState).toHaveBeenCalledWith('connected', undefined);
    expect(evts.onJoined).toHaveBeenCalledWith(expect.objectContaining({ roomCode: 'ABCDEF' }), false);
  });

  it('resumes the seat with the reconnect token after a drop', () => {
    const { socket, evts } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws1 = FakeWebSocket.instances[0]!;
    ws1.open();
    ws1.receive(joinedMessage());

    ws1.dropConnection();
    vi.advanceTimersByTime(10);

    expect(FakeWebSocket.instances).toHaveLength(2);
    const ws2 = FakeWebSocket.instances[1]!;
    ws2.open();
    expect(ws2.lastSent()).toMatchObject({
      type: 'join',
      code: 'ABCDEF',
      playerToken: 'ptoken-abc',
      reconnectToken: 'rtoken-123',
    });
    ws2.receive(joinedMessage());
    expect(evts.onJoined).toHaveBeenLastCalledWith(expect.anything(), true); // resumed = true
  });

  it('fails permanently on opened-elsewhere without retrying', () => {
    const { socket, evts } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    ws.receive(joinedMessage());
    ws.receive({ type: 'error', code: 'opened-elsewhere', message: 'other tab' });
    expect(evts.onState).toHaveBeenCalledWith('failed', 'opened-elsewhere');
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1); // no retries
  });

  it('fails with room-expired when a resume finds the room gone', () => {
    const { socket, evts } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws1 = FakeWebSocket.instances[0]!;
    ws1.open();
    ws1.receive(joinedMessage());
    ws1.dropConnection();
    vi.advanceTimersByTime(10);
    const ws2 = FakeWebSocket.instances[1]!;
    ws2.open();
    ws2.receive({ type: 'error', code: 'room-not-found', message: 'gone' });
    expect(evts.onState).toHaveBeenCalledWith('failed', 'room-expired');
  });

  it('stops automatic retries after repeated failure and recovers via manual retry', () => {
    const { socket, evts } = makeSocket({});
    const failingBackoff = new Backoff({ baseMs: 0, maxAttempts: 3, random: () => 0.5 });
    const manual = new GameSocket('ws://server.test/ws', evts, (url) => new FakeWebSocket(url), failingBackoff);
    manual.quickplay('tic-tac-toe', 'ptoken-abc');
    // maxAttempts is the retry budget: initial connect + 3 retries + the
    // drop that finds the budget exhausted.
    for (let i = 0; i < 4; i++) {
      const ws = FakeWebSocket.instances.at(-1)!;
      ws.dropConnection();
      vi.advanceTimersByTime(10);
    }
    expect(evts.onState).toHaveBeenCalledWith('failed', 'server-unreachable');
    const countAtFailure = FakeWebSocket.instances.length;
    vi.advanceTimersByTime(120_000);
    expect(FakeWebSocket.instances.length).toBe(countAtFailure); // no automatic hammering

    manual.retry();
    expect(FakeWebSocket.instances.length).toBe(countAtFailure + 1);
  });

  it('ignores duplicate game messages at or below the last seq', () => {
    const { socket, evts } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    ws.receive(joinedMessage());
    ws.receive({ type: 'game', seq: 5, payload: { n: 1 } });
    ws.receive({ type: 'game', seq: 5, payload: { n: 1 } });
    ws.receive({ type: 'game', seq: 3, payload: { n: 0 } });
    expect(evts.onGame).toHaveBeenCalledTimes(1);
    expect(socket.lastSeq).toBe(5);
  });

  it('does not reconnect after intentional leave', () => {
    const { socket } = makeSocket({});
    socket.quickplay('tic-tac-toe', 'ptoken-abc');
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    ws.receive(joinedMessage());
    socket.leave();
    expect(ws.lastSent()).toMatchObject({ type: 'leave' });
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
