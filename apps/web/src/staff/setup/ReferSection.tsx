// Setup, Refer a plant (decision 0098), for owners and admins: the site's
// referral link with a Copy button, how its referrals went (counts, and a line
// per site with no name), and the plain rules, pointing to the Terms.
import type { ReferralSection, ReferredSiteStatus } from '@app/shared';
import { useEffect, useId, useState } from 'react';
import { useStaffI18n } from '../../i18n/staff.tsx';
import type { StaffMessageKey } from '../../i18n/staff-en.ts';
import { Button, Notice } from '../../ui/ui.tsx';
import { formatDate } from '../format.ts';
import { referralsApi } from '../referrals-api.ts';

const STATUS: Record<ReferredSiteStatus, StaffMessageKey> = {
  signed_up: 'refer.status.signed_up',
  in_trial: 'refer.status.in_trial',
  credit_added: 'refer.status.credit_added',
  paying_no_credit: 'refer.status.paying_no_credit',
  not_eligible: 'refer.status.not_eligible',
  refunded: 'refer.status.refunded',
};

/** The Terms' Referral Program section, by the id its heading renders with. */
const TERMS_SECTION = '/terms#5-referral-program';

export function ReferSection({ onLoaded }: { onLoaded?: () => void }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [section, setSection] = useState<ReferralSection | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  // No clipboard (an older browser, or not allowed): the link is selectable as text.
  const [noClipboard, setNoClipboard] = useState(false);

  useEffect(() => {
    referralsApi
      .section()
      .then(setSection, () => {
        setFailed(true);
      })
      .finally(() => onLoaded?.());
  }, [onLoaded]);

  const copy = async () => {
    if (!section) return;
    setCopied(false);
    try {
      await navigator.clipboard.writeText(section.link);
      setCopied(true);
      setNoClipboard(false);
    } catch {
      setNoClipboard(true);
      document.getElementById(`${id}-link`)?.focus();
    }
  };

  return (
    <>
      <h2 id="refer-title" className="text-xl">
        {t('refer.title')}
      </h2>
      <p>{t('refer.intro')}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-ink-muted">
        <li>{t('refer.capLine', { cap: section?.cap ?? 12 })}</li>
        <li>{t('refer.cashLine')}</li>
      </ul>
      <a
        href={TERMS_SECTION}
        target="_blank"
        rel="noopener"
        className="flex min-h-(--spacing-touch) items-center self-start text-sm font-semibold text-accent underline underline-offset-4"
      >
        {t('refer.terms')}
      </a>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {section && (
        <>
          <div className="flex min-w-0 flex-col gap-2 rounded-(--radius-control) bg-surface p-3">
            <label htmlFor={`${id}-link`} className="text-sm font-semibold">
              {t('refer.link')}
            </label>
            <input
              id={`${id}-link`}
              readOnly
              value={section.link}
              onFocus={(e) => {
                e.target.select();
              }}
              aria-describedby={noClipboard ? `${id}-select` : undefined}
              data-testid="refer-link"
              className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 font-mono text-sm"
            />
            {noClipboard && (
              <p id={`${id}-select`} className="text-sm text-ink-muted">
                {t('refer.selectHint')}
              </p>
            )}
            <Button variant="secondary" onClick={() => void copy()} testId="refer-copy">
              {t('refer.copy')}
            </Button>
            {/* Polite: "Copied" is said once, without interrupting. */}
            <p role="status" aria-live="polite" className="min-h-5 text-sm font-medium">
              {copied ? t('refer.copied') : ''}
            </p>
          </div>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div className="rounded-(--radius-control) border border-line p-3">
              <dt className="text-sm text-ink-muted">{t('refer.counts.referred')}</dt>
              <dd className="text-xl font-semibold tabular-nums">{section.referred}</dd>
            </div>
            <div className="rounded-(--radius-control) border border-line p-3">
              <dt className="text-sm text-ink-muted">{t('refer.counts.paying')}</dt>
              <dd className="text-xl font-semibold tabular-nums">{section.paying}</dd>
            </div>
            <div className="rounded-(--radius-control) border border-line p-3">
              <dt className="text-sm text-ink-muted">{t('refer.counts.months')}</dt>
              <dd className="text-xl font-semibold tabular-nums">
                {t('refer.monthsOf', { n: section.monthsThisYear, cap: section.cap })}
              </dd>
            </div>
          </dl>
          <h3 className="text-base font-semibold">{t('refer.sitesTitle')}</h3>
          {section.sites.length === 0 ? (
            <p className="text-sm text-ink-muted">{t('refer.none')}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
              {section.sites.map((s, i) => (
                <li
                  key={`${s.signedUpAt}-${String(i)}`}
                  className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span>{t('refer.siteLine', { date: formatDate(language, s.signedUpAt) })}</span>
                  <span className="text-sm font-medium text-ink-muted">{t(STATUS[s.status])}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
