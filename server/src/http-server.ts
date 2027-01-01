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
import { dashboardHtml } from './dashboard.js';
import { peakConcurrency, playerCounts, readOutcomes, readTallies, recordClientReport } from './stats.js';
import { allGameIds, gameTitles, outcomeLabels } from './generated/game-catalog.js';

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
  scoreBoards: ReadonlyMap<string, readonly { id: string; direction: 'asc' | 'desc'; format: 'integer' | 'time' }[]> = new Map(),
): Server {
  const submitRate = new RateLimiter(10, 10 / 60); // 10 submissions/min per IP
  const tokenRate = new RateLimiter(20, 20 / 60); // scored-run tokens are cheap but capped
  const reportRate = new RateLimiter(20, 20 / 60); // stats reports flush in small batches
  const startedAt = Date.now();

  return createServer((req, res) => {
    setSecurityHeaders(res);
    applyCors(req, res, config);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(dashboardHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/version') {
      sendJson(res, 200, {
        server: config.appVersion,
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

    // Read-only top-10 boards, ordered by the board's declared direction.
    const scoresMatch = url.pathname.match(/^\/api\/scores\/([a-z0-9][a-z0-9-]{1,47})$/);
    if (req.method === 'GET' && scoresMatch) {
      const gameId = scoresMatch[1]!;
      const board = url.searchParams.get('board');
      if (!board || board.length > 64) {
        sendJson(res, 400, { error: 'missing-board' });
        return;
      }
      const direction = scoreBoards.get(gameId)?.find((b) => b.id === board)?.direction ?? 'desc';
      const order = direction === 'asc' ? 'ASC' : 'DESC';
      const rows = db
        .prepare(
          `SELECT display_name, score, created_at FROM high_scores
           WHERE game_id = ? AND board = ?
           ORDER BY score ${order}, id ASC LIMIT 10`,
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
          const boardDef = declaredBoards.find((b) => b.id === parsed.data?.board);
          if (!parsed.success || !boardDef) {
            sendJson(res, 422, { accepted: false, qualified: false, reason: 'invalid' });
            return;
          }
          const result = submitScore(db, gameId, parsed.data, boardDef.direction);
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
            !scoreBoards.get(input.gameId)?.some((b) => b.id === input.board)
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
      const live = rooms.liveStats();
      const tallies = new Map(readTallies(db).map((row) => [row.gameId, row]));
      const outcomes = readOutcomes(db);
      const totalScores = (
        db.prepare('SELECT COUNT(*) AS n FROM high_scores').get() as { n: number }
      ).n;

      // Every manifest game appears, even before its first play — the
      // dashboard is the server's public face, not just a scoreboard.
      const games = allGameIds.map((gameId) => {
        const tally = tallies.get(gameId);
        const scores: Record<string, { rank: number; displayName: string; score: number; createdAt: string }[]> = {};
        const boards = scoreBoards.get(gameId) ?? [];
        for (const boardDef of boards) {
          const order = boardDef.direction === 'asc' ? 'ASC' : 'DESC';
          const rows = db
            .prepare(
              `SELECT display_name, score, created_at FROM high_scores
               WHERE game_id = ? AND board = ?
               ORDER BY score ${order}, id ASC LIMIT 10`,
            )
            .all(gameId, boardDef.id) as { display_name: string; score: number; created_at: string }[];
          scores[boardDef.id] = rows.map((row, index) => ({
            rank: index + 1,
            displayName: row.display_name,
            score: row.score,
            createdAt: row.created_at,
          }));
        }
        return {
          gameId,
          boardDefs: boards,
          title: gameTitles.get(gameId) ?? gameId,
          activeRooms: live.activeRoomsByGame.get(gameId) ?? 0,
          tallies: {
            gamesStarted: tally?.gamesStarted ?? 0,
            gamesCompleted: tally?.gamesCompleted ?? 0,
            gamesReported: tally?.gamesReported ?? 0,
          },
          outcomes: outcomes.get(gameId) ?? {},
          outcomeLabels: outcomeLabels.get(gameId) ?? {},
          scores,
        };
      });

      sendJson(res, 200, {
        server: {
          version: config.appVersion,
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        },
        now: { activeRooms: live.totalRooms, connectedPlayers: live.connectedPlayers },
        players: playerCounts(db),
        peakPlayers: peakConcurrency(db),
        totalScores,
        games,
      });
      return;
    }

    // Client-reported offline play counts. Idempotent by report id: clients
    // flush from a local queue and retry until confirmed, so dedupe is the
    // entire correctness story. Online games never arrive here — the server
    // counts those itself on lifecycle transitions.
    if (req.method === 'POST' && url.pathname === '/api/stats/report') {
      const ip = req.socket.remoteAddress ?? 'unknown';
      if (!reportRate.take(ip)) {
        sendJson(res, 429, { accepted: false, reason: 'rate-limited' });
        return;
      }
      readJsonBody(req)
        .then((body) => {
          const input = body as { gameId?: unknown; reportId?: unknown; gamesCompleted?: unknown } | undefined;
          const valid =
            typeof input?.gameId === 'string' &&
            allGameIds.includes(input.gameId) &&
            typeof input.reportId === 'string' &&
            input.reportId.length >= 16 &&
            input.reportId.length <= 64 &&
            typeof input.gamesCompleted === 'number' &&
            Number.isInteger(input.gamesCompleted) &&
            input.gamesCompleted >= 1 &&
            input.gamesCompleted <= 1000;
          if (!valid) {
            sendJson(res, 422, { accepted: false, reason: 'invalid' });
            return;
          }
          const result = recordClientReport(db, input!.reportId as string, input!.gameId as string, input!.gamesCompleted as number);
          sendJson(res, result.duplicate ? 200 : 201, { accepted: true, duplicate: result.duplicate });
        })
        .catch(() => {
          sendJson(res, 413, { accepted: false, reason: 'invalid' });
        });
      return;
    }

    logger.debug('unmatched http request', { method: req.method, path: url.pathname });
    sendJson(res, 404, { error: 'not-found' });
  });
}
