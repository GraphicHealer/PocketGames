// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { initI18n } from '../src/i18n.js';
import type { MenuGameEntry } from '../src/menu.js';
import { renderScoresContent } from '../src/scores-view.js';
import type { ScoreBoardResponse } from '@pocket-games/protocol';

const game: MenuGameEntry = {
  id: 'test-game',
  titleKey: 'games.test-game.title',
  descriptionKey: 'games.test-game.description',
  icon: 'icon.svg',
  iconDataUri: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  path: '/games/test-game',
  players: { min: 1, max: 1 },
  offline: true,
  multiplayer: false,
  highScores: [
    { id: 'standard', direction: 'desc' as const, format: 'integer' as const },
    { id: 'hard', direction: 'desc' as const, format: 'integer' as const },
  ],
  hasServerModule: false,
  version: 1,
};

function fixtureBoard(entries: ScoreBoardResponse['entries']): ScoreBoardResponse {
  return { gameId: 'test-game', board: 'standard', entries };
}

function render(state: Parameters<typeof renderScoresContent>[3], onSelectBoard = () => {}): HTMLElement {
  const body = document.createElement('div');
  renderScoresContent(body, game, game.highScores, 'standard', state, onSelectBoard);
  return body;
}

beforeAll(async () => {
  await initI18n();
  i18next.addResourceBundle('en', 'translation', {
    games: { 'test-game': { title: 'Test Game', description: 'desc', boards: { hard: 'Hard mode' } } },
  }, true, true);
});

describe('renderScoresContent', () => {
  it('renders entries with rank, name, score and date', () => {
    const board = fixtureBoard([
      { rank: 1, displayName: 'Ace', score: 1200, createdAt: '2026-01-01T00:00:00Z' },
      { rank: 2, displayName: 'Bea', score: 900, createdAt: '2026-01-02T00:00:00Z' },
    ]);
    const body = render({ status: 'ready', response: board });
    const rows = body.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Ace');
    expect(rows[0]?.textContent).toContain('1,200');
  });

  it('renders display names as text, never HTML', () => {
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const board = fixtureBoard([{ rank: 1, displayName: evil, score: 1, createdAt: '2026-01-01T00:00:00Z' }]);
    const body = render({ status: 'ready', response: board });
    expect(body.querySelector('script')).toBeNull();
    expect(body.querySelector('img')).toBeNull();
    expect(body.querySelector('tbody tr')?.textContent).toContain(evil);
  });

  it('renders board tabs as buttons that report selection', () => {
    const selections: string[] = [];
    const body = render({ status: 'ready', response: fixtureBoard([]) }, (b) => selections.push(b));
    const tabs = body.querySelectorAll<HTMLButtonElement>('.board-tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[1]?.textContent).toBe('Hard mode');
    tabs[1]?.click();
    expect(selections).toEqual(['hard']);
    expect(body.textContent).toContain('No scores on this board yet');
  });

  it('marks the active board tab', () => {
    const body = render({ status: 'ready', response: fixtureBoard([]) });
    expect(body.querySelector('.board-tab.active')?.textContent).toBe('standard');
  });

  it('renders error states distinctly', () => {
    const noServer = render({ status: 'error', kind: 'no-server' });
    expect(noServer.textContent).toContain('need a connection');

    const unavailable = render({ status: 'error', kind: 'unavailable' });
    expect(unavailable.textContent).toContain('unavailable right now');
  });

  it('renders a loading state', () => {
    const body = render({ status: 'loading' });
    expect(body.querySelector('.empty')).not.toBeNull();
  });
});
