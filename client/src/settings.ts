/**
 * Settings dialog: theme choice, seasonal themes, volume and mute. Kept
 * small on purpose — this is a game collection, not a control panel.
 */
import { t } from 'i18next';
import { currentAudioSettings, setAudioSettings } from './audio.js';
import { currentTheme, seasonalEnabled, setSeasonalEnabled, setTheme, type ThemeChoice } from './theme.js';

export function openSettingsDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('#settings-dialog');
  if (existing) {
    existing.showModal();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.id = 'settings-dialog';
  const grid = document.createElement('div');
  grid.className = 'settings-grid';

  // Theme choice.
  const themeLabel = document.createElement('label');
  themeLabel.textContent = t('settings.theme');
  const themeSelect = document.createElement('select');
  for (const choice of ['system', 'light', 'dark'] as ThemeChoice[]) {
    const option = document.createElement('option');
    option.value = choice;
    const key = choice === 'system' ? 'settings.themeSystem' : choice === 'light' ? 'settings.themeLight' : 'settings.themeDark';
    option.textContent = t(key);
    themeSelect.appendChild(option);
  }
  themeSelect.value = currentTheme();
  themeSelect.addEventListener('change', () => setTheme(themeSelect.value as ThemeChoice));
  themeLabel.appendChild(themeSelect);
  grid.appendChild(themeLabel);

  // Seasonal toggle.
  const seasonalLabel = document.createElement('label');
  seasonalLabel.textContent = t('settings.seasonal');
  const seasonalToggle = document.createElement('input');
  seasonalToggle.type = 'checkbox';
  seasonalToggle.checked = seasonalEnabled();
  seasonalToggle.addEventListener('change', () => setSeasonalEnabled(seasonalToggle.checked));
  seasonalLabel.appendChild(seasonalToggle);
  grid.appendChild(seasonalLabel);

  // Volume.
  const audio = currentAudioSettings();
  const volumeLabel = document.createElement('label');
  volumeLabel.textContent = t('settings.volume');
  const volume = document.createElement('input');
  volume.type = 'range';
  volume.min = '0';
  volume.max = '100';
  volume.value = String(Math.round(audio.volume * 100));
  volume.addEventListener('input', () => setAudioSettings({ volume: Number(volume.value) / 100 }));
  volumeLabel.appendChild(volume);
  grid.appendChild(volumeLabel);

  // Mute.
  const muteLabel = document.createElement('label');
  muteLabel.textContent = t('settings.mute');
  const mute = document.createElement('input');
  mute.type = 'checkbox';
  mute.checked = audio.muted;
  mute.addEventListener('change', () => setAudioSettings({ muted: mute.checked }));
  muteLabel.appendChild(mute);
  grid.appendChild(muteLabel);

  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = t('settings.close');
  close.addEventListener('click', () => dialog.close());
  grid.appendChild(close);

  dialog.appendChild(grid);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
}
