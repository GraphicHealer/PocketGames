/**
 * Shared game-page chrome: sticky header with back/home navigation on the
 * left, centered title, settings gear on the right. Every game page needs
 * exactly this, so it lives in the client core — games supply the title
 * and the back behavior, the chrome supplies the rest.
 */
import { ICON_BACK, ICON_HOME, ICON_SETTINGS } from './icons.js';
import { menuUrl } from './menu-url.js';
import { openSettingsDialog } from './settings.js';
import { t as translate } from './i18n.js';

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
    button.innerHTML = ICON_BACK;
    button.addEventListener('click', onBack);
    nav = button;
  } else {
    // Top-level screen: nowhere to go back to inside the game, so the
    // header offers the way back to the main menu instead.
    const link = document.createElement('a');
    link.href = menuUrl();
    link.innerHTML = ICON_HOME;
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
  settings.innerHTML = ICON_SETTINGS;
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
