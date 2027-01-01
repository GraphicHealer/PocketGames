export interface DiscoverOptions {
  gamesDir?: string;
  outDir?: string;
}

export interface DiscoverResult {
  registry: { generatedAt: string; games: unknown[] };
  gameIds: string[];
  htmlFiles: string[];
}

export function discoverGames(options?: DiscoverOptions): DiscoverResult;
