/**
 * Service worker registration with automatic updates. The player never
 * manages versions: a waiting update applies immediately — except while a
 * round is in progress, where it holds until the round ends (or the screen
 * is left) and then applies without further ceremony. Reloading is how
 * applying works, so the game-activity gate is the whole safety story.
 */
import { registerSW } from 'virtual:pwa-register';
import { isGameActive, onGameActivityChange } from './game-activity.js';

export function initPwa(): void {
  if (import.meta.env.DEV) return; // no SW noise during development

  let waiting = false;
  let registration: ServiceWorkerRegistration | null = null;
  const updateSW = registerSW({
    onNeedRefresh() {
      waiting = true;
      if (!isGameActive()) void updateSW(true);
    },
    onOfflineReady() {
      // First visit finished precaching; nothing the player needs to do.
    },
    onRegisteredSW(_swUrl, reg) {
      registration = reg ?? null;
    },
  });

  // Installed PWAs live for weeks without a fresh navigation, which is the
  // only moment the browser checks for updates on its own. Check on every
  // return to the tab (and hourly for never-hidden tabs) so updates are
  // actually discovered; applying them is already handled above.
  const check = (): void => void registration?.update();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.setInterval(check, 60 * 60 * 1000);

  // A round ending with an update waiting applies it at once — exactly the
  // moment a reload costs nothing.
  onGameActivityChange((active) => {
    if (!active && waiting) void updateSW(true);
  });
}
