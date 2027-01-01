/**
 * Build-time game discovery for the static client.
 *
 * Scans games/<id>/game.json manifests, validates them against the shared
 * protocol schema and writes:
 *   client/generated/games.json              - the menu/offline-cache registry
 *   client/games/<id>/index.html             - one HTML page per game route
 *     (must mirror the public route: vite emits HTML at its path relative
 *     to the client root, so shells live where dist output should land)
 *   client/generated/locales/<locale>.json   - shell + per-game merged catalogs
 *
 * Icons are inlined into the registry as data URIs: no extra requests, they
 * work offline and they render through <img>, never as HTML. Game UI strings
 * ship with the game in games/<id>/locales/ so a game directory is
 * self-contained; discovery merges them under the games.<id> namespace and
 * validates that title/description keys actually resolve.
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

const FALLBACK_LOCALE = 'en';

const GAME_PAGE_TEMPLATE = () => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="color-scheme" content="light dark" />
    <meta name="theme-color" content="#263256" />
    <link rel="icon" type="image/png" href="/icons/icon-192.png" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <title>Game</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
`;

function lookupKey(catalog, dottedKey) {
  let node = catalog;
  for (const part of dottedKey.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return undefined;
    node = node[part];
  }
  return node;
}

function readJsonFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * @param {object} options
 * @param {string} [options.gamesDir] directory containing per-game folders
 * @param {string} [options.outDir] output directory for registry/locale data
 * @param {string} [options.pagesDir] output directory for route page shells
 * @returns {{ registry: object, gameIds: string[], htmlFiles: string[] }}
 */
export function discoverGames(options = {}) {
  const gamesDir = options.gamesDir ?? join(repoRoot, 'games');
  const outDir = options.outDir ?? join(clientRoot, 'generated');
  const pagesDir = options.pagesDir ?? join(clientRoot, 'games');
  mkdirSync(outDir, { recursive: true });

  /** @type {object[]} */
  const entries = [];
  /** @type {string[]} */
  const errors = [];
  /** @type {Record<string, Record<string, unknown>>} locale -> games namespace map */
  const gameCatalogs = {};

  if (existsSync(gamesDir)) {
    for (const dirName of readdirSync(gamesDir, { withFileTypes: true })) {
      if (!dirName.isDirectory()) continue;
      const gameDir = join(gamesDir, dirName.name);
      const manifestPath = join(gameDir, 'game.json');
      if (!existsSync(manifestPath)) continue;

      let raw;
      try {
        raw = readJsonFile(manifestPath);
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

      const clientEntry = join(gameDir, 'client', 'main.ts');
      if (!existsSync(clientEntry)) {
        errors.push(`${manifestPath}: missing client entry games/${dirName.name}/client/main.ts`);
        continue;
      }

      // Icon: must exist, must be SVG. Inlined as a data URI in the registry.
      const iconPath = join(gameDir, manifest.icon);
      if (!existsSync(iconPath)) {
        errors.push(`${manifestPath}: missing icon file games/${dirName.name}/${manifest.icon}`);
        continue;
      }
      const iconBytes = readFileSync(iconPath);
      if (!iconBytes.subarray(0, 200).toString('utf8').trimStart().startsWith('<svg')) {
        errors.push(`${manifestPath}: icon must be an SVG file starting with <svg`);
        continue;
      }
      const iconDataUri = `data:image/svg+xml;base64,${iconBytes.toString('base64')}`;

      // Locales: the fallback catalog is required so keys always resolve.
      const localesDir = join(gameDir, 'locales');
      const fallbackCatalogPath = join(localesDir, `${FALLBACK_LOCALE}.json`);
      if (!existsSync(fallbackCatalogPath)) {
        errors.push(`${manifestPath}: missing fallback catalog games/${dirName.name}/locales/${FALLBACK_LOCALE}.json`);
        continue;
      }

      /** @type {Record<string, object>} */
      const catalogs = {};
      for (const file of readdirSync(localesDir)) {
        if (!file.endsWith('.json')) continue;
        const locale = file.replace(/\.json$/, '');
        try {
          catalogs[locale] = readJsonFile(join(localesDir, file));
        } catch (err) {
          errors.push(`${join(localesDir, file)}: invalid JSON - ${err.message}`);
        }
      }
      if (errors.length > 0) continue;

      // Validate title/description keys resolve in the fallback catalog. Keys
      // are namespaced as games.<id>.* when merged.
      const fallbackMerged = { games: { [manifest.id]: catalogs[FALLBACK_LOCALE] } };
      for (const key of [manifest.titleKey, manifest.descriptionKey]) {
        if (typeof lookupKey(fallbackMerged, key) !== 'string') {
          errors.push(`${manifestPath}: key "${key}" does not resolve to a string in ${FALLBACK_LOCALE}.json`);
        }
      }
      if (errors.length > 0) continue;

      for (const [locale, catalog] of Object.entries(catalogs)) {
        gameCatalogs[locale] ??= {};
        gameCatalogs[locale][manifest.id] = catalog;
      }

      const hasServerModule = existsSync(join(gameDir, 'server', 'module.ts'));
      entries.push({ ...manifest, hasServerModule, iconDataUri });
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
    const pageDir = join(pagesDir, routePath);
    mkdirSync(pageDir, { recursive: true });
    const htmlFile = join(pageDir, 'index.html');
    writeFileSync(htmlFile, GAME_PAGE_TEMPLATE());
    // Same-directory shim: vite resolves HTML script URLs against the client
    // root, which breaks direct references into ../games. JS imports inside
    // the client root resolve on the real filesystem, so the shim bridges.
    writeFileSync(
      join(pageDir, 'main.ts'),
      `// Generated by discover-games.mjs - do not edit.\nimport '../../../games/${entry.id}/client/main.js';\n`,
    );
    htmlFiles.push(htmlFile);
  }

  const registry = gameRegistrySchema.parse({
    generatedAt: new Date().toISOString(),
    games: entries,
  });
  writeFileSync(join(outDir, 'games.json'), `${JSON.stringify(registry, null, 2)}\n`);

  // Merged per-locale game catalogs, nested under the games namespace.
  const localesOutDir = join(outDir, 'locales');
  mkdirSync(localesOutDir, { recursive: true });
  for (const [locale, gamesNamespace] of Object.entries(gameCatalogs)) {
    writeFileSync(
      join(localesOutDir, `${locale}.json`),
      `${JSON.stringify({ games: gamesNamespace }, null, 2)}\n`,
    );
  }
  // Always emit the fallback catalog so imports never break with zero games.
  if (!gameCatalogs[FALLBACK_LOCALE]) {
    writeFileSync(join(localesOutDir, `${FALLBACK_LOCALE}.json`), '{ "games": {} }\n');
  }

  return { registry, gameIds: entries.map((e) => e.id), htmlFiles };
}

// CLI entry point: `node scripts/discover-games.mjs`
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { gameIds } = discoverGames();
  console.log(`Discovered ${gameIds.length} game(s): ${gameIds.join(', ') || '(none yet)'}`);
}
