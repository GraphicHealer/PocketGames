/**
 * Where the game server lives. Comes from the runtime config.json (see
 * config.ts) — editable without rebuilding, which is the whole point for
 * self-hosters. In local development an empty value falls back to the dev
 * server port; in production it means "no server configured" and online
 * features report themselves unavailable.
 */
import { siteConfig } from './config.js';

export function serverOrigin(): string {
  const configured = siteConfig().serverOrigin;
  if (configured) return configured;
  return import.meta.env.DEV ? 'http://localhost:8080' : '';
}
