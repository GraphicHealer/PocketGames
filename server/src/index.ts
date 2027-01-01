/**
 * Server bootstrap: configuration, database, module discovery, HTTP API,
 * WebSocket gateway and graceful shutdown. Startup fails closed when
 * production configuration is incomplete.
 */
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { incrementTally, recordPlayerSighting } from './stats.js';
import { cleanupScoredRunTokens } from './scores.js';
import { scoreBoards } from './generated/score-boards.js';
import { createHttpServer } from './http-server.js';
import { Logger } from './logging.js';
import { loadModules } from './modules.js';
import { RoomManager } from './rooms.js';
import { WsGateway } from './ws-server.js';

export async function startServer(): Promise<{ close: () => Promise<void> }> {
  const config = loadConfig();
  const logger = new Logger(config.nodeEnv === 'development' ? 'debug' : 'info');

  const db = openDatabase(config.dbPath);
  const modules = loadModules();
  const rooms = new RoomManager(db, modules, logger.child({ component: 'rooms' }), {
    maxRoomsPerIp: config.maxRoomsPerIp,
    maxRoomsGlobal: config.maxRoomsGlobal,
  });
  const gateway = new WsGateway(config, logger.child({ component: 'ws' }), rooms, modules, db);
  rooms.lifecycleListener = (room, lifecycle) => {
    // Durable tallies: rooms themselves are ephemeral, so anything the
    // stats dashboard shows all-time must be counted at transition time.
    // Restored rooms never re-fire transitions, so restarts cannot
    // double-count.
    if (lifecycle !== 'active') return;
    incrementTally(db, room.gameId, 'started');
    // Unique players are counted when play actually begins, not when a
    // connection merely pokes the queue — a room that never fills records
    // nobody. Sighting failures must never break play.
    for (const seat of room.seats) {
      if (!seat) continue;
      try {
        recordPlayerSighting(db, seat.playerToken);
      } catch {
        logger.warn('player sighting failed');
      }
    }
    const module = modules.get(room.gameId);
    const seats = room.seats.filter((s) => s !== null).length;
    module?.onRoomStart?.(gateway, room.id, seats);
  };
  rooms.restoreRooms(gateway);
  const httpServer = createHttpServer(
    config,
    logger.child({ component: 'http' }),
    rooms,
    modules,
    db,
    scoreBoards,
  );
  gateway.attach(httpServer);

  const sweepTimer = setInterval(() => {
    rooms.sweep(gateway);
    cleanupScoredRunTokens(db);
  }, 60_000);
  sweepTimer.unref();

  await new Promise<void>((resolve) => {
    httpServer.listen(config.port, config.host, () => resolve());
  });

  logger.info('server started', {
    host: config.host,
    port: config.port,
    modules: [...modules.keys()],
    trustProxy: config.trustProxy,
    allowedOriginCount: config.allowedOrigins.length,
  });

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    logger.info('server shutting down');
    clearInterval(sweepTimer);
    await gateway.shutdown();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    db.close();
  };

  process.on('SIGTERM', () => void close().then(() => process.exit(0)));
  process.on('SIGINT', () => void close().then(() => process.exit(0)));

  return { close };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '');
if (isMain) {
  startServer().catch((err) => {
    process.stderr.write(`Fatal startup error: ${err instanceof Error ? err.message : err}\n`);
    process.exit(1);
  });
}
