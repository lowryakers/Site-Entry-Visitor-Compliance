// What a visitor is told when this page cannot load or send within 8 seconds
// (decision 0072): the site's own sentence, else the default about the paper
// sheet at the front desk, and a number to call when the site gave one.
//
// The network is the thing that is failing, so the sentence and the number
// cannot be fetched when they are needed. Each successful load keeps them on
// this phone, for this QR link, and a failed load reads them back. A phone that
// never loaded this link has nothing kept, and gets the default sentence with
// no number.
import type { LocalizedText } from '@app/shared';
import { localize, telHref } from '@app/shared/locale';
import { useLayoutEffect, useState } from 'react';
import { useI18n } from '../i18n/i18n.tsx';

/** How long a load or a sign-in may take before the visitor is told what else to do. */
export const FALLBACK_MS = 8_000;

export interface SiteFallback {
  /** The site's name, above the screen. */
  name: string;
  sentence: LocalizedText | null;
  phone: string | null;
}

const key = (entryToken: string) => `fallback:${entryToken}`;

/** Kept per QR link. Storage may be blocked (a private window): then nothing is kept. */
export const fallbackStore = {
  get: (entryToken: string): SiteFallback | null => {
    try {
      const v = JSON.parse(localStorage.getItem(key(entryToken)) ?? 'null') as SiteFallback | null;
      return v && typeof v.name === 'string' ? v : null;
    } catch {
      return null;
    }
  },
  set: (entryToken: string, value: SiteFallback) => {
    try {
      localStorage.setItem(key(entryToken), JSON.stringify(value));
    } catch {
      // Not kept: a later failure shows the default sentence.
    }
  },
};

/**
 * True once `ms` have passed while `waiting`; false again as soon as it is not.
 *
 * The timer is set in a layout effect, in the same commit that draws the
 * waiting screen ("Loading…", "Signing in…"), so that screen is never on view
 * without its timer running. A passive effect runs after the paint, which on a
 * slow phone (or a slow WebKit test runner) can be later still.
 */
export function useTooLong(waiting: boolean, ms = FALLBACK_MS): boolean {
  const [late, setLate] = useState(false);
  useLayoutEffect(() => {
    if (!waiting) return;
    const id = setTimeout(() => {
      setLate(true);
    }, ms);
    return () => {
      clearTimeout(id);
      setLate(false);
    };
  }, [waiting, ms]);
  return waiting && late;
}

/** The site's sentence in the visitor's language, else the default. Customer text: a text node. */
export function FallbackSentence({ fallback }: { fallback: SiteFallback | null }) {
  const { t, language } = useI18n();
  return (
    <p className="text-lg text-ink" data-testid="fallback-sentence">
      {fallback?.sentence ? localize(fallback.sentence, language) : t('fallback.default')}
    </p>
  );
}

/** "Call 555-0100" as a full-width button, for the site's number. */
export function CallButton({
  phone,
  variant = 'primary',
}: {
  phone: string;
  variant?: 'primary' | 'secondary';
}) {
  const { t } = useI18n();
  const style =
    variant === 'primary'
      ? 'bg-accent text-accent-ink hover:bg-accent-strong'
      : 'border border-field bg-paper text-ink hover:bg-surface';
  return (
    <a
      href={telHref(phone)}
      data-testid="fallback-call"
      className={`flex min-h-(--spacing-touch) w-full items-center justify-center rounded-(--radius-control) px-4 text-center text-base font-semibold ${style}`}
    >
      {t('fallback.call', { phone })}
    </a>
  );
}
