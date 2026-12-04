import type { VisitSummary } from '@app/shared';
import type { useI18n } from '../i18n/i18n.tsx';

type T = ReturnType<typeof useI18n>['t'];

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

export const formatDateTime = (language: string, iso: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
