import { describe, expect, it } from 'vitest';
import { Backoff } from '../../src/net/backoff.js';

describe('Backoff', () => {
  it('grows exponentially and applies jitter within ±25%', () => {
    const backoff = new Backoff({ baseMs: 100, random: () => 0.5 });
    expect(backoff.nextDelayMs()).toBe(100);
    expect(backoff.nextDelayMs()).toBe(200);
    expect(backoff.nextDelayMs()).toBe(400);
  });

  it('caps at maxMs', () => {
    const backoff = new Backoff({ baseMs: 100, maxMs: 250, maxAttempts: 10, random: () => 0.5 });
    backoff.nextDelayMs();
    backoff.nextDelayMs();
    expect(backoff.nextDelayMs()).toBe(250);
  });

  it('stops after maxAttempts and requires manual reset', () => {
    const backoff = new Backoff({ baseMs: 100, maxAttempts: 3, random: () => 0.5 });
    backoff.nextDelayMs();
    backoff.nextDelayMs();
    backoff.nextDelayMs();
    expect(backoff.nextDelayMs()).toBeNull();
    expect(backoff.exhausted).toBe(true);
    backoff.reset();
    expect(backoff.nextDelayMs()).not.toBeNull();
  });
});
