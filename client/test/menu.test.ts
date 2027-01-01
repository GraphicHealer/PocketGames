// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { initI18n } from '../src/i18n.js';
import { renderMenu, type MenuGameEntry } from '../src/menu.js';

function fixtureGame(overrides: Partial<MenuGameEntry> = {}): MenuGameEntry {
  return {
    id: 'test-game',
    titleKey: 'games.test-game.title',
    descriptionKey: 'games.test-game.description',
    icon: 'icon.svg',
    iconDataUri: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    path: '/games/test-game',
    players: { min: 1, max: 2 },
    offline: true,
    multiplayer: true,
    highScores: [{ id: 'standard', direction: 'desc' as const, format: 'integer' as const }],
    hasServerModule: false,
    version: 1,
    ...overrides,
  };
}

beforeAll(async () => {
  await initI18n();
  i18next.addResourceBundle('en', 'translation', {
    games: { 'test-game': { title: 'Test Game', description: 'A short test description.' } },
  }, true, true);
});

function renderInto(games: MenuGameEntry[]): HTMLElement {
  const container = document.createElement('div');
  renderMenu(container, games, '/base/');
  return container;
}

describe('renderMenu', () => {
  it('shows the empty state when no games exist', () => {
    const container = renderInto([]);
    expect(container.textContent).toContain('No games yet');
  });

  it('renders cards with icon, title and description from the catalog', () => {
    const container = renderInto([fixtureGame()]);
    const icon = container.querySelector<HTMLImageElement>('.game-card-icon');
    expect(icon?.src).toContain('data:image/svg+xml;base64,');
    expect(container.querySelector('.game-card-title')?.textContent).toBe('Test Game');
    expect(container.querySelector('.game-card-description')?.textContent).toBe(
      'A short test description.',
    );
  });

  it('links the card to the game route under the base path', () => {
    const container = renderInto([fixtureGame()]);
    const link = container.querySelector<HTMLAnchorElement>('.game-card-main');
    expect(link?.getAttribute('href')).toBe('/base/games/test-game/');
  });

  it('shows a high-scores button only when the game has boards', () => {
    const withScores = renderInto([fixtureGame()]);
    const scoresButton = withScores.querySelector<HTMLButtonElement>('.game-card-scores');
    expect(scoresButton).not.toBeNull();
    expect(scoresButton?.tagName).toBe('BUTTON');

    const without = renderInto([fixtureGame({ highScores: [] })]);
    expect(without.querySelector('.game-card-scores')).toBeNull();
  });

  it('does not nest interactive elements', () => {
    const container = renderInto([fixtureGame()]);
    // The scores anchor must not sit inside the main card anchor.
    expect(container.querySelector('.game-card-main .game-card-scores')).toBeNull();
  });

  it('renders a grid list of multiple games', () => {
    const container = renderInto([
      fixtureGame(),
      fixtureGame({ id: 'other', path: '/games/other' }),
    ]);
    expect(container.querySelectorAll('.game-card')).toHaveLength(2);
  });
});
