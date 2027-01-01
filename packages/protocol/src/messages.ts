import { z } from 'zod';

/**
 * Wire protocol for the multiplayer WebSocket endpoint.
 * Every message is schema-validated on the server; TypeScript types alone
 * do not protect against arbitrary network input.
 */

export const PROTOCOL_VERSION = 1;

/* ---------------- client -> server ---------------- */

export const joinMessageSchema = z.object({
  type: z.literal('join'),
  /** Room code typed by the user, or full join token from an invite link. */
  roomCode: z.string().min(1).max(128),
  /** Stable anonymous local identity token, generated per browser profile. */
  playerToken: z.string().min(16).max(128),
  /** Seat reconnect token when resuming a held seat. */
  reconnectToken: z.string().max(128).optional(),
  displayName: z.string().min(1).max(32).optional(),
  gameVersion: z.number().int().min(1).optional(),
});

export const createRoomMessageSchema = z.object({
  type: z.literal('create'),
  gameId: z.string().min(1).max(48),
  private: z.boolean().default(true),
  playerToken: z.string().min(16).max(128),
  displayName: z.string().min(1).max(32).optional(),
  gameVersion: z.number().int().min(1).optional(),
  options: z.record(z.string(), z.unknown()).optional(),
});

export const leaveMessageSchema = z.object({
  type: z.literal('leave'),
});

/** Simple matchmaking: join a compatible public waiting room or create one. */
export const quickplayMessageSchema = z.object({
  type: z.literal('quickplay'),
  gameId: z.string().min(1).max(48),
  playerToken: z.string().min(16).max(128),
  displayName: z.string().min(1).max(32).optional(),
  gameVersion: z.number().int().min(1).optional(),
});

export const gameMessageSchema = z.object({
  type: z.literal('game'),
  /** Opaque game-specific payload, interpreted only by the game module. */
  payload: z.unknown(),
});

export const pingMessageSchema = z.object({
  type: z.literal('ping'),
});

export const clientMessageSchema = z.discriminatedUnion('type', [
  joinMessageSchema,
  createRoomMessageSchema,
  quickplayMessageSchema,
  leaveMessageSchema,
  gameMessageSchema,
  pingMessageSchema,
]);

export type JoinMessage = z.infer<typeof joinMessageSchema>;
export type CreateRoomMessage = z.infer<typeof createRoomMessageSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/* ---------------- server -> client ---------------- */

export const joinedMessageSchema = z.object({
  type: z.literal('joined'),
  roomId: z.string(),
  /** Typed invite code the player can share with others. */
  roomCode: z.string(),
  seat: z.number().int().min(0),
  reconnectToken: z.string(),
  moduleVersion: z.number().int().min(1),
});

export const errorMessageSchema = z.object({
  type: z.literal('error'),
  code: z.enum([
    'malformed',
    'version-mismatch',
    'room-not-found',
    'room-full',
    'rate-limited',
    'server-busy',
    'opened-elsewhere',
    'server-error',
  ]),
  message: z.string().max(500),
});

export const pongMessageSchema = z.object({
  type: z.literal('pong'),
});

/** Envelope for game traffic forwarded or produced by the server. */
export const serverGameMessageSchema = z.object({
  type: z.literal('game'),
  /** Room-scoped monotonic sequence number for gap/duplicate detection. */
  seq: z.number().int().min(0),
  /** Present when the message originates from a player seat. */
  fromSeat: z.number().int().min(0).optional(),
  payload: z.unknown(),
});

/** Server-to-client message union. */
export const serverMessageSchema = z.discriminatedUnion('type', [
  joinedMessageSchema,
  errorMessageSchema,
  pongMessageSchema,
  serverGameMessageSchema,
]);

export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type JoinedMessage = z.infer<typeof joinedMessageSchema>;
export type ErrorMessage = z.infer<typeof errorMessageSchema>;
export type ErrorCode = z.infer<typeof errorMessageSchema>['code'];
export type ServerGameMessage = z.infer<typeof serverGameMessageSchema>;
