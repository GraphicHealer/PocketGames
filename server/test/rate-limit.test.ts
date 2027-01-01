import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/rate-limit.js';

describe('RateLimiter', () => {
  it('allows up to capacity then rejects', () => {
    const limiter = new RateLimiter(3, 0.1, () => 1000);
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(false);
  });

  it('refills over time', () => {
    let now = 1000;
    const limiter = new RateLimiter(2, 1, () => now);
    limiter.take('ip');
    limiter.take('ip');
    expect(limiter.take('ip')).toBe(false);
    now += 1500; // 1.5 tokens refilled
    expect(limiter.take('ip')).toBe(true);
    expect(limiter.take('ip')).toBe(false);
  });

  it('tracks keys independently', () => {
    const limiter = new RateLimiter(1, 0.1, () => 1000);
    expect(limiter.take('a')).toBe(true);
    expect(limiter.take('a')).toBe(false);
    expect(limiter.take('b')).toBe(true);
  });

  it('sweep drops fully-refilled buckets', () => {
    let now = 1000;
    const limiter = new RateLimiter(1, 1, () => now);
    limiter.take('a');
    expect(limiter.size).toBe(1);
    now += 5000;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });
});
