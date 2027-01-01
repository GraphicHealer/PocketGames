import { describe, expect, it } from 'vitest';
import { clientMessageSchema, PROTOCOL_VERSION } from '../src/index.js';

describe('clientMessageSchema', () => {
  it('parses a join message', () => {
    const msg = clientMessageSchema.parse({
      type: 'join',
      roomCode: 'abc123',
      playerToken: 'x'.repeat(32),
    });
    expect(msg.type).toBe('join');
  });

  it('rejects unknown message types', () => {
    expect(clientMessageSchema.safeParse({ type: 'exec', cmd: 'rm -rf' }).success).toBe(false);
  });

  it('rejects malformed join messages', () => {
    expect(clientMessageSchema.safeParse({ type: 'join' }).success).toBe(false);
    expect(
      clientMessageSchema.safeParse({ type: 'join', roomCode: 'abc', playerToken: 'short' })
        .success,
    ).toBe(false);
  });

  it('parses relayed game payloads as opaque', () => {
    const msg = clientMessageSchema.parse({ type: 'game', payload: { anything: [1, 2, 3] } });
    expect(msg.type).toBe('game');
  });

  it('defines a positive protocol version', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThan(0);
  });
});
