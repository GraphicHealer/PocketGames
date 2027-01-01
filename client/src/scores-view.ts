import { formatScore, scoreBoardResponseSchema, type ScoreBoardResponse } from '@pocket-games/protocol';
import { t } from './i18n.js';
import { localTopScores } from './db/database.js';
import { serverOrigin } from './server-origin.js';
import { boardDef } from './registry.js';
import type { MenuGameEntry } from './menu.js';

export type BoardState =
  | { status: 'loading' }
  | { status: 'error'; kind: 'unavailable' | 'no-server' }
  // local: entries come from the offline top-10, not the server.
  | { status: 'ready'; response: ScoreBoardResponse; local?: boolean };

/** Fetch one board, validating the wire shape before trusting it. */
export async function fetchBoard(gameId: string, board: string): Promise<ScoreBoardResponse> {
  const origin = serverOrigin();
  if (!origin) throw new Error('no-server');
  const response = await fetch(
    `${origin}/api/scores/${encodeURIComponent(gameId)}?board=${encodeURIComponent(board)}`,
  );
  if (!response.ok) throw new Error(`unavailable:${response.status}`);
  return scoreBoardResponseSchema.parse(await response.json());
}

function boardLabel(game: MenuGameEntry, board: string): string {
  // Games may localize board names under games.<id>.boards.<board>; the raw
  // board id is the explicit fallback, never a missing-key string.
  return t(`games.${game.id}.boards.${board}`, { defaultValue: board });
}

/**
 * Render the dialog body for one state. Pure and testable; display names
 * come from the network and render as text, never HTML.
 */
export function renderScoresContent(
  body: HTMLElement,
  game: MenuGameEntry,
  boards: { id: string }[],
  activeBoard: string,
  state: BoardState,
  onSelectBoard: (board: string) => void,
): void {
  body.replaceChildren();

  if (boards.length > 1) {
    const tabs = document.createElement('div');
    tabs.className = 'board-tabs';
    for (const board of boards) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = board.id === activeBoard ? 'board-tab active' : 'board-tab';
      tab.textContent = boardLabel(game, board.id);
      tab.addEventListener('click', () => onSelectBoard(board.id));
      tabs.append(tab);
    }
    body.append(tabs);
  }

  if (state.status === 'loading') {
    const note = document.createElement('p');
    note.className = 'empty';
    note.textContent = '…';
    body.append(note);
  } else if (state.status === 'error') {
    const note = document.createElement('p');
    note.className = 'empty';
    note.textContent = t(state.kind === 'no-server' ? 'scores.noServer' : 'scores.unavailable');
    body.append(note);
  } else if (state.response.entries.length === 0) {
    const note = document.createElement('p');
    note.className = 'empty';
    note.textContent = t('scores.empty');
    body.append(note);
  } else {
    if (state.status === 'ready' && state.local) {
      // Honest labeling: these are this device's records, not the board.
      const note = document.createElement('p');
      note.className = 'empty';
      note.textContent = t('scores.localNote');
      body.append(note);
    }
    body.append(renderTable(state.response, boardDef(game.id, activeBoard).format));
  }
}

function renderTable(response: ScoreBoardResponse, format: 'integer' | 'time' = 'integer'): HTMLTableElement {
  const table = document.createElement('table');
  table.className = 'scores-table';

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const key of ['scores.rank', 'scores.name', 'scores.score', 'scores.date']) {
    const th = document.createElement('th');
    th.textContent = t(key);
    headRow.append(th);
  }
  head.append(headRow);

  const body = document.createElement('tbody');
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'short' });
  for (const entry of response.entries) {
    const row = document.createElement('tr');
    const rank = document.createElement('td');
    rank.textContent = String(entry.rank);
    const name = document.createElement('td');
    name.textContent = entry.displayName;
    const score = document.createElement('td');
    score.textContent = formatScore(entry.score, format);
    const date = document.createElement('td');
    const parsed = new Date(entry.createdAt);
    date.textContent = Number.isNaN(parsed.getTime()) ? '' : dateFormat.format(parsed);
    row.append(rank, name, score, date);
    body.append(row);
  }

  table.append(head, body);
  return table;
}

/**
 * Open the high-scores dialog for a game. Uses the native dialog element:
 * modal focus behavior, Escape to close and backdrop come from the platform.
 */
export function openScoresDialog(game: MenuGameEntry): void {
  const dialog = document.createElement('dialog');
  dialog.className = 'scores-dialog';

  const header = document.createElement('div');
  header.className = 'scores-dialog-header';
  const title = document.createElement('h2');
  title.textContent = t('scores.titleFor', { game: t(game.titleKey) });
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'scores-close';
  close.setAttribute('aria-label', t('scores.close'));
  close.textContent = '×';
  close.addEventListener('click', () => dialog.close());
  header.append(title, close);

  const body = document.createElement('div');
  body.className = 'scores-dialog-body';

  dialog.append(header, body);

  // Backdrop click closes; clicks inside the panel do not.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);

  let activeBoard = game.highScores[0]?.id ?? 'standard';
  let open = true;
  dialog.addEventListener('close', () => {
    open = false;
  });

  async function showBoard(board: string): Promise<void> {
    activeBoard = board;
    renderScoresContent(body, game, game.highScores, activeBoard, { status: 'loading' }, (b) => {
      void showBoard(b);
    });
    try {
      const response = await fetchBoard(game.id, board);
      if (!open || activeBoard !== board) return;
      renderScoresContent(body, game, game.highScores, activeBoard, { status: 'ready', response }, (b) => {
        void showBoard(b);
      });
    } catch (err) {
      if (!open || activeBoard !== board) return;
      // Server unreachable: show the offline-visible local top-10 instead
      // of a bare error. Offline play keeps its own leaderboard, and this
      // is where the player actually sees it.
      const local = await localTopScores(game.id, board, boardDef(game.id, board).direction).catch(() => []);
      if (!open || activeBoard !== board) return;
      if (local.length > 0) {
        const response: ScoreBoardResponse = {
          gameId: game.id,
          board,
          entries: local.map((entry, index) => ({
            rank: index + 1,
            displayName: entry.displayName,
            score: entry.score,
            createdAt: new Date(entry.createdAt).toISOString(),
          })),
        };
        renderScoresContent(body, game, game.highScores, activeBoard, { status: 'ready', response, local: true }, (b) => {
          void showBoard(b);
        });
        return;
      }
      const kind = err instanceof Error && err.message === 'no-server' ? 'no-server' : 'unavailable';
      renderScoresContent(body, game, game.highScores, activeBoard, { status: 'error', kind }, (b) => {
        void showBoard(b);
      });
    }
  }

  dialog.showModal();
  void showBoard(activeBoard);
}
