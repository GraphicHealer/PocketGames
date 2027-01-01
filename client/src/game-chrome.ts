/**
 * Shared game-page chrome: sticky header with back/home navigation on the
 * left, centered title, settings gear on the right. Every game page needs
 * exactly this, so it lives in the client core — games supply the title
 * and the back behavior, the chrome supplies the rest.
 */
import { menuUrl } from './menu-url.js';
import { openSettingsDialog } from './settings.js';
import { t as translate } from './i18n.js';

const BACK_ARROW =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';

const GEAR_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0-4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

const HOME_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/></svg>';

export interface PageChrome {
  page: HTMLElement;
  body: HTMLElement;
  setTitle(title: string): void;
}

export function pageShell(title: string, onBack: (() => void) | null, backLabel: string): PageChrome {
  const page = document.createElement('div');
  page.className = 'game-page';

  const header = document.createElement('div');
  header.className = 'game-header';

  let nav: HTMLElement;
  if (onBack) {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = BACK_ARROW;
    button.addEventListener('click', onBack);
    nav = button;
  } else {
    // Top-level screen: nowhere to go back to inside the game, so the
    // header offers the way back to the main menu instead.
    const link = document.createElement('a');
    link.href = menuUrl();
    link.innerHTML = HOME_ICON;
    nav = link;
  }
  nav.className = 'game-nav';
  nav.setAttribute('aria-label', backLabel);

  const heading = document.createElement('h1');
  heading.textContent = title;

  const settings = document.createElement('button');
  settings.type = 'button';
  settings.className = 'game-nav';
  settings.setAttribute('aria-label', translate('settings.title'));
  settings.innerHTML = GEAR_ICON;
  settings.addEventListener('click', () => openSettingsDialog());

  header.append(nav, heading, settings);
  const body = document.createElement('div');
  body.style.display = 'contents';
  page.append(header, body);
  return {
    page,
    body,
    setTitle(next) {
      heading.textContent = next;
    },
  };
}
