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
  // Real emoji — the classic faces map exactly, down to the X-eyes.
  if (state === 'won') return '😎';
  if (state === 'lost') return '😵';
  if (state === 'surprised') return '😮';
  return '🙂';
}

export function startGame(app: HTMLElement, difficulty: string, onExit: () => void): void {
  const config = DIFFICULTIES[difficulty]!;
  app.replaceChildren();

  // A round in progress blocks automatic updates; ending or leaving frees them.
  const activity = trackGameActivity();
  const teardown = new AbortController();
  const exit = (): void => {
    window.clearInterval(ticker);
    window.clearTimeout(faceHoldTimer);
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
  const zoomLayer = document.createElement('div');
  zoomLayer.className = 'ms-board-zoom';
  const board = document.createElement('div');
  board.className = 'ms-board';
  board.style.gridTemplateColumns = `repeat(${config.cols}, var(--ms-cell))`;
  board.setAttribute('role', 'grid');
  zoomLayer.append(board);
  boardWrap.append(zoomLayer);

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
  let faceHoldTimer = 0;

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

  function endSurprise(delay: number): void {
    window.clearTimeout(faceHoldTimer);
    faceHoldTimer = window.setTimeout(() => {
      surprised = false;
      renderFace();
    }, delay);
  }

  function clearPress(): void {
    if (!surprised && pressCells.length === 0) return;
    for (const i of pressCells) cells[i]?.classList.remove('pressing');
    pressCells = [];
    // What the face does after release depends on what the click does: a
    // reveal holds the worry a beat (it reads as reacting to whatever was
    // uncovered), a flag or a no-op ends it at once. The click fires right
    // after pointerup, so this grace window is only the fallback for
    // releases where no click comes at all — dragging off the board.
    endSurprise(80);
  }

  window.addEventListener('pointerup', clearPress, { signal: teardown.signal });
  window.addEventListener('pointercancel', clearPress, { signal: teardown.signal });

  // -- zoom & pan ------------------------------------------------------------
  // The board always renders at its natural cell size inside a transformed
  // layer: the fit scale shrinks large boards whole into the viewport (no
  // sideways scrolling), pinch zooms in for precision, and a zoomed board
  // pans by dragging. Gestures and cell presses share the board surface, so
  // an `interrupted` flag arbitrates: the moment a drag or pinch starts,
  // press feedback cancels and the release's click is ignored. The flag
  // resets only on the next gesture's first pointerdown — never on
  // pointerup, because the click it must suppress fires right after it.
  let scale = 1;
  let fitScale = 1;
  let naturalW = 1;
  let naturalH = 1;
  let tx = 0;
  let ty = 0;
  function viewBox(): { w: number; h: number; padX: number; padY: number } {
    const cs = getComputedStyle(boardWrap);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    return { w: boardWrap.clientWidth - padX, h: boardWrap.clientHeight - padY, padX, padY };
  }

  function applyZoom(): void {
    zoomLayer.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    // Vertical page scrolling stays available until zooming actually helps;
    // a zoomed board claims every gesture for panning instead.
    boardWrap.style.touchAction = scale > fitScale + 0.01 ? 'none' : 'pan-y';
  }

  function clampPan(): void {
    const view = viewBox();
    const scaledW = naturalW * scale;
    const scaledH = naturalH * scale;
    tx = scaledW <= view.w ? (view.w - scaledW) / 2 : Math.min(0, Math.max(view.w - scaledW, tx));
    ty = scaledH <= view.h ? (view.h - scaledH) / 2 : Math.min(0, Math.max(view.h - scaledH, ty));
  }

  function zoomAt(px: number, py: number, next: number): void {
    const ratio = next / scale;
    tx = px - (px - tx) * ratio;
    ty = py - (py - ty) * ratio;
    scale = next;
    clampPan();
    applyZoom();
  }

  function fitBoard(): void {
    const previousFit = fitScale;
    naturalW = board.offsetWidth || 1;
    naturalH = board.offsetHeight || 1;
    const avail = boardWrap.clientWidth
      - parseFloat(getComputedStyle(boardWrap).paddingLeft)
      - parseFloat(getComputedStyle(boardWrap).paddingRight);
    fitScale = Math.min(1, avail / naturalW);
    // The wrap is a fixed viewport sized to the fitted board — transforms
    // don't affect layout, so without this it would keep the natural height.
    boardWrap.style.height = `${naturalH * fitScale}px`;
    if (Math.abs(scale - previousFit) < 0.01 || scale < fitScale) {
      scale = fitScale;
      tx = 0;
      ty = 0;
    }
    clampPan();
    applyZoom();
  }

  window.addEventListener('resize', fitBoard, { signal: teardown.signal });

  function zoomedIn(): boolean {
    return scale > fitScale + 0.01;
  }

  // -- gesture tracking on the board surface --------------------------------
  // One finger is gameplay (tap/long-press) until it visibly drags on a
  // zoomed board; two fingers is always pinch. `interrupted` latches the
  // moment a gesture stops being a press: press feedback cancels at once,
  // and the click that fires after release is ignored. It resets only on
  // the next gesture's first pointerdown — never on pointerup, because the
  // click it must suppress fires right after pointerup. Keyboard clicks
  // (detail === 0) bypass it since they share no pointer at all.
  const pointers = new Map<number, { x: number; y: number; startX: number; startY: number }>();
  let interrupted = false;
  let panning = false;
  let pinch: { dist: number; midX: number; midY: number } | null = null;

  function localPoint(event: { clientX: number; clientY: number }): { x: number; y: number } {
    const rect = boardWrap.getBoundingClientRect();
    const cs = getComputedStyle(boardWrap);
    return {
      x: event.clientX - rect.left - boardWrap.clientLeft - parseFloat(cs.paddingLeft),
      y: event.clientY - rect.top - boardWrap.clientTop - parseFloat(cs.paddingTop),
    };
  }

  function interruptGesture(): void {
    if (interrupted) return;
    interrupted = true;
    window.clearTimeout(faceHoldTimer);
    surprised = false;
    for (const i of pressCells) cells[i]?.classList.remove('pressing');
    pressCells = [];
    renderFace();
  }

  function pinchGeometry(): { dist: number; midX: number; midY: number } {
    // Only called with exactly two pointers tracked.
    const a = [...pointers.values()][0]!;
    const b = [...pointers.values()][1]!;
    return {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  function clampScale(next: number): number {
    // fit is the floor (the whole board never gets smaller than the view)
    // and a bit past natural size is the ceiling.
    return Math.max(fitScale, Math.min(Math.max(1.25, fitScale), next));
  }

  boardWrap.addEventListener('pointerdown', (event) => {
    if (pointers.size === 0) {
      interrupted = false;
      panning = false;
    }
    const pt = localPoint(event);
    pointers.set(event.pointerId, { x: pt.x, y: pt.y, startX: pt.x, startY: pt.y });
    if (pointers.size === 2) {
      interruptGesture();
      pinch = pinchGeometry();
    }
  }, { signal: teardown.signal });

  window.addEventListener('pointermove', (event) => {
    const entry = pointers.get(event.pointerId);
    if (!entry) return;
    const pt = localPoint(event);
    const dx = pt.x - entry.x;
    const dy = pt.y - entry.y;
    entry.x = pt.x;
    entry.y = pt.y;

    if (pointers.size === 2 && pinch) {
      // Incremental pinch: spread change zooms around the moving midpoint,
      // midpoint drift pans for free.
      const now = pinchGeometry();
      tx += now.midX - pinch.midX;
      ty += now.midY - pinch.midY;
      zoomAt(now.midX, now.midY, clampScale(scale * (now.dist / pinch.dist)));
      pinch = now;
      return;
    }
    if (pointers.size === 1 && zoomedIn()) {
      if (!panning && Math.hypot(pt.x - entry.startX, pt.y - entry.startY) > 8) {
        panning = true;
        interruptGesture();
      }
      if (panning) {
        tx += dx;
        ty += dy;
        clampPan();
        applyZoom();
      }
    }
  }, { signal: teardown.signal });

  function endPointer(event: PointerEvent): void {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 1) {
      // The finger remaining after a pinch re-anchors so the board doesn't
      // jump, and the gesture stays a pan — never a click.
      const rest = [...pointers.values()][0]!;
      rest.startX = rest.x;
      rest.startY = rest.y;
      panning = zoomedIn();
    }
    if (pointers.size === 0) panning = false;
  }
  window.addEventListener('pointerup', endPointer, { signal: teardown.signal });
  window.addEventListener('pointercancel', endPointer, { signal: teardown.signal });

  boardWrap.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const pt = localPoint(event);
    zoomAt(pt.x, pt.y, clampScale(scale * (event.deltaY < 0 ? 1.12 : 0.89)));
  }, { passive: false, signal: teardown.signal });

  function revealedCount(): number {
    return visibleState(state).cells.reduce((n, c) => n + (c.state === 'revealed' ? 1 : 0), 0);
  }

  // The reveal family: covered cells open, revealed numbers chord or
  // auto-flag (the assists are mutually exclusive and each can be disabled
  // in settings — dedicated inputs like middle-click and C are deliberate
  // actions and always work). The worried face only lingers when something
  // actually opened: flagging or tapping inert cells is not suspense, and
  // auto-flag alone doesn't count since nothing was uncovered.
  function actSmartReveal(index: number): void {
    const cell = visibleState(state).cells[index]!;
    const before = revealedCount();
    const [r, c] = rowCol(index);
    if (cell.state === 'revealed' && !cell.mine && (cell.adjacent ?? 0) > 0) {
      if (assistEnabled('chordAssist')) chord(state, r, c);
      if (assistEnabled('autoFlagAssist')) autoFlag(state, r, c);
    } else {
      reveal(state, r, c);
    }
    update();
    endSurprise(revealedCount() > before ? 300 : 0);
  }

  // Primary and secondary input are mirror images around the flag-mode
  // toggle: whichever family the tap does, right-click/long-press does the
  // opposite. Revealed numbers never flag — they stay in the reveal family
  // either way, so chords don't become unreachable in flag mode.
  function actPrimary(index: number): void {
    const covered = visibleState(state).cells[index]!.state !== 'revealed';
    if (flagMode && covered) return actFlag(index);
    actSmartReveal(index);
  }

  function actSecondary(index: number): void {
    const covered = visibleState(state).cells[index]!.state !== 'revealed';
    if (!flagMode && covered) return actFlag(index);
    actSmartReveal(index);
  }

  function actFlag(index: number): void {
    const [r, c] = rowCol(index);
    toggleFlag(state, r, c);
    update();
    endSurprise(0);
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
        actSecondary(index);
      }, 450);
    });
    for (const end of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
      cell.addEventListener(end, () => window.clearTimeout(pressTimer));
    }
    cell.addEventListener('click', () => {
      if (longPressed) return;
      actPrimary(index);
    });
    cell.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      actSecondary(index);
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
