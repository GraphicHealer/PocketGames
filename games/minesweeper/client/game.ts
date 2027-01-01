/**
 * The minesweeper game screen: bar (counter, reset face, timer), the board
 * itself and the end-of-game banner. Input is classic — left/tap reveals,
 * right-click/long-press flags, clicking a satisfied number chords — with a
 * flag-mode toggle for touch players who prefer it over long-press.
 */
import { t } from '../../../client/src/i18n.js';
import { formatScore } from '@pocket-games/protocol';
import {
  autoFlag,
  chord,
  createGame,
  DIFFICULTIES,
  reveal,
  toggleFlag,
  visibleState,
  type EngineState,
  type VisibleState,
} from '../shared/engine.js';
import { recordGameCompleted } from '../../../client/src/stats-reporter.js';
import { recordScore } from '../../../client/src/score-recorder.js';
import { playerName, savePlayerName } from '../../../client/src/player-name.js';
import { assistEnabled } from './main.js';
import { trackGameActivity } from '../../../client/src/game-activity.js';

const NS = 'games.minesweeper';

const MINE_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"><line x1="32" y1="8" x2="32" y2="20"/><line x1="32" y1="44" x2="32" y2="56"/><line x1="8" y1="32" x2="20" y2="32"/><line x1="44" y1="32" x2="56" y2="32"/><line x1="15" y1="15" x2="23" y2="23"/><line x1="41" y1="41" x2="49" y2="49"/><line x1="15" y1="49" x2="23" y2="41"/><line x1="41" y1="23" x2="49" y2="15"/></g><circle cx="32" cy="32" r="15" fill="currentColor"/></svg>';
const FLAG_SVG = '<svg viewBox="0 0 64 64" aria-hidden="true"><line x1="20" y1="8" x2="20" y2="56" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M20 10 L48 20 L20 32 Z" fill="currentColor"/><line x1="12" y1="56" x2="28" y2="56" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>';

function face(state: 'ready' | 'won' | 'lost' | 'surprised'): string {
  if (state === 'won') return '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" stroke-width="4"/><rect x="14" y="24" width="36" height="10" rx="4" fill="currentColor"/><path d="M20 44 Q32 54 44 44" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
  if (state === 'lost') return '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" stroke-width="4"/><path d="M18 22 L28 30 M28 22 L18 30 M36 22 L46 30 M46 22 L36 30" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M20 48 Q32 40 44 48" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
  if (state === 'surprised') return '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="23" cy="26" r="3.5" fill="currentColor"/><circle cx="41" cy="26" r="3.5" fill="currentColor"/><circle cx="32" cy="43" r="6" fill="none" stroke="currentColor" stroke-width="4"/></svg>';
  return '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="23" cy="26" r="3.5" fill="currentColor"/><circle cx="41" cy="26" r="3.5" fill="currentColor"/><path d="M20 42 Q32 52 44 42" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
}

