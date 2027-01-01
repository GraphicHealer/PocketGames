/**
 * Plain HTTP API. The container speaks plain HTTP internally; deployers put
 * it behind an HTTPS/WSS reverse proxy. CORS is strict: only configured
 * static-site origins receive cross-origin access.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerGameModule } from '@pocket-games/protocol';
import { PROTOCOL_VERSION } from '@pocket-games/protocol';
import { isOriginAllowed, type ServerConfig } from './config.js';
import type { Logger } from './logging.js';
import type { RoomManager } from './rooms.js';

const SERVER_VERSION = '0.1.0';

function setSecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
}

function applyCors(req: IncomingMessage, res: ServerResponse, config: ServerConfig): void {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, config)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createHttpServer(
  config: ServerConfig,
  logger: Logger,
  rooms: RoomManager,
  modules: Map<string, ServerGameModule>,
  db: DatabaseSync,
): Server {
  return createServer((req, res) => {
    setSecurityHeaders(res);
    applyCors(req, res, config);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/version') {
      sendJson(res, 200, {
        server: SERVER_VERSION,
        protocol: PROTOCOL_VERSION,
        modules: [...modules.values()].map((m) => ({ gameId: m.gameId, version: m.moduleVersion })),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/games') {
      sendJson(res, 200, {
        games: [...modules.values()].map((m) => ({
          gameId: m.gameId,
          players: { min: m.minPlayers, max: m.maxPlayers },
          trustModel: m.trustModel,
        })),
      });
      return;
    }

    // Read-only top-10 boards. Score ordering is highest-first; boards
    // where lower scores win will declare direction when games land.
    const scoresMatch = url.pathname.match(/^\/api\/scores\/([a-z0-9][a-z0-9-]{1,47})$/);
    if (req.method === 'GET' && scoresMatch) {
      const gameId = scoresMatch[1]!;
      const board = url.searchParams.get('board');
      if (!board || board.length > 64) {
        sendJson(res, 400, { error: 'missing-board' });
        return;
      }
      const rows = db
        .prepare(
          `SELECT display_name, score, created_at FROM high_scores
           WHERE game_id = ? AND board = ?
           ORDER BY score DESC, id ASC LIMIT 10`,
        )
        .all(gameId, board) as { display_name: string; score: number; created_at: string }[];
      sendJson(res, 200, {
        gameId,
        board,
        entries: rows.map((row, index) => ({
          rank: index + 1,
          displayName: row.display_name,
          score: row.score,
          createdAt: row.created_at,
        })),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/stats') {
      sendJson(res, 200, { activeRooms: rooms.size });
      return;
    }

    logger.debug('unmatched http request', { method: req.method, path: url.pathname });
    sendJson(res, 404, { error: 'not-found' });
  });
}
