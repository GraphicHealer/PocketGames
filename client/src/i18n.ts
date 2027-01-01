import i18next, { type TOptions } from 'i18next';
import en from './locales/en.json';

/**
 * Internationalization foundation. All user-visible strings live in keyed
 * catalogs; adding a locale means adding a catalog file, not redesigning
 * components. Language negotiation uses explicit fallback to English.
 */
export const SUPPORTED_LOCALES = ['en'] as const;
export const FALLBACK_LOCALE = 'en';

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
      en: { translation: en },
    },
    interpolation: { escapeValue: false },
  });
  return i18next;
}

export function t(key: string, options?: TOptions): string {
  return options === undefined ? i18next.t(key) : i18next.t(key, options);
}
