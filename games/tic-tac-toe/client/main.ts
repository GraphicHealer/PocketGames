/**
 * Tic-tac-toe client entry. The full UI (same-device local, vs-bot and
 * online modes) is intentionally not built yet — this placeholder exists so
 * game discovery can build the route while the game is hidden from the menu.
 */
export function boot(): void {
  const app = document.querySelector<HTMLElement>('#app');
  if (!app) return;
  const note = document.createElement('p');
  note.textContent = 'Tic-tac-toe is under construction.';
  app.appendChild(note);
}

boot();
