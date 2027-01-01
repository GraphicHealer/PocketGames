import i18next, { type TOptions } from 'i18next';
import shellEn from './locales/en.json';
import gamesEn from '../generated/locales/en.json';

/**
 * Internationalization foundation. User-visible strings live in keyed
 * catalogs; adding a locale means adding a catalog file, not redesigning
 * components. Shell catalogs live with the client; game catalogs ship with
 * each game and are merged at build time under the games.<id> namespace.
 * Language negotiation uses explicit fallback to English.
 */
export const SUPPORTED_LOCALES = ['en'] as const;
export const FALLBACK_LOCALE = 'en';

function deepMerge(base: object, overlay: object): object {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const existing = result[key];
    result[key] =
      typeof value === 'object' && value !== null && typeof existing === 'object' && existing !== null
        ? deepMerge(existing, value)
        : value;
  }
  return result;
}

function negotiateLanguage(): string {
  const wanted = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of wanted) {
    const base = tag.toLowerCase().split('-')[0] ?? '';
    if ((SUPPORTED_LOCALES as readonly string[]).includes(base)) return base;
  }
  return FALLBACK_LOCALE;
}

export async function initI18n(): Promise<typeof i18next> {
  await i18next.init({
    lng: negotiateLanguage(),
    fallbackLng: FALLBACK_LOCALE,
    resources: {
      en: { translation: deepMerge(shellEn, gamesEn) },
    },
    interpolation: { escapeValue: false },
  });
  return i18next;
}

export function t(key: string, options?: TOptions): string {
  return options === undefined ? i18next.t(key) : i18next.t(key, options);
}
