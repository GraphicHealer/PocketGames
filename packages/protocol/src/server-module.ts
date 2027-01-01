/**
 * Contract between the server core and per-game server modules.
 * The core intentionally knows nothing about individual game rules.
 */

export type TrustModel = 'relay' | 'referee' | 'authoritative';

export interface ServerModuleContext {
  /** Send an opaque payload to every seat in the room. */
  broadcast(roomId: string, payload: unknown, exceptSeat?: number): void;
  /** Send an opaque payload to one seat only. */
  sendToSeat(roomId: string, seat: number, payload: unknown): void;
  /** Ask the core to send a turn notification to the player holding a seat. */
  notifyTurn(roomId: string, seat: number): void;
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
