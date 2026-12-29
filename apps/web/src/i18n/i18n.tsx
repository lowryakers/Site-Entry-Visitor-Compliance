import { LANGUAGES, type Language } from '@app/shared/locale';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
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
const loaders: Record<Language, (signal: AbortSignal) => Promise<Messages>> = {
  en: () => Promise.resolve(en),
  es: (signal) => importEs(signal).then((m) => m.es),
};
const loaded: Partial<Record<Language, Messages>> = { en };

/**
 * How long a catalog is waited for. On weak signal a request can hang rather
 * than fail: the first screen is then drawn in English, and a switch is given
 * up, so it can be pressed again (CATALOG_WAIT_MS is a small local race, not
 * `bounded`: that file is not in the first download, and its visitor wait is 8 s).
 */
export const CATALOG_WAIT_MS = 4_000;

/** The catalog request on its way, at most one: a second would wait behind it. */
let onItsWay:
  { language: Language; promise: Promise<Messages>; controller: AbortController } | undefined;

function request(language: Language): Promise<Messages> {
  const have = loaded[language];
  if (have) return Promise.resolve(have);
  if (onItsWay?.language === language) return onItsWay.promise;
  onItsWay?.controller.abort();
  const controller = new AbortController();
  const promise = loaders[language](controller.signal).then((catalog) => {
    loaded[language] = catalog;
    return catalog;
  });
  const mine = { language, promise, controller };
  onItsWay = mine;
  const done = () => {
    if (onItsWay === mine) onItsWay = undefined;
  };
  promise.then(done, done);
  return promise;
}

/**
 * The visitor's catalog, fetched once. Fails if it has not arrived within
 * CATALOG_WAIT_MS; the request is then given up, so the next call sends a new
 * one, unless `keep` (the first screen, which switches to it if it arrives
 * before the visitor has done anything: `arriving`).
 */
export function loadCatalog(language: Language, { keep = false } = {}): Promise<Messages> {
  const catalog = request(language);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (!keep && onItsWay?.promise === catalog) onItsWay.controller.abort();
      reject(new Error(`The ${language} words did not arrive`));
    }, CATALOG_WAIT_MS);
  });
  return Promise.race([catalog, late]).finally(() => {
    clearTimeout(timer);
  });
}

/** The catalog's request still on its way, if it is (kept by the first screen). */
const arriving = (language: Language) =>
  onItsWay?.language === language ? onItsWay.promise : undefined;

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
  later,
}: {
  children: ReactNode;
  /** Its catalog already loaded (main.tsx). */
  language?: Language;
  /**
   * The visitor's own language, whose words were still on their way when the
   * first screen was drawn (main.tsx): the page changes to it once, when they
   * arrive, if the visitor has not touched the page yet. Once they have, the
   * words stay as they are (the switch then has them at once).
   */
  later?: Language | undefined;
}) {
  const [language, setLanguageState] = useState<Language>(() => (loaded[first] ? first : 'en'));

  useEffect(() => {
    if (!later) return;
    const next = later;
    const catalog = arriving(next);
    if (!catalog) return;
    let touched = false;
    const touch = () => {
      touched = true;
    };
    const events = ['pointerdown', 'keydown', 'click', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
    let mounted = true;
    catalog.then(
      () => {
        if (mounted && !touched) setLanguageState(next);
      },
      () => undefined,
    );
    return () => {
      mounted = false;
      for (const e of events) window.removeEventListener(e, touch, { capture: true });
    };
  }, [later]);

  // In the same commit as the words, so the page never says one language while
  // showing the other (a passive effect runs after the words are on screen).
  useLayoutEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not kept, but still switched for this visit.
    }
    // A catalog that cannot be fetched (no signal), or has not arrived within
    // CATALOG_WAIT_MS, leaves the words as they are; the switch can be pressed
    // again, and sends a new request.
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
