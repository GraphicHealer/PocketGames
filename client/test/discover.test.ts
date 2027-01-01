import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverGames } from '../scripts/discover-games.mjs';

let work: string;
let gamesDir: string;
let outDir: string;
let pagesDir: string;

function discover() {
  return discoverGames({ gamesDir, outDir, pagesDir });
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>';

function writeGame(id: string, manifest: Record<string, unknown>, opts: { entry?: boolean; icon?: boolean; locales?: boolean } = {}): void {
  const options = { entry: true, icon: true, locales: true, ...opts };
  const dir = join(gamesDir, id);
  mkdirSync(join(dir, 'client'), { recursive: true });
  mkdirSync(join(dir, 'locales'), { recursive: true });
  writeFileSync(join(dir, 'game.json'), JSON.stringify(manifest));
  if (options.entry) writeFileSync(join(dir, 'client', 'main.ts'), 'export {};\n');
  if (options.icon) writeFileSync(join(dir, 'icon.svg'), SVG);
  if (options.locales) {
    writeFileSync(
      join(dir, 'locales', 'en.json'),
      JSON.stringify({ title: `${id} title`, description: `${id} description` }),
    );
  }
}

const validManifest = (id: string) => ({
  id,
  titleKey: `games.${id}.title`,
  descriptionKey: `games.${id}.description`,
  icon: 'icon.svg',
  path: `/games/${id}`,
  players: { min: 1, max: 2 },
  offline: true,
  multiplayer: true,
  highScores: [],
  version: 1,
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'discover-'));
  gamesDir = join(work, 'games');
  outDir = join(work, 'generated');
  pagesDir = join(work, 'pages');
  mkdirSync(gamesDir, { recursive: true });
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('discoverGames', () => {
  it('produces an empty registry when no games exist', () => {
    const { registry, htmlFiles } = discover();
    expect(registry.games).toHaveLength(0);
    expect(htmlFiles).toHaveLength(0);
    expect(existsSync(join(outDir, 'games.json'))).toBe(true);
    // Fallback locale catalog is always emitted so imports never break.
    expect(existsSync(join(outDir, 'locales', 'en.json'))).toBe(true);
  });

  it('registers a valid game and emits its route page', () => {
    writeGame('tic-tac-toe', validManifest('tic-tac-toe'));
    const { registry, htmlFiles } = discover();
    expect(registry.games).toHaveLength(1);
    expect(registry.games[0]?.id).toBe('tic-tac-toe');
    expect(registry.games[0]?.hasServerModule).toBe(false);
    expect(htmlFiles).toHaveLength(1);

    const html = readFileSync(join(pagesDir, 'tic-tac-toe', 'index.html'), 'utf8');
    expect(html).toContain('src="./main.ts"');
    // The generated shim bridges vite root resolution into games/.
    const shim = readFileSync(join(pagesDir!, 'tic-tac-toe', 'main.ts'), 'utf8');
    expect(shim).toContain('games/tic-tac-toe/client/main.js');
  });

  it('inlines the icon as a base64 data URI', () => {
    writeGame('tic-tac-toe', validManifest('tic-tac-toe'));
    const { registry } = discover();
    const uri = registry.games[0]?.iconDataUri as string;
    expect(uri.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(Buffer.from(uri.split(',')[1]!, 'base64').toString()).toBe(SVG);
  });

  it('merges game catalogs under the games.<id> namespace', () => {
    writeGame('klondike', validManifest('klondike'));
    discover();
    const merged = JSON.parse(readFileSync(join(outDir, 'locales', 'en.json'), 'utf8'));
    expect(merged.games.klondike.title).toBe('klondike title');
    expect(merged.games.klondike.description).toBe('klondike description');
  });

  it('marks games that ship a server module', () => {
    writeGame('tic-tac-toe', validManifest('tic-tac-toe'));
    mkdirSync(join(gamesDir, 'tic-tac-toe', 'server'), { recursive: true });
    writeFileSync(join(gamesDir, 'tic-tac-toe', 'server', 'module.ts'), 'export {};\n');
    const { registry } = discover();
    expect(registry.games[0]?.hasServerModule).toBe(true);
  });

  it('fails loudly on invalid manifests', () => {
    writeGame('bad', { id: 'bad' });
    expect(() => discover()).toThrow(/Game discovery failed/);
  });

  it('requires manifest id to match the directory name', () => {
    writeGame('dir-name', validManifest('different-name'));
    expect(() => discover()).toThrow(/must match directory name/);
  });

  it('requires a client entry point', () => {
    writeGame('no-entry', validManifest('no-entry'), { entry: false });
    expect(() => discover()).toThrow(/missing client entry/);
  });

  it('requires the icon file to exist', () => {
    writeGame('no-icon', validManifest('no-icon'), { icon: false });
    expect(() => discover()).toThrow(/missing icon file/);
  });

  it('requires the fallback locale catalog', () => {
    writeGame('no-locales', validManifest('no-locales'), { locales: false });
    expect(() => discover()).toThrow(/missing fallback catalog/);
  });

  it('requires title and description keys to resolve in the catalog', () => {
    const dir = join(gamesDir, 'bad-keys');
    mkdirSync(join(dir, 'client'), { recursive: true });
    mkdirSync(join(dir, 'locales'), { recursive: true });
    writeFileSync(join(dir, 'game.json'), JSON.stringify(validManifest('bad-keys')));
    writeFileSync(join(dir, 'client', 'main.ts'), 'export {};\n');
    writeFileSync(join(dir, 'icon.svg'), SVG);
    writeFileSync(join(dir, 'locales', 'en.json'), JSON.stringify({ title: 'only title' }));
    expect(() => discover()).toThrow(/does not resolve/);
  });

  it('rejects icons that are not svg', () => {
    writeGame('bad-svg', validManifest('bad-svg'));
    writeFileSync(join(gamesDir, 'bad-svg', 'icon.svg'), 'not an svg at all');
    expect(() => discover()).toThrow(/must be an SVG/);
  });
});
