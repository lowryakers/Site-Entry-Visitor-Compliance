import { LANGUAGES, type Language } from '@app/shared/locale';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { retryableImport } from '../ui/retryable-import.ts';
import { en, type MessageKey, type Messages } from './en.ts';

export type { Language };
const STORAGE_KEY = 'language';

// English is in the first download; Spanish is its own small file, fetched
// only for a visitor who reads Spanish (main.tsx waits for it before the first
// screen, so a Spanish visitor never sees English first). Switching mid-flow
// fetches it first and changes the words once, when it has arrived.
// A Spanish file that failed to arrive can be fetched again (the switch).
const importEs = retryableImport(() => import('./es.ts'), '__chunk:es__');
const loaders: Record<Language, () => Promise<Messages>> = {
  en: () => Promise.resolve(en),
  es: () => importEs().then((m) => m.es),
};
const loaded: Partial<Record<Language, Messages>> = { en };

/** The visitor's catalog, fetched once. */
export async function loadCatalog(language: Language): Promise<Messages> {
  const catalog = loaded[language] ?? (await loaders[language]());
  loaded[language] = catalog;
  return catalog;
}

const isLanguage = (value: string | null | undefined): value is Language =>
  (LANGUAGES as readonly string[]).includes(value ?? '');

/**
 * The language to start in: a link that names one (?lang=es), else the one
 * this phone chose before, else the first of the browser's languages we have.
 */
export function initialLanguage(): Language {
  const fromLink = new URLSearchParams(window.location.search).get('lang');
  if (isLanguage(fromLink)) return fromLink;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage blocked (a private window): the browser's languages decide.
  }
  if (isLanguage(stored)) return stored;
  const preferred = navigator.languages.length ? navigator.languages : [navigator.language];
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLanguage(base)) return base;
  }
  return 'en';
}

interface I18n {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({
  children,
  language: first = 'en',
}: {
  children: ReactNode;
  /** Its catalog already loaded (main.tsx). */
  language?: Language;
}) {
  const [language, setLanguageState] = useState<Language>(() => (loaded[first] ? first : 'en'));

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not kept, but still switched for this visit.
    }
    // A catalog that cannot be fetched (no signal) leaves the words as they
    // are; the switch can be pressed again.
    loadCatalog(next).then(
      () => {
        setLanguageState(next);
      },
      () => undefined,
    );
  }, []);

  const value = useMemo<I18n>(() => {
    const catalog = loaded[language] ?? en;
    return {
      language,
      setLanguage,
      t: (key, values) =>
        catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        ),
    };
  }, [language, setLanguage]);
  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const ctx = use(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
