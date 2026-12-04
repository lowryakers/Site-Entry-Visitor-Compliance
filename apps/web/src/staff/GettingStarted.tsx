// What a new site needs to go live, on the first screen after sign-up: no
// menus to find. Shown to owners and admins until the first visitor signs in.
import type { BillingState, EntryPointInfo } from '@app/shared';
import { TRIAL_DAYS } from '@app/shared/plans';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { BrandingSection } from './setup/BrandingSection.tsx';

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-ink"
      >
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}

const actionClass =
  'flex min-h-(--spacing-touch) items-center justify-center self-start rounded-(--radius-control) bg-accent px-5 font-semibold text-accent-ink';

export function GettingStarted({
  billing,
  organizationName,
}: {
  billing: BillingState | null;
  organizationName: string;
}) {
  const { t } = useStaffI18n();
  const [point, setPoint] = useState<EntryPointInfo | null>(null);

  useEffect(() => {
    api.entryPoints().then(
      (points) => {
        setPoint(points.find((p) => p.url) ?? null);
      },
      () => {
        setPoint(null);
      },
    );
  }, []);

  const needsTrial = billing?.enabled === true && !billing.qrActive;
  // Only the steps this site still needs, numbered in order.
  const steps: ReactNode[] = [
    point && (
      <>
        <p>{t('start.poster')}</p>
        <Link href={`/qr/${point.id}/poster`} className={actionClass}>
          {t('start.posterAction')}
        </Link>
      </>
    ),
    needsTrial && (
      <>
        <p>{t('start.trial', { days: TRIAL_DAYS })}</p>
        <Link href="/billing" className={actionClass}>
          {t('start.trialAction')}
        </Link>
      </>
    ),
    <p>{t('start.test')}</p>,
  ].filter(Boolean);

  return (
    <section
      aria-labelledby="start-title"
      className="flex flex-col gap-4 rounded-2xl border border-accent/40 bg-accent/5 p-5 print:hidden"
    >
      <div>
        <h2 id="start-title" className="text-xl font-semibold">
          {t('start.title')}
        </h2>
        <p className="text-ink-muted">{t('start.intro')}</p>
      </div>
      <ol className="flex flex-col gap-5">
        {steps.map((content, i) => (
          <Step key={i} n={i + 1}>
            {content}
          </Step>
        ))}
      </ol>
      <div className="border-t border-accent/20 pt-4">
        <p className="pb-2 text-sm text-ink-muted">{t('start.logo')}</p>
        <BrandingSection organizationName={organizationName} compact />
      </div>
    </section>
  );
}
