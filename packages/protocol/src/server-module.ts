/**
 * Contract between the server core and per-game server modules.
 * The core intentionally knows nothing about individual game rules.
 */

/**
 * How much the server core trusts clients with state distribution:
 *  - relay: client payloads are forwarded raw to opponents; dishonest
 *    clients can cheat but stakes are low (casual co-op play)
 *  - referee: the module validates everything and its broadcasts are the
 *    only state clients ever see; raw payloads are never forwarded
 *  - authoritative: referee plus server-driven simulation (future
 *    real-time games)
 */
export type TrustModel = 'relay' | 'referee' | 'authoritative';

export interface ServerModuleContext {
  /** Send an opaque payload to every seat in the room. */
  broadcast(roomId: string, payload: unknown, exceptSeat?: number): void;
  /** Send an opaque payload to one seat only. */
  sendToSeat(roomId: string, seat: number, payload: unknown): void;
  /** Ask the core to send a turn notification to the player holding a seat. */
  notifyTurn(roomId: string, seat: number): void;
  /**
   * Mark a room finished. Finished rooms are retained briefly for final
   * state sync and rematch, then cleaned up by the core.
   *
   * The optional outcome feeds the stats tally — a short string in the
   * game's own vocabulary ('x-win', 'draw', 'abandoned'...). The core
   * counts it without interpreting it; modules call finishRoom once per
   * completed game, so each call is one outcome.
   */
  finishRoom(roomId: string, outcome?: string): void;
}

/**
 * A game server module. Relay modules may implement only the lifecycle hooks
 * they need; referee/authoritative modules implement validation and state.
 */
export interface ServerGameModule {
  gameId: string;
  moduleVersion: number;
  minPlayers: number;
  maxPlayers: number;
  trustModel: TrustModel;
  /** Milliseconds a disconnected seat is held before the player is dropped. */
  reconnectGraceMs: number;

  /** Called when a room for this game becomes active. */
  onRoomStart?(ctx: ServerModuleContext, roomId: string, seats: number): void;
  /**
   * Called when a seat joins or rejoins, after the joined message is sent.
   * Referee modules use this to send full state to the seat: on first join
   * it is the initial sync, on resume it is the resync after a reconnect.
   */
  onSeatJoin?(ctx: ServerModuleContext, roomId: string, seat: number, resumed: boolean): void;
  /** Validate/handle a game payload from a seat. Return false to reject. */
  onMessage?(
    ctx: ServerModuleContext,
    roomId: string,
    seat: number,
    payload: unknown,
  ): boolean | void;
  /** Called when a seat disconnects (within grace) or leaves permanently. */
  onSeatVacated?(ctx: ServerModuleContext, roomId: string, seat: number, permanent: boolean): void;
  /** Serialize room state for restart recovery. Undefined means no persistence. */
  serialize?(roomId: string): unknown;
  /** Restore from a snapshot after server restart. Return false if unrestorable. */
  restore?(ctx: ServerModuleContext, roomId: string, snapshot: unknown): boolean;
}
