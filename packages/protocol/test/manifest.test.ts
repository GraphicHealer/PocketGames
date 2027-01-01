import { describe, expect, it } from 'vitest';
import { gameManifestSchema, gameRegistrySchema } from '../src/index.js';

const validManifest = {
  id: 'klondike',
  titleKey: 'games.klondike.title',
  path: '/games/klondike',
  players: { min: 1, max: 1 },
  offline: true,
  multiplayer: false,
  highScores: ['standard'],
  version: 1,
};

describe('gameManifestSchema', () => {
  it('accepts a valid manifest', () => {
    const parsed = gameManifestSchema.parse(validManifest);
    expect(parsed.id).toBe('klondike');
  });

  it('rejects invalid ids', () => {
    for (const id of ['Klondike', 'a', 'bad id', '-leading']) {
      const result = gameManifestSchema.safeParse({ ...validManifest, id });
      expect(result.success, `id ${id} should be rejected`).toBe(false);
    }
  });

  it('rejects paths outside /games/', () => {
    const result = gameManifestSchema.safeParse({ ...validManifest, path: '/admin' });
    expect(result.success).toBe(false);
  });

  it('rejects min players greater than max players', () => {
    const result = gameManifestSchema.safeParse({
      ...validManifest,
      players: { min: 3, max: 2 },
    });
    expect(result.success).toBe(false);
  });
});

describe('gameRegistrySchema', () => {
  it('accepts a generated registry', () => {
    const registry = {
      generatedAt: new Date().toISOString(),
      games: [{ ...validManifest, hasServerModule: false }],
    };
    expect(gameRegistrySchema.parse(registry).games).toHaveLength(1);
  });
});
