/**
 * Where the game server lives. The value is public (everything shipped to
 * the browser is), baked in at build time from VITE_SERVER_ORIGIN. In local
 * development it defaults to the dev server port; in production an empty
 * value means "no server configured" and online features report themselves
 * as unavailable rather than failing mysteriously.
 */
export function serverOrigin(): string {
  const configured = import.meta.env.VITE_SERVER_ORIGIN as string | undefined;
  if (configured) return configured.replace(/\/$/, '');
  return import.meta.env.DEV ? 'http://localhost:8080' : '';
}
