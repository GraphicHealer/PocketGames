import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverGames } from '../scripts/discover-games.mjs';

let work: string;
let gamesDir: string;
let outDir: string;

function writeGame(id: string, manifest: Record<string, unknown>, withEntry = true): void {
  const dir = join(gamesDir, id);
  mkdirSync(join(dir, 'client'), { recursive: true });
  writeFileSync(join(dir, 'game.json'), JSON.stringify(manifest));
  if (withEntry) writeFileSync(join(dir, 'client', 'main.ts'), 'export {};\n');
}

const validManifest = (id: string) => ({
  id,
  titleKey: `games.${id}.title`,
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
  mkdirSync(gamesDir, { recursive: true });
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('discoverGames', () => {
  it('produces an empty registry when no games exist', () => {
    const { registry, htmlFiles } = discoverGames({ gamesDir, outDir });
    expect(registry.games).toHaveLength(0);
    expect(htmlFiles).toHaveLength(0);
    expect(existsSync(join(outDir, 'games.json'))).toBe(true);
  });

  it('registers a valid game and emits its route page', () => {
    writeGame('tic-tac-toe', validManifest('tic-tac-toe'));
    const { registry, htmlFiles } = discoverGames({ gamesDir, outDir });
    expect(registry.games).toHaveLength(1);
    expect(registry.games[0]?.id).toBe('tic-tac-toe');
    expect(registry.games[0]?.hasServerModule).toBe(false);
    expect(htmlFiles).toHaveLength(1);

    const html = readFileSync(join(outDir, 'games', 'tic-tac-toe', 'index.html'), 'utf8');
    expect(html).toContain('games/tic-tac-toe/client/main.ts');
  });

  it('marks games that ship a server module', () => {
    writeGame('tic-tac-toe', validManifest('tic-tac-toe'));
    mkdirSync(join(gamesDir, 'tic-tac-toe', 'server'), { recursive: true });
    writeFileSync(join(gamesDir, 'tic-tac-toe', 'server', 'module.ts'), 'export {};\n');
    const { registry } = discoverGames({ gamesDir, outDir });
    expect(registry.games[0]?.hasServerModule).toBe(true);
  });

  it('fails loudly on invalid manifests', () => {
    writeGame('bad', { id: 'bad' });
    expect(() => discoverGames({ gamesDir, outDir })).toThrow(/Game discovery failed/);
  });

  it('requires manifest id to match the directory name', () => {
    writeGame('dir-name', validManifest('different-name'));
    expect(() => discoverGames({ gamesDir, outDir })).toThrow(/must match directory name/);
  });

  it('requires a client entry point', () => {
    writeGame('no-entry', validManifest('no-entry'), false);
    expect(() => discoverGames({ gamesDir, outDir })).toThrow(/missing client entry/);
  });
});
