// Everyone on site right now: the list a supervisor reads out at the muster
// point. Refreshes itself, prints cleanly, and lets staff close a visit for
// someone who left without signing out.
import type { BillingState, VisitSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import { documentFlags, formatTime } from './format.ts';
import { GettingStarted } from './GettingStarted.tsx';

const REFRESH_MS = 30_000;

export function OnSitePage({
  canEdit,
  billing,
  organizationName,
}: {
  canEdit: boolean;
  billing: BillingState | null;
  organizationName: string;
}) {
  const { t, language } = useStaffI18n();
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  // Until the first visitor ever signs in, owners see what is left to go live.
  const [hadVisitors, setHadVisitors] = useState<boolean | null>(null);

  useEffect(() => {
    if (!canEdit) return;
    api.visits({ limit: 1 }).then(
      (v) => {
        setHadVisitors(v.length > 0);
      },
      () => {
        setHadVisitors(true);
      },
    );
  }, [canEdit]);

  const load = useCallback(() => {
    api.onSite().then(
      (v) => {
        setVisits(v);
        setUpdatedAt(new Date());
        setFailed(false);
      },
      () => {
        setFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [load]);

  const signOut = async (id: string) => {
    await api.signOutVisit(id).catch(() => {
      setFailed(true);
    });
    setConfirming(null);
    load();
  };

  return (
    <>
      {canEdit && hadVisitors === false && (visits?.length ?? 0) === 0 && (
        <GettingStarted billing={billing} organizationName={organizationName} />
      )}
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('onSite.title')}</h1>
          {visits && (
            <p className="text-lg text-ink-muted" role="status">
              {t('onSite.count', { n: visits.length })}
              {updatedAt && (
                <span className="text-sm">
                  {' '}
                  · {t('onSite.updated', { time: formatTime(language, updatedAt.toISOString()) })}
                </span>
              )}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-2 print:hidden">
          <Link
            href="/roll-call"
            className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) bg-danger px-4 text-sm font-semibold text-white hover:brightness-110"
          >
            {t('rollCall.start')}
          </Link>
          <button
            type="button"
            onClick={() => {
              window.print();
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface"
          >
            {t('onSite.print')}
          </button>
        </div>
      </div>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {visits?.length === 0 && <p className="text-lg text-ink-muted">{t('onSite.empty')}</p>}
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {visits?.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <Link href={`/visits/${v.id}`} className="min-w-0 hover:underline">
              <p className="text-lg font-semibold">{v.visitorName}</p>
              <p className="text-sm text-ink-muted">
                {[
                  localize(v.visitorTypeName, language),
                  v.company,
                  v.hostName && `${t('visit.host')}: ${v.hostName}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <p className="text-sm text-ink-muted">
                {t('onSite.since', { time: formatTime(language, v.signedInAt) })}
              </p>
              {documentFlags(t, v.documents).length > 0 && (
                <p className="text-sm font-semibold text-danger">
                  {documentFlags(t, v.documents).join(' · ')}
                </p>
              )}
            </Link>
            <div className="flex gap-2 print:hidden">
              {confirming === v.id ? (
                <>
                  <button
                    type="button"
                    onClick={() => void signOut(v.id)}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) bg-danger px-4 text-sm font-semibold text-white"
                  >
                    {t('onSite.confirmSignOut', { name: v.visitorName })}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(null);
                    }}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
                  >
                    {t('pass.cancel')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirming(v.id);
                  }}
                  aria-label={`${t('onSite.signOut')}: ${v.visitorName}`}
                  className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface"
                >
                  {t('onSite.signOut')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
