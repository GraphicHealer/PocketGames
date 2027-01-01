/**
 * Online mode: quick match, private rooms by typed code, reconnection and
 * resync. The server referee is authoritative — this client only renders
 * its broadcasts and sends intentions.
 */
import { GameSocket, type NetFailReason, type NetState } from '../../../client/src/net/game-socket.js';
import { getOrCreatePlayerToken, rememberSeat } from '../../../client/src/db/database.js';
import { serverOrigin } from '../../../client/src/server-origin.js';
import { t } from '../../../client/src/i18n.js';
import type { GameState } from '../shared/protocol.js';
import { createBoard } from './board.js';
import { pageShell } from './chrome.js';
import { createStatusPill, type GameScreen } from './local.js';
import { trackGameActivity } from '../../../client/src/game-activity.js';

const NS = 'games.tic-tac-toe';

export type OnlineIntent =
  | { mode: 'quickplay' }
  | { mode: 'create' }
  | { mode: 'join'; roomCode: string };

function wsUrl(): string | null {
  const origin = serverOrigin();
  if (!origin) return null;
  return `${origin.replace(/^http/, 'ws')}/ws`;
}

export function startOnlineGame(intent: OnlineIntent, onExit: () => void): GameScreen {
  const chrome = pageShell(t(`${NS}.modes.online`), () => {
    socket.leave();
    onExit();
  }, t(`${NS}.game.backToModes`));
  const shell = document.createElement('div');
  shell.className = 'ttt-shell';

  const pill = createStatusPill();

  const note = document.createElement('p');
  note.className = 'ttt-note';

  const share = document.createElement('div');
  share.className = 'ttt-share';
  share.hidden = true;

  const actions = document.createElement('div');
  actions.className = 'ttt-actions';
  const rematch = document.createElement('button');
  rematch.type = 'button';
  rematch.className = 'ttt-btn';
  rematch.dataset['primary'] = '';
  rematch.textContent = t(`${NS}.game.playAgain`);
  rematch.hidden = true;
  actions.append(rematch);

  let mySeat = -1;
  let xSeat: 0 | 1 = 0;
  let currentState: GameState | null = null;
  let destroyed = false;
  // Active play blocks automatic updates — queueing and finished games
  // do not, since reconnect tokens make even a mid-match reload resumable.
  const activity = trackGameActivity();

  const view = createBoard((cell) => {
    if (!currentState || currentState.status !== 'playing') return;
    if (!isMyTurn(currentState)) return;
    socket.sendGame({ kind: 'move', cell });
  });

  function isMyTurn(state: GameState): boolean {
    if (mySeat === -1) return false;
    const played = state.board.filter((c) => c !== null).length;
    const xToMove = played % 2 === 0;
    return xToMove ? mySeat === state.xSeat : mySeat !== state.xSeat;
  }

  function myMark(): 'X' | 'O' {
    return mySeat === xSeat ? 'X' : 'O';
  }

  function renderState(state: GameState): void {
    currentState = state;
    xSeat = state.xSeat;
    activity.set(state.status === 'playing');
    share.hidden = true;
    note.textContent = '';

    if (state.status === 'won') {
      pill.set(t(state.winner === mySeat ? `${NS}.game.youWon` : `${NS}.game.youLost`), state.winner === mySeat);
    } else if (state.status === 'draw') {
      pill.set(t(`${NS}.game.draw`), false);
    } else {
      const mine = isMyTurn(state);
      pill.set(t(mine ? `${NS}.game.yourTurn` : `${NS}.game.theirTurn`), mine);
    }
    note.textContent = t(`${NS}.game.youAre`, { mark: myMark() });
    view.render(state.board, {
      interactive: state.status === 'playing' && isMyTurn(state),
      line: state.line,
    });
    const gameOver = state.status !== 'playing';
    rematch.hidden = !gameOver;
    if (gameOver && !state.rematchVotes.includes(mySeat)) {
      rematch.textContent = t(`${NS}.game.playAgain`);
      armRematchVote();
    }
  }

  function renderNetState(state: NetState, reason?: NetFailReason): void {
    if (state === 'reconnecting') {
      note.textContent = t(`${NS}.game.disconnected`);
    } else if (state === 'failed') {
      if (reason === 'opened-elsewhere') note.textContent = t(`${NS}.game.openedElsewhere`);
      else if (reason === 'room-expired') note.textContent = t(`${NS}.game.roomGone`);
      else note.textContent = t(`${NS}.game.disconnected`);
      view.render(currentState?.board ?? new Array(9).fill(null), { interactive: false });
    }
  }

  const url = wsUrl();
  const socket = new GameSocket(url ?? '', {
    onState: renderNetState,
    onJoined(info) {
      mySeat = info.seat;
      // Persist credentials so a full page reload can still resume the seat.
      void getOrCreatePlayerToken().then((playerToken) =>
        rememberSeat({
          roomCode: info.roomCode,
          gameId: 'tic-tac-toe',
          playerToken,
          reconnectToken: info.reconnectToken,
          updatedAt: Date.now(),
        }),
      );
      if (intent.mode !== 'create') {
        note.textContent = t(`${NS}.online.waiting`);
      }
      if (intent.mode === 'create') {
        share.hidden = false;
        share.replaceChildren();
        const text = document.createElement('p');
        text.textContent = t(`${NS}.online.waiting`);
        const code = document.createElement('code');
        code.textContent = info.roomCode;
        const hint = document.createElement('p');
        hint.className = 'ttt-note';
        hint.textContent = t(`${NS}.online.shareHint`);
        share.append(text, code, hint);
        pill.set('', false);
        note.textContent = '';
      }
    },
    onGame(payload) {
      const data = payload as { kind?: string };
      if (data.kind === 'state') {
        renderState(payload as GameState);
      } else if (data.kind === 'opponent-left') {
        note.textContent = t(`${NS}.game.opponentLeft`);
        if (currentState) {
          view.render(currentState.board, { interactive: false });
        }
        pill.set('', false);
        rematch.hidden = false;
        rematch.textContent = t(`${NS}.game.backToModes`);
        rematch.onclick = () => {
          socket.leave();
          onExit();
        };
      }
    },
  });

  function armRematchVote(): void {
    rematch.onclick = () => {
      socket.sendGame({ kind: 'rematch' });
      rematch.textContent = '…';
    };
  }
  armRematchVote();
  void getOrCreatePlayerToken().then((playerToken) => {
    if (destroyed) return;
    if (!url) {
      note.textContent = t('scores.noServer');
      return;
    }
    if (intent.mode === 'quickplay') {
      socket.quickplay('tic-tac-toe', playerToken);
    } else if (intent.mode === 'create') {
      socket.createRoom('tic-tac-toe', playerToken);
    } else {
      socket.joinRoom({
        roomCode: intent.roomCode,
        playerToken,
        reconnectToken: '',
      });
    }
  });

  note.textContent = url ? t(`${NS}.online.connecting`) : t('scores.noServer');
  shell.append(pill.element, note, share, view.element, actions);
  chrome.body.appendChild(shell);
  view.render(new Array(9).fill(null), { interactive: false });
  return {
    element: chrome.page,
    destroy() {
      destroyed = true;
      activity.dispose();
      socket.close();
      chrome.page.remove();
    },
  };
}
