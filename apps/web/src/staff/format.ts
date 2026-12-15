import type { VisitDocument, VisitSummary } from '@app/shared';
import type { StaffTranslate } from '../i18n/staff.tsx';

type T = StaffTranslate;

/** How a visit ended, in words. An automatic close never reads as a departure time. */
export function visitStatus(
  t: T,
  v: Pick<VisitSummary, 'signedOutMethod' | 'signedOutBy'>,
): string {
  switch (v.signedOutMethod) {
    case null:
      return t('status.onSite');
    case 'self':
      return t('status.self');
    case 'host':
      return v.signedOutBy ? t('status.host', { name: v.signedOutBy }) : t('status.hostUnknown');
    case 'replaced':
      return t('status.replaced');
    case 'auto':
      return t('status.auto');
  }
}

export const formatTime = (language: string, iso: string) =>
  new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(new Date(iso));

/** The day of a moment, in the viewer's own time zone, like the times beside it. */
export const formatDate = (language: string, iso: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(iso));

/** "$147.00": what Stripe charged and refunds, in US dollars. */
export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** A day in the site's own time zone, the way the rest of Billing shows dates. */
export const siteDay = (language: string, iso: string, timeZone: string) => {
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone }).format(
      new Date(iso),
    );
  } catch {
    // A time zone this browser does not know: the viewer's own.
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(iso));
  }
};

export const formatDateTime = (language: string, iso: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );

/** What staff should notice about a visit's documents: expired or missing ones. */
export function documentFlags(t: T, documents: readonly VisitDocument[]): string[] {
  return documents.flatMap((d) =>
    d.status === 'expired'
      ? [t('documents.flag.expired')]
      : d.status === 'missing'
        ? [
            t(
              d.upload === 'waiting'
                ? 'documents.flag.waiting'
                : d.upload === 'not_received'
                  ? 'documents.flag.notReceived'
                  : d.notStored
                    ? 'documents.flag.notStored'
                    : 'documents.flag.missing',
            ),
          ]
        : [],
  );
}

/** Documents that are fine, for a quiet badge beside the person. */
export function documentsOk(t: T, documents: readonly VisitDocument[]): string[] {
  return documents.flatMap((d) => (d.status === 'current' ? [t('documents.flag.current')] : []));
}

/** A calendar date (YYYY-MM-DD) in words, without shifting it by the viewer's time zone. */
export const formatDay = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
