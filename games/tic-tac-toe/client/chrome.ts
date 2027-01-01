/** Shared page chrome: sticky header with back/menu button and centered title. */
import { menuUrl } from '../../../client/src/menu-url.js';

const BACK_ARROW =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';

const HOME_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/></svg>';

export interface PageChrome {
  page: HTMLElement;
  body: HTMLElement;
  setTitle(title: string): void;
}

export function pageShell(title: string, onBack: (() => void) | null, backLabel: string): PageChrome {
  const page = document.createElement('div');
  page.className = 'ttt-page';

  const header = document.createElement('div');
  header.className = 'ttt-header';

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
  nav.className = 'ttt-back';
  nav.setAttribute('aria-label', backLabel);

  const heading = document.createElement('h1');
  heading.textContent = title;

  header.append(nav, heading);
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

/** Small inline-SVG icon set for the mode picker. */
export const ICONS = {
  local:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M10 18h4"/></svg>',
  bot:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4"/><circle cx="9" cy="13" r="1" fill="currentColor"/><circle cx="15" cy="13" r="1" fill="currentColor"/><path d="M9 17h6"/></svg>',
  online:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 4 5.7 4 9s-1.5 6.4-4 9c-2.5-2.6-4-5.7-4-9s1.5-6.4 4-9z"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
} as const;
