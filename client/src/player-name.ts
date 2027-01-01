/**
 * The leaderboard name, remembered across games. Not an account — just the
 * name scores are published under, editable any time by playing and winning
 * again. Stored in localStorage because it is cosmetic, not identity.
 */
const KEY = 'pocket-games.player-name';

export function playerName(): string | null {
  const value = localStorage.getItem(KEY);
  return value && value.trim().length > 0 ? value.trim() : null;
}

export function savePlayerName(name: string): void {
  const trimmed = name.trim().slice(0, 32);
  if (trimmed) localStorage.setItem(KEY, trimmed);
}
