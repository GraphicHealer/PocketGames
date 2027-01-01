/**
 * Reconnect backoff policy: exponential growth with jitter so many clients
 * do not retry in lockstep after a server restart, capped so the server is
 * never hammered. Pure and injectable for deterministic tests.
 */
export interface BackoffOptions {
  baseMs?: number;
  factor?: number;
  maxMs?: number;
  /** After this many consecutive failures, stop retrying automatically. */
  maxAttempts?: number;
  random?: () => number;
}

export class Backoff {
  private attempts = 0;
  private readonly baseMs: number;
  private readonly factor: number;
  private readonly maxMs: number;
  private readonly maxAttempts: number;
  private readonly random: () => number;

  constructor(options: BackoffOptions = {}) {
    this.baseMs = options.baseMs ?? 500;
    this.factor = options.factor ?? 2;
    this.maxMs = options.maxMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 8;
    this.random = options.random ?? Math.random;
  }

  /** Delay for the next retry, or null once automatic retries should stop. */
  nextDelayMs(): number | null {
    if (this.attempts >= this.maxAttempts) return null;
    const exponential = Math.min(this.baseMs * this.factor ** this.attempts, this.maxMs);
    this.attempts += 1;
    // ±25% jitter.
    return exponential * (0.75 + this.random() * 0.5);
  }

  reset(): void {
    this.attempts = 0;
  }

  get exhausted(): boolean {
    return this.attempts >= this.maxAttempts;
  }
}
