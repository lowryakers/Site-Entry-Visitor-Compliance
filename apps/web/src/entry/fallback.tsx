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
import { useEffect, useState } from 'react';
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
 * True once the visitor has waited too long while `waiting`; false again as
 * soon as it is not.
 *
 * 'opened': the page's own load. The 8 seconds count from when the visitor
 * opened the link (the page's navigation start, which is what
 * performance.now() measures from), not from when this code started: on a
 * slow phone the app's own download is part of the wait. Already past 8
 * seconds when it starts, the answer is true from the first render.
 * 'now': a sign-in. The 8 seconds count from the tap.
 */
export function useTooLong(waiting: boolean, from: 'opened' | 'now'): boolean {
  const [late, setLate] = useState(false);
  // Read once, at the first render: the time the visitor has already waited.
  const [overAtStart] = useState(() => from === 'opened' && performance.now() >= FALLBACK_MS);
  useEffect(() => {
    if (!waiting) return;
    const ms = from === 'opened' ? Math.max(0, FALLBACK_MS - performance.now()) : FALLBACK_MS;
    const id = setTimeout(() => {
      setLate(true);
    }, ms);
    return () => {
      clearTimeout(id);
      setLate(false);
    };
  }, [waiting, from]);
  return waiting && (late || overAtStart);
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
