/**
 * Absolute path to the main game menu, correct under any Pages base path.
 * Game pages use this for their "back to menu" navigation so the link works
 * both in dev (base '/') and when deployed under a repository subpath.
 */
export function menuUrl(): string {
  return import.meta.env.BASE_URL;
}
