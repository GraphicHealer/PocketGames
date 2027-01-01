/**
 * Lightweight reachability probe for the game server. Games use this to
 * grey out online modes rather than letting players walk into a dead end.
 * Results are cached briefly so re-rendering a picker does not spam probes.
 */
import { serverOrigin } from './server-origin.js';

const CACHE_MS = 15_000;
const TIMEOUT_MS = 4_000;

let cached: { at: number; reachable: boolean } | null = null;

export async function serverReachable(): Promise<boolean> {
  const origin = serverOrigin();
  if (!origin) return false;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.reachable;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(`${origin}/api/health`, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    cached = { at: Date.now(), reachable: res.ok };
  } catch {
    cached = { at: Date.now(), reachable: false };
  }
  return cached.reachable;
}
