/**
 * Audio settings and playback. Volume and mute persist per device; the
 * playback helper is what games use so every sound respects the player's
 * settings without each game reimplementing the logic. Muted means fully
 * silent — no zero-volume decoding churn.
 */

export interface AudioSettings {
  volume: number; // 0..1
  muted: boolean;
}

const STORAGE_KEY = 'pocket-games.audio';

export function currentAudioSettings(): AudioSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AudioSettings>;
    return {
      volume: typeof parsed.volume === 'number' ? Math.min(1, Math.max(0, parsed.volume)) : 0.8,
      muted: parsed.muted === true,
    };
  } catch {
    return { volume: 0.8, muted: false };
  }
}

export function setAudioSettings(settings: Partial<AudioSettings>): AudioSettings {
  const next = { ...currentAudioSettings(), ...settings };
  next.volume = Math.min(1, Math.max(0, next.volume));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/**
 * Play a short sound effect. No-ops when muted or volume is zero. A fresh
 * Audio element per play keeps overlapping effects intact; for rapid-fire
 * use cases browsers cap this naturally.
 */
export function playSound(src: string): void {
  const settings = currentAudioSettings();
  if (settings.muted || settings.volume === 0) return;
  const audio = new Audio(src);
  audio.volume = settings.volume;
  void audio.play().catch(() => {
    // Autoplay restrictions before the first user gesture: silently skip.
  });
}
