/**
 * Runtime deployment configuration. config.json ships verbatim in the
 * static build (it lives in public/, never bundled or hashed) so anyone
 * self-hosting the collection can point it at their own server and rename
 * it without rebuilding anything. The Pages workflow writes the production
 * values during the build; the repository default is the self-hoster
 * template.
 */
export interface SiteConfig {
  /** Collection title shown in the menu header and browser tab. */
  title: string;
  /**
   * Game server origin (https). Empty means: use the dev-server default in
   * development, or "no server configured" in production — online features
   * then report themselves unavailable rather than failing mysteriously.
   */
  serverOrigin: string;
}

const DEFAULTS: SiteConfig = {
  title: "G's Pocket Games",
  serverOrigin: '',
};

let current: SiteConfig = DEFAULTS;

/**
 * Load config.json once. Always resolves — a missing or malformed file
 * falls back to defaults, because a static host with no config at all is a
 * legitimate self-hosted setup. no-store: edits must take effect on the
 * next load, and the file is tiny.
 */
export async function loadSiteConfig(): Promise<SiteConfig> {
  try {
    const base = import.meta.env.BASE_URL ?? '/';
    const response = await fetch(`${base}config.json`, { cache: 'no-store' });
    if (response.ok) {
      const parsed = (await response.json()) as Partial<SiteConfig>;
      current = {
        title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : DEFAULTS.title,
        serverOrigin: typeof parsed.serverOrigin === 'string' ? parsed.serverOrigin.replace(/\/$/, '') : '',
      };
    }
  } catch {
    // Offline or missing file: defaults. The PWA serves the last-deployed
    // config from cache when the network is gone, which is correct.
  }
  return current;
}

/** Synchronous access after loadSiteConfig() has run during bootstrap. */
export function siteConfig(): SiteConfig {
  return current;
}
