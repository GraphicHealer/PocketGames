/**
 * Settings dialog: theme choice, seasonal themes, volume and mute. Kept
 * small on purpose — this is a game collection, not a control panel.
 */
import { t } from 'i18next';
import { currentAudioSettings, setAudioSettings } from './audio.js';
import { currentTheme, seasonalEnabled, setSeasonalEnabled, setTheme, type ThemeChoice } from './theme.js';
import { t as translate } from './i18n.js';

/* ------------------------------------------------------------------ *
 * Game settings registry. Games declare their own configuration as
 * sections of typed fields; the shared dialog renders them below the
 * global settings. Everything a game does not declare simply follows
 * the overall settings — there is nothing to inherit explicitly.
 *
 * Values persist per game under a namespaced localStorage key, so a
 * game directory owns its settings shape end to end.
 * ------------------------------------------------------------------ */

export interface GameSettingOption {
  value: string;
  /** i18n key, translated when the dialog opens. */
  labelKey: string;
}

export interface GameSettingField {
  key: string;
  /** i18n key, translated when the dialog opens. */
  labelKey: string;
  type: 'select' | 'toggle' | 'range';
  /** select options; ignored for other types. */
  options?: GameSettingOption[];
  min?: number;
  max?: number;
}

export interface GameSettingsSection {
  gameId: string;
  /** i18n key for the section heading, usually the game title. */
  titleKey: string;
  fields: GameSettingField[];
  /** Current value reader/writer owned by the game registration. */
  get(key: string): string | number | boolean;
  set(key: string, value: string | number | boolean): void;
}

const sections: GameSettingsSection[] = [];

export function registerGameSettings(section: GameSettingsSection): void {
  const existing = sections.findIndex((s) => s.gameId === section.gameId);
  if (existing >= 0) sections[existing] = section;
  else sections.push(section);
}

/** Simple namespaced localStorage persistence helpers for game sections. */
export function gameSettingStorage(gameId: string): {
  get(key: string): string | number | boolean;
  set(key: string, value: string | number | boolean): void;
} {
  const prefix = `pocket-games.game.${gameId}.`;
  return {
    get(key) {
      const raw = localStorage.getItem(prefix + key);
      if (raw === null) return '';
      try {
        return JSON.parse(raw) as string | number | boolean;
      } catch {
        return '';
      }
    },
    set(key, value) {
      localStorage.setItem(prefix + key, JSON.stringify(value));
    },
  };
}

function row(labelText: string, control: HTMLElement): HTMLElement {
  const row = document.createElement('div');
  row.className = 'settings-row';
  const label = document.createElement('span');
  label.className = 'settings-label';
  label.textContent = labelText;
  row.append(label, control);
  return row;
}

function renderField(section: GameSettingsSection, field: GameSettingField): HTMLElement {
  const current = section.get(field.key);
  if (field.type === 'select') {
    const select = document.createElement('select');
    select.className = 'settings-select';
    for (const option of field.options ?? []) {
      const el = document.createElement('option');
      el.value = option.value;
      el.textContent = translate(option.labelKey);
      select.appendChild(el);
    }
    // Nothing stored yet: fall back to the first option, which games use
    // as the follow-the-defaults choice.
    const stored = String(current);
    select.value = [...select.options].some((o) => o.value === stored) ? stored : (field.options?.[0]?.value ?? '');
    select.addEventListener('change', () => section.set(field.key, select.value));
    return select;
  }
  if (field.type === 'toggle') {
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'settings-checkbox';
    toggle.checked = current === true;
    toggle.addEventListener('change', () => section.set(field.key, toggle.checked));
    return toggle;
  }
  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'settings-range';
  range.min = String(field.min ?? 0);
  range.max = String(field.max ?? 100);
  range.value = String(typeof current === 'number' ? current : 0);
  range.addEventListener('input', () => section.set(field.key, Number(range.value)));
  return range;
}

export function openSettingsDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('#settings-dialog');
  if (existing) {
    existing.showModal();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.id = 'settings-dialog';
  dialog.className = 'settings-dialog';

  // Header matching the high-scores dialog chrome.
  const header = document.createElement('div');
  header.className = 'settings-dialog-header';
  const title = document.createElement('h2');
  title.textContent = t('settings.title');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'scores-close';
  close.setAttribute('aria-label', t('settings.close'));
  close.textContent = '×';
  close.addEventListener('click', () => dialog.close());
  header.append(title, close);

  const body = document.createElement('div');
  body.className = 'settings-dialog-body';

  // Theme choice.
  const themeSelect = document.createElement('select');
  themeSelect.className = 'settings-select';
  for (const choice of ['system', 'light', 'dark'] as ThemeChoice[]) {
    const option = document.createElement('option');
    option.value = choice;
    const key = choice === 'system' ? 'settings.themeSystem' : choice === 'light' ? 'settings.themeLight' : 'settings.themeDark';
    option.textContent = t(key);
    themeSelect.appendChild(option);
  }
  themeSelect.value = currentTheme();
  themeSelect.addEventListener('change', () => setTheme(themeSelect.value as ThemeChoice));
  body.appendChild(row(t('settings.theme'), themeSelect));

  // Seasonal toggle.
  const seasonalToggle = document.createElement('input');
  seasonalToggle.type = 'checkbox';
  seasonalToggle.className = 'settings-checkbox';
  seasonalToggle.checked = seasonalEnabled();
  seasonalToggle.addEventListener('change', () => setSeasonalEnabled(seasonalToggle.checked));
  body.appendChild(row(t('settings.seasonal'), seasonalToggle));

  // Volume.
  const audio = currentAudioSettings();
  const volume = document.createElement('input');
  volume.type = 'range';
  volume.className = 'settings-range';
  volume.min = '0';
  volume.max = '100';
  volume.value = String(Math.round(audio.volume * 100));
  volume.addEventListener('input', () => setAudioSettings({ volume: Number(volume.value) / 100 }));
  body.appendChild(row(t('settings.volume'), volume));

  // Mute.
  const mute = document.createElement('input');
  mute.type = 'checkbox';
  mute.className = 'settings-checkbox';
  mute.checked = audio.muted;
  mute.addEventListener('change', () => setAudioSettings({ muted: mute.checked }));
  body.appendChild(row(t('settings.mute'), mute));

  // Registered game sections follow the global settings.
  for (const section of sections) {
    const heading = document.createElement('h3');
    heading.className = 'settings-section-title';
    heading.textContent = translate(section.titleKey);
    body.appendChild(heading);
    for (const field of section.fields) {
      body.appendChild(row(translate(field.labelKey), renderField(section, field)));
    }
  }

  dialog.append(header, body);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
}
