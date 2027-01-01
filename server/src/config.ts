/**
 * Runtime configuration. The container is a plain HTTP/WebSocket service
 * meant to sit behind an HTTPS/WSS reverse proxy. Production startup fails
 * closed when required origin/proxy settings are missing rather than
 * silently allowing every origin or trusting every forwarding header.
 */

export interface ServerConfig {
  appVersion: string;
  host: string;
  port: number;
  dbPath: string;
  /** Origins allowed to use the HTTP API and open WebSocket connections. */
  allowedOrigins: string[];
  /** Whether X-Forwarded-For from the immediate peer is trusted. */
  trustProxy: boolean;
  nodeEnv: 'development' | 'production' | 'test';
  maxConnectionsPerIp: number;
  maxRoomsPerIp: number;
  maxConnectionsGlobal: number;
  maxRoomsGlobal: number;
}

function int(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid positive integer configuration value: ${value}`);
  }
  return parsed;
}

/**Exact allowlist match in production; in development any localhost port is
 * accepted because vite moves ports when occupied and nobody should have to
 * care. Never relax this in production: the allowlist is the first filter.
 */
export function isOriginAllowed(origin: string, config: ServerConfig): boolean {
  if (config.allowedOrigins.includes(origin)) return true;
  if (config.nodeEnv === 'production') return false;
  try {
    const url = new URL(origin);
    return (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = (env.NODE_ENV ?? 'development') as ServerConfig['nodeEnv'];
  if (!['development', 'production', 'test'].includes(nodeEnv)) {
    throw new Error(`NODE_ENV must be development, production or test, got: ${nodeEnv}`);
  }

  const originsRaw = env.ALLOWED_ORIGINS ?? '';
  const allowedOrigins = originsRaw
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (nodeEnv === 'production' && allowedOrigins.length === 0) {
    // Fail closed: an open-origin production server invites cross-site abuse.
    throw new Error(
      'ALLOWED_ORIGINS must list the static-site origin(s) in production ' +
        '(comma-separated, e.g. https://example.github.io). Refusing to start open.',
    );
  }
  if (nodeEnv !== 'production' && allowedOrigins.length === 0) {
    allowedOrigins.push('http://localhost:5173');
  }

  return {
    // Baked into the image from the release tag at build time; 'dev' means
    // a local build. Never edit a constant to release — the tag is truth.
    appVersion: env.APP_VERSION ?? 'dev',
    host: env.HOST ?? '0.0.0.0',
    port: int(env.PORT, 8080),
    dbPath: env.DB_PATH ?? './data/pocket-games.db',
    allowedOrigins,
    trustProxy: env.TRUST_PROXY === 'true',
    nodeEnv,
    // Defaults sized for small public usage behind shared hotspots: several
    // players can share one IP, so per-IP limits stay generous.
    maxConnectionsPerIp: int(env.MAX_CONNECTIONS_PER_IP, 30),
    maxRoomsPerIp: int(env.MAX_ROOMS_PER_IP, 10),
    maxConnectionsGlobal: int(env.MAX_CONNECTIONS_GLOBAL, 300),
    maxRoomsGlobal: int(env.MAX_ROOMS_GLOBAL, 100),
  };
}