export function startGame(app: HTMLElement, difficulty: string, onExit: () => void): void {
  const config = DIFFICULTIES[difficulty]!;
  app.replaceChildren();

  // A round in progress blocks automatic updates; ending or leaving frees them.
  const activity = trackGameActivity();
  const teardown = new AbortController();
  const exit = (): void => {
    window.clearInterval(ticker);
    teardown.abort();
    activity.dispose();
    onExit();
  };

  const screen = document.createElement('div');
  screen.className = 'ms-screen ms-game-screen';

  // -- the bar: counter, face, timer --------------------------------------
  const bar = document.createElement('div');
  bar.className = 'ms-bar';
  const counter = document.createElement('span');
  counter.className = 'ms-readout';
  const faceButton = document.createElement('button');
  faceButton.type = 'button';
  faceButton.className = 'ms-face';
  faceButton.setAttribute('aria-label', t(`${NS}.game.restart`));
  const timer = document.createElement('span');
  timer.className = 'ms-readout';
  bar.append(counter, faceButton, timer);

  // -- the board -----------------------------------------------------------
  const boardWrap = document.createElement('div');
  boardWrap.className = 'ms-board-wrap';
  const board = document.createElement('div');
  board.className = 'ms-board';
  board.style.gridTemplateColumns = `repeat(${config.cols}, var(--ms-cell))`;
  board.setAttribute('role', 'grid');
  boardWrap.append(board);

  // -- controls row: difficulty switch + flag-mode toggle ------------------
  const controls = document.createElement('div');
  controls.className = 'ms-controls';
  const switchButton = document.createElement('button');
  switchButton.type = 'button';
  switchButton.className = 'ms-text-button';
  switchButton.textContent = t(`${NS}.game.changeDifficulty`);
  switchButton.addEventListener('click', exit);
  const flagToggle = document.createElement('button');
  flagToggle.type = 'button';
  flagToggle.className = 'ms-text-button ms-flag-toggle';
  flagToggle.setAttribute('aria-pressed', 'false');
  controls.append(switchButton, flagToggle);

  // -- end-of-game banner ---------------------------------------------------
  const banner = document.createElement('div');
  banner.className = 'ms-banner';
  banner.hidden = true;

  screen.append(bar, boardWrap, controls, banner);
  app.append(screen);

  let state: EngineState;
  let flagMode = false;
  let ticker = 0;
  let reported = false;
  let scoreSubmitted = false;

  function newGame(): void {
    state = createGame(config);
    activity.set(true);
    reported = false;
    scoreSubmitted = false;
    surprised = false;
    pressCells = [];
    banner.hidden = true;
    banner.replaceChildren();
    window.clearInterval(ticker);
    buildBoard();
    update();
  }

  const cells: HTMLButtonElement[] = [];

  function buildBoard(): void {
    board.replaceChildren();
    cells.length = 0;
    for (let i = 0; i < config.rows * config.cols; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'ms-cell';
      cell.dataset.index = String(i);
      cell.setAttribute('role', 'gridcell');
      wireCell(cell, i);
      cells.push(cell);
      board.append(cell);
    }
  }

  function rowCol(index: number): [number, number] {
    return [Math.floor(index / config.cols), index % config.cols];
  }

  // -- classic press feedback ----------------------------------------------
  // While a press is held on the live board the face turns worried and the
  // cells about to be affected depress — the pressed cell itself for a
  // reveal, the 3x3 covered neighborhood for a chord press. Both revert on
  // release, wherever the release happens.
  let surprised = false;
  let pressCells: number[] = [];

  function renderFace(): void {
    const phase = visibleState(state).phase;
    faceButton.innerHTML = face(
      phase === 'won' ? 'won' : phase === 'lost' ? 'lost' : surprised ? 'surprised' : 'ready',
    );
  }

  function neighborIndices(index: number): number[] {
    const [r, c] = rowCol(index);
    const out: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < config.rows && nc >= 0 && nc < config.cols) out.push(nr * config.cols + nc);
      }
    }
    return out;
  }

  function beginPress(indices: number[]): void {
    const vis = visibleState(state);
    if (vis.phase !== 'idle' && vis.phase !== 'playing') return;
    surprised = true;
    pressCells = indices.filter((i) => vis.cells[i]!.state === 'covered');
    for (const i of pressCells) cells[i]!.classList.add('pressing');
    renderFace();
  }

  function clearPress(): void {
    if (!surprised && pressCells.length === 0) return;
    surprised = false;
    for (const i of pressCells) cells[i]?.classList.remove('pressing');
    pressCells = [];
    renderFace();
  }

  window.addEventListener('pointerup', clearPress, { signal: teardown.signal });
  window.addEventListener('pointercancel', clearPress, { signal: teardown.signal });

  function actReveal(index: number): void {
    const vis = visibleState(state);
    const cell = vis.cells[index]!;
    // Flag mode redirects taps on covered cells only — revealed numbers
    // must stay chordable even with the toggle on.
    if (flagMode && cell.state !== 'revealed') return actFlag(index);
    const [r, c] = rowCol(index);
    if (cell.state === 'revealed' && !cell.mine && (cell.adjacent ?? 0) > 0) {
      // Tapping a number does whichever deduction applies: chord when the
      // flags satisfy it, auto-flag when the covered remainder must all be
      // mines. The two never apply at once. Both are assists the player
      // can disable in settings — dedicated inputs (middle-click, C key)
      // are deliberate actions and always work.
      if (assistEnabled('chordAssist')) chord(state, r, c);
      if (assistEnabled('autoFlagAssist')) autoFlag(state, r, c);
    } else {
      reveal(state, r, c);
    }
    update();
  }

  function actFlag(index: number): void {
    const [r, c] = rowCol(index);
    toggleFlag(state, r, c);
    update();
  }

  function wireCell(cell: HTMLButtonElement, index: number): void {
    // Long-press flagging for touch; the press timer decides whether the
    // upcoming click is a reveal at all.
    let pressTimer = 0;
    let longPressed = false;
    cell.addEventListener('pointerdown', (event) => {
      // Classic press feedback: primary presses worry the face and depress
      // the cell itself; a middle-button press on a number previews the
      // whole covered neighborhood it would chord open.
      if (event.button === 1) {
        if (visibleState(state).cells[index]!.state === 'revealed') beginPress(neighborIndices(index));
        return;
      }
      if (event.button === 0) beginPress([index]);
      if (event.pointerType === 'mouse') return;
      longPressed = false;
      pressTimer = window.setTimeout(() => {
        longPressed = true;
        actFlag(index);
      }, 450);
    });
    for (const end of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
      cell.addEventListener(end, () => window.clearTimeout(pressTimer));
    }
    cell.addEventListener('click', () => {
      if (longPressed) return;
      actReveal(index);
    });
    cell.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      actFlag(index);
    });
    cell.addEventListener('auxclick', (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      const vis = visibleState(state);
      if (vis.cells[index]!.state === 'revealed') {
        const [r, c] = rowCol(index);
        chord(state, r, c);
        update();
      }
    });
    cell.addEventListener('keydown', (event) => {
      if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        actFlag(index);
      } else if (event.key === 'c' || event.key === 'C') {
        event.preventDefault();
        const [r, c] = rowCol(index);
        chord(state, r, c);
        update();
      }
    });
  }

  function fmtCounter(n: number): string {
    const sign = n < 0 ? '-' : '';
    return sign + String(Math.abs(n)).padStart(3, '0').slice(-3);
  }

  function update(): void {
    const vis = visibleState(state);
    counter.textContent = fmtCounter(vis.counter);
    renderFace();

    window.clearInterval(ticker);
    const paintTime = () => {
      timer.textContent = fmtCounter(Math.min(999, Math.floor((visibleState(state).elapsedMs ?? 0) / 1000)));
    };
    paintTime();
    if (vis.phase === 'playing') ticker = window.setInterval(paintTime, 250);

    renderCells(vis);

    if ((vis.phase === 'won' || vis.phase === 'lost') && !reported) {
      reported = true;
      activity.set(false);
      void recordGameCompleted('minesweeper');
      showEndBanner(vis);
    }
  }

  function renderCells(vis: VisibleState): void {
    const interactive = vis.phase === 'idle' || vis.phase === 'playing';
    for (let i = 0; i < vis.cells.length; i++) {
      const view = vis.cells[i]!;
      const el = cells[i]!;
      el.className = 'ms-cell';
      el.innerHTML = '';
      el.disabled = false;
      el.removeAttribute('data-adjacent');
      if (view.state === 'revealed') {
        el.classList.add('open');
        el.disabled = !interactive; // revealed numbers stay clickable for chording mid-game
        if (view.mine) {
          el.classList.add('mine');
          if (view.detonated) el.classList.add('detonated');
          el.innerHTML = MINE_SVG;
          el.disabled = true;
        } else if ((view.adjacent ?? 0) > 0) {
          el.textContent = String(view.adjacent);
          el.dataset.adjacent = String(view.adjacent);
          if (!interactive) el.disabled = true;
        } else {
          el.disabled = true;
        }
      } else {
        el.disabled = !interactive;
        if (view.state === 'flagged') {
          el.classList.add('flagged');
          el.innerHTML = FLAG_SVG;
          if (view.wrongFlag) el.classList.add('wrong');
        }
      }
    }
  }

  function showEndBanner(vis: VisibleState): void {
    banner.replaceChildren();
    banner.hidden = false;

    const heading = document.createElement('strong');
    heading.className = 'ms-banner-heading';
    heading.textContent = t(vis.phase === 'won' ? `${NS}.game.youWon` : `${NS}.game.youLost`);
    banner.append(heading);

    const timeText = formatScore(vis.elapsedMs ?? 0, 'time');
    const timeLine = document.createElement('span');
    timeLine.textContent = t(`${NS}.game.yourTime`, { time: timeText });
    banner.append(timeLine);

    if (vis.phase === 'won' && !scoreSubmitted) {
      const existing = playerName();
      if (existing) {
        scoreSubmitted = true;
        void recordScore('minesweeper', difficulty, vis.elapsedMs ?? 0, existing);
        const saved = document.createElement('span');
        saved.className = 'ms-score-note';
        saved.textContent = t(`${NS}.game.scoreSaved`);
        banner.append(saved);
      } else {
        const form = document.createElement('form');
        form.className = 'ms-name-form';
        const input = document.createElement('input');
        input.maxLength = 32;
        input.required = true;
        input.placeholder = t(`${NS}.game.namePrompt`);
        input.setAttribute('aria-label', t(`${NS}.game.namePrompt`));
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'ms-text-button';
        submit.textContent = t(`${NS}.game.saveScore`);
        form.append(input, submit);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          if (!input.value.trim() || scoreSubmitted) return;
          scoreSubmitted = true;
          savePlayerName(input.value);
          void recordScore('minesweeper', difficulty, vis.elapsedMs ?? 0, input.value.trim());
          form.replaceWith(Object.assign(document.createElement('span'), {
            className: 'ms-score-note',
            textContent: t(`${NS}.game.scoreSaved`),
          }));
        });
        banner.append(form);
      }
    }

    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'ms-text-button';
    again.textContent = t(`${NS}.game.playAgain`);
    again.addEventListener('click', newGame);
    banner.append(again);
  }

  faceButton.addEventListener('click', newGame);
  flagToggle.addEventListener('click', () => {
    flagMode = !flagMode;
    flagToggle.setAttribute('aria-pressed', String(flagMode));
    flagToggle.classList.toggle('active', flagMode);
  });
  flagToggle.innerHTML = FLAG_SVG;

  newGame();
}
