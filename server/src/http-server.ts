/**
 * Plain HTTP API. The container speaks plain HTTP internally; deployers put
 * it behind an HTTPS/WSS reverse proxy. CORS is strict: only configured
 * static-site origins receive cross-origin access.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { scoreSubmissionSchema, type ServerGameModule } from '@pocket-games/protocol';
import { PROTOCOL_VERSION } from '@pocket-games/protocol';
import { isOriginAllowed, type ServerConfig } from './config.js';
import type { Logger } from './logging.js';
import { RateLimiter } from './rate-limit.js';
import type { RoomManager } from './rooms.js';
import { issueScoredRunToken, submitScore } from './scores.js';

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

const MAX_BODY_BYTES = 8 * 1024;

/** Read a size-capped JSON body; resolves undefined on parse failure. */
function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body-too-large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(undefined);
      }
    });
    req.on('error', () => resolve(undefined));
  });
}

export function createHttpServer(
  config: ServerConfig,
  logger: Logger,
  rooms: RoomManager,
  modules: Map<string, ServerGameModule>,
  db: DatabaseSync,
  scoreBoards: ReadonlyMap<string, readonly string[]> = new Map(),
): Server {
  const submitRate = new RateLimiter(10, 10 / 60); // 10 submissions/min per IP
  const tokenRate = new RateLimiter(20, 20 / 60); // scored-run tokens are cheap but capped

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

    if (req.method === 'POST' && scoresMatch) {
      const gameId = scoresMatch[1]!;
      const ip = req.socket.remoteAddress ?? 'unknown';
      // Validated against manifest-declared boards, not server modules:
      // offline-only games have no module yet still submit scores.
      const declaredBoards = scoreBoards.get(gameId);
      if (!declaredBoards) {
        sendJson(res, 404, { error: 'unknown-game' });
        return;
      }
      if (!submitRate.take(ip)) {
        sendJson(res, 429, { accepted: false, qualified: false, reason: 'rate-limited' });
        return;
      }
      readJsonBody(req)
        .then((body) => {
          const parsed = scoreSubmissionSchema.safeParse(body);
          if (!parsed.success || !declaredBoards.includes(parsed.data.board)) {
            sendJson(res, 422, { accepted: false, qualified: false, reason: 'invalid' });
            return;
          }
          const result = submitScore(db, gameId, parsed.data);
          const { httpStatus, ...response } = result;
          sendJson(res, httpStatus, response);
        })
        .catch(() => {
          sendJson(res, 413, { accepted: false, qualified: false, reason: 'invalid' });
        });
      return;
    }

    // Scored-run token issuance: provenance for offline-capable clients,
    // which may prefetch a small batch before losing connectivity.
    if (req.method === 'POST' && url.pathname === '/api/scored-run') {
      const ip = req.socket.remoteAddress ?? 'unknown';
      if (!tokenRate.take(ip)) {
        sendJson(res, 429, { error: 'rate-limited' });
        return;
      }
      readJsonBody(req)
        .then((body) => {
          const input = body as { gameId?: unknown; board?: unknown } | undefined;
          if (
            typeof input?.gameId !== 'string' ||
            typeof input?.board !== 'string' ||
            !scoreBoards.get(input.gameId)?.includes(input.board)
          ) {
            sendJson(res, 422, { error: 'invalid' });
            return;
          }
          sendJson(res, 201, issueScoredRunToken(db, input.gameId, input.board));
        })
        .catch(() => {
          sendJson(res, 413, { error: 'invalid' });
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
