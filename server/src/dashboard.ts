/**
 * The server's public face: a self-contained stats dashboard at /, styled
 * in the same design language as the game client (same tokens, cards,
 * pills). Zero dependencies — one HTML string with inline CSS/JS that
 * polls /api/stats. Everything user-facing comes from the JSON endpoint,
 * so the page and the API never drift apart.
 */

export function dashboardHtml(): string {
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pocket Games — Server</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #171c26;
    --surface: #232b3a;
    --surface-raised: #2c3648;
    --text: #e8ecf2;
    --text-muted: #9aa6b6;
    --accent: #6ea1f0;
    --accent-contrast: #10141b;
    --border: #3d475a;
    --good: #52c48b;
    --gold: #e8b830;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    min-height: 100vh;
  }
  .shell { max-width: 52rem; margin-inline: auto; padding: 2rem 1rem 3rem; }

  header.hero { text-align: center; margin-block-end: 1.75rem; }
  .hero h1 { font-size: 1.9rem; margin: 0 0 0.3rem; letter-spacing: -0.01em; }
  .hero .sub { color: var(--text-muted); margin: 0 0 1rem; font-size: 0.95rem; }
  .status-row {
    display: flex; justify-content: center; gap: 0.5rem; flex-wrap: wrap;
  }
  .pill {
    display: inline-flex; align-items: center; gap: 0.4rem;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0.28rem 0.85rem;
    font-size: 0.82rem; font-weight: 600;
    color: var(--text-muted);
  }
  .pill .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--good); }
  .pill.live { color: var(--good); border-color: color-mix(in srgb, var(--good) 40%, transparent); }

  .stat-strip {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: 0.75rem;
    margin-block-end: 2rem;
  }
  .stat-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.9rem;
    padding: 0.9rem 1rem;
    text-align: center;
  }
  .stat-card .num { font-size: 1.7rem; font-weight: 700; letter-spacing: -0.02em; }
  .stat-card .lbl { color: var(--text-muted); font-size: 0.78rem; margin-block-start: 0.15rem; text-transform: uppercase; letter-spacing: 0.06em; }
  .stat-card .detail { color: var(--text-muted); font-size: 0.78rem; margin-block-start: 0.35rem; }
  .stat-card .detail b { color: var(--text); font-weight: 600; }

  h2.section {
    font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--text-muted); margin: 2rem 0 0.75rem;
  }

  .games { display: grid; gap: 0.9rem; }
  .game-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.9rem;
    overflow: hidden;
  }
  .game-head {
    display: flex; align-items: baseline; justify-content: space-between;
    gap: 0.75rem; flex-wrap: wrap;
    padding: 1rem 1.1rem 0.7rem;
  }
  .game-title { font-weight: 700; font-size: 1.1rem; }
  .game-nums { display: flex; gap: 1.1rem; flex-wrap: wrap; }
  .game-num { text-align: right; }
  .game-num .n { font-weight: 700; font-size: 1.05rem; }
  .game-num .l { color: var(--text-muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; }
  .game-num .n.hot { color: var(--accent); }

  table.scores { width: 100%; border-collapse: collapse; }
  .board-label {
    padding: 0.55rem 1.1rem 0.35rem;
    color: var(--text-muted); font-size: 0.78rem; font-weight: 600;
    text-transform: uppercase; letter-spacing: 0.06em;
  }
  .scores th, .scores td { padding: 0.45rem 1.1rem; text-align: left; font-size: 0.92rem; }
  .scores th { color: var(--text-muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
  .scores tr + tr td { border-top: 1px solid color-mix(in srgb, var(--border) 45%, transparent); }
  .scores .rank { width: 2.2rem; color: var(--text-muted); }
  .scores tr:first-of-type .rank { color: var(--gold); font-weight: 700; }
  .scores .score { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  .scores .when { color: var(--text-muted); font-size: 0.8rem; text-align: right; }
  .empty-note { color: var(--text-muted); padding: 0.4rem 1.1rem 1rem; font-size: 0.9rem; margin: 0; }
  .game-split, .game-outcomes {
    padding: 0 1.1rem 0.55rem;
    color: var(--text-muted); font-size: 0.82rem;
  }
  .game-outcomes { color: var(--accent); }

  footer {
    text-align: center; color: var(--text-muted); font-size: 0.8rem;
    margin-block-start: 2.5rem;
  }
  footer a { color: var(--accent); text-decoration: none; }
  .err { text-align: center; color: var(--text-muted); padding: 2rem; }
</style>
</head>
<body>
<div class="shell">
  <header class="hero">
    <h1>Pocket Games</h1>
    <p class="sub">Game server statistics</p>
    <div class="status-row" id="status-row"></div>
  </header>

  <div class="stat-strip" id="stat-strip"></div>

  <h2 class="section">Games</h2>
  <div class="games" id="games"></div>

  <footer>
    <div id="updated"></div>
    <div style="margin-block-start:0.4rem">
      <a href="https://graphichealer.com/PocketGames/">Play the games</a> ·
      refreshes every 15s
    </div>
  </footer>
</div>
<script>
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function uptimeText(sec) {
  if (sec < 3600) return Math.floor(sec / 60) + 'm';
  if (sec < 86400) return Math.floor(sec / 3600) + 'h ' + Math.floor((sec % 3600) / 60) + 'm';
  return Math.floor(sec / 86400) + 'd ' + Math.floor((sec % 86400) / 3600) + 'h';
}
function dateText(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function fmt(n) { return n.toLocaleString(); }
function fmtScore(score, format) {
  if (format !== 'time') return fmt(score);
  const tenths = Math.round(score / 100) / 10;
  const minutes = Math.floor(tenths / 60);
  const seconds = tenths - minutes * 60;
  const padded = seconds < 10 ? '0' + seconds.toFixed(1) : seconds.toFixed(1);
  return minutes + ':' + padded;
}

async function refresh() {
  let data;
  try {
    const res = await fetch('/api/stats', { cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    data = await res.json();
  } catch {
    document.getElementById('status-row').innerHTML =
      '<span class="pill">server unreachable — retrying</span>';
    return;
  }

  document.getElementById('status-row').innerHTML =
    '<span class="pill live"><span class="dot"></span>online</span>' +
    '<span class="pill">v' + esc(data.server.version) + '</span>' +
    '<span class="pill">up ' + esc(uptimeText(data.server.uptimeSeconds)) + '</span>';

  const totalPlayed = data.games.reduce((sum, g) => sum + g.tallies.gamesCompleted + g.tallies.gamesReported, 0);
  document.getElementById('stat-strip').innerHTML =
    statCard(fmt(totalPlayed), 'games played',
      fmt(data.totalScores) + ' scores on record') +
    statCard(fmt(data.players.total), 'players',
      '<b>' + fmt(data.players.week) + '</b> this week') +
    statCard(fmt(data.now.connectedPlayers), 'online now',
      '<b>' + fmt(data.now.activeRooms) + '</b> rooms live · peak <b>' + fmt(data.peakPlayers) + '</b>');

  const gamesEl = document.getElementById('games');
  if (!data.games.length) {
    gamesEl.innerHTML = '<p class="err">No games registered yet.</p>';
  } else {
    gamesEl.innerHTML = data.games.map(gameCard).join('');
  }
  document.getElementById('updated').textContent =
    'updated ' + new Date().toLocaleTimeString();
}

function statCard(num, label, detail) {
  return '<div class="stat-card"><div class="num">' + num + '</div><div class="lbl">' + esc(label) + '</div>' +
    (detail ? '<div class="detail">' + detail + '</div>' : '') + '</div>';
}

function outcomeText(g) {
  const parts = Object.entries(g.outcomes).filter(([, n]) => n > 0);
  if (!parts.length) return '';
  // Labels come from the game's own manifest declaration; unknown keys
  // humanize mechanically so a new game's vocabulary never renders raw.
  const label = (k) => g.outcomeLabels[k] ||
    k.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return parts.map(([k, n]) => label(k) + ': ' + fmt(n)).join(' · ');
}

function gameCard(g) {
  const played = g.tallies.gamesCompleted + g.tallies.gamesReported;
  const onlineN = g.tallies.gamesCompleted;
  const offlineN = g.tallies.gamesReported;
  const split = played > 0
    ? '<div class="game-split">' +
      (onlineN ? fmt(onlineN) + ' online' : '') +
      (onlineN && offlineN ? ' · ' : '') +
      (offlineN ? fmt(offlineN) + ' offline/local' : '') +
      '</div>'
    : '';
  const outcomes = outcomeText(g);
  let html = '<div class="game-card"><div class="game-head">' +
    '<span class="game-title">' + esc(g.title) + '</span>' +
    '<span class="game-nums">' +
    gameNum(fmt(played), 'all time', false) +
    gameNum(fmt(g.activeRooms), 'live now', g.activeRooms > 0) +
    '</span></div>' +
    split +
    (outcomes ? '<div class="game-outcomes">' + esc(outcomes) + '</div>' : '');

  const boards = Object.keys(g.scores);
  if (!boards.length) {
    if (played === 0) html += '<p class="empty-note">No games played yet — be the first.</p>';
  } else {
    for (const board of boards) {
      const def = (g.boardDefs || []).find((b) => b.id === board) || {};
      const label = board.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
      html += '<div class="board-label">' + esc(label) + ' — top 10</div>';
      const entries = g.scores[board];
      if (!entries.length) {
        html += '<p class="empty-note">No scores yet.</p>';
      } else {
        html += '<table class="scores"><tr><th></th><th>Player</th><th style="text-align:right">Score</th><th></th></tr>' +
          entries.map((e) =>
            '<tr><td class="rank">' + e.rank + '</td><td>' + esc(e.displayName) + '</td>' +
            '<td class="score">' + fmtScore(e.score, def.format) + '</td><td class="when">' + esc(dateText(e.createdAt)) + '</td></tr>'
          ).join('') + '</table>';
      }
    }
  }
  return html + '</div>';
}

function gameNum(n, label, hot) {
  return '<span class="game-num"><span class="n' + (hot ? ' hot' : '') + '">' + n + '</span><br><span class="l">' + esc(label) + '</span></span>';
}

refresh();
setInterval(refresh, 15000);
</script>
</body>
</html>`;
}
