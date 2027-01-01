/**
 * Build-time game discovery for the static client.
 *
 * Scans games/<id>/game.json manifests, validates them against the shared
 * protocol schema and writes:
 *   client/generated/games.json              - the menu/offline-cache registry
 *   client/generated/games/<id>/index.html   - one HTML page per game route
 *
 * GitHub Pages returns 404 for paths without a file, so every game route
 * needs a real emitted HTML file. Adding a game never requires editing the
 * menu or the build; dropping a directory into games/ is enough.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameManifestSchema, gameRegistrySchema } from '@pocket-games/protocol';

const here = dirname(fileURLToPath(import.meta.url));
const clientRoot = resolve(here, '..');
const repoRoot = resolve(clientRoot, '..');

const GAME_PAGE_TEMPLATE = (id) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>Game</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="../../../../games/${id}/client/main.ts"></script>
  </body>
</html>
`;

/**
 * @param {object} options
 * @param {string} [options.gamesDir] directory containing per-game folders
 * @param {string} [options.outDir] output directory for generated files
 * @returns {{ registry: object, gameIds: string[], htmlFiles: string[] }}
 */
export function discoverGames(options = {}) {
  const gamesDir = options.gamesDir ?? join(repoRoot, 'games');
  const outDir = options.outDir ?? join(clientRoot, 'generated');
  mkdirSync(outDir, { recursive: true });

  /** @type {object[]} */
  const entries = [];
  /** @type {string[]} */
  const errors = [];

  if (existsSync(gamesDir)) {
    for (const dirName of readdirSync(gamesDir, { withFileTypes: true })) {
      if (!dirName.isDirectory()) continue;
      const manifestPath = join(gamesDir, dirName.name, 'game.json');
      if (!existsSync(manifestPath)) continue;

      let raw;
      try {
        raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
      } catch (err) {
        errors.push(`${manifestPath}: invalid JSON - ${err.message}`);
        continue;
      }

      const parsed = gameManifestSchema.safeParse(raw);
      if (!parsed.success) {
        errors.push(`${manifestPath}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
        continue;
      }
      const manifest = parsed.data;

      if (manifest.id !== dirName.name) {
        errors.push(`${manifestPath}: manifest id "${manifest.id}" must match directory name`);
        continue;
      }

      const clientEntry = join(gamesDir, dirName.name, 'client', 'main.ts');
      if (!existsSync(clientEntry)) {
        errors.push(`${manifestPath}: missing client entry games/${dirName.name}/client/main.ts`);
        continue;
      }

      const hasServerModule = existsSync(join(gamesDir, dirName.name, 'server', 'module.ts'));
      entries.push({ ...manifest, hasServerModule });
    }
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));

  if (errors.length > 0) {
    throw new Error(`Game discovery failed:\n${errors.join('\n')}`);
  }

  // One HTML file per game route so GitHub Pages never 404s a valid game URL.
  const htmlFiles = [];
  for (const entry of entries) {
    const routePath = entry.path.replace(/^\/games\//, '');
    const pageDir = join(outDir, 'games', routePath);
    mkdirSync(pageDir, { recursive: true });
    const htmlFile = join(pageDir, 'index.html');
    writeFileSync(htmlFile, GAME_PAGE_TEMPLATE(entry.id));
    htmlFiles.push(htmlFile);
  }

  const registry = gameRegistrySchema.parse({
    generatedAt: new Date().toISOString(),
    games: entries,
  });
  writeFileSync(join(outDir, 'games.json'), `${JSON.stringify(registry, null, 2)}\n`);

  return { registry, gameIds: entries.map((e) => e.id), htmlFiles };
}

// CLI entry point: `node scripts/discover-games.mjs`
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { gameIds } = discoverGames();
  console.log(`Discovered ${gameIds.length} game(s): ${gameIds.join(', ') || '(none yet)'}`);
}
