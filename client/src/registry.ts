/**
 * Access to the generated static-site registry beyond the menu: board
 * definitions, primarily. The registry is build-time data, so lookups are
 * synchronous and free.
 */
import type { RegistryEntry, ScoreBoardDef } from '@pocket-games/protocol';
import registryJson from '../generated/games.json';

const games = (registryJson as { games: RegistryEntry[] }).games;

export function registryGame(gameId: string): RegistryEntry | undefined {
  return games.find((g) => g.id === gameId);
}

/** Board definition with safe defaults when a game predates direction data. */
export function boardDef(gameId: string, boardId: string): ScoreBoardDef {
  const def = registryGame(gameId)?.highScores.find((b) => b.id === boardId);
  return def ?? { id: boardId, direction: 'desc', format: 'integer' };
}
