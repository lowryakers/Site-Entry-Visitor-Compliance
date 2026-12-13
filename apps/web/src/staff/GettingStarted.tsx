// What a new site needs to go live, on the first screen after sign-up: no
// menus to find. Shown to owners and admins until the first visitor signs in.
import type { BillingState, EntryPointInfo } from '@app/shared';
import { TRIAL_DAYS } from '@app/shared/plans';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import { LogoControl, useBranding } from './setup/BrandingSection.tsx';

function Step({
  n,
  total,
  done,
  children,
}: {
  n: number;
  total: number;
  done: boolean;
  children: ReactNode;
}) {
  const { t } = useStaffI18n();
  return (
    <li className="flex gap-3">
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
          done ? 'bg-accent text-accent-ink' : 'border-2 border-accent text-accent'
        }`}
      >
        <span aria-hidden>{done ? '✓' : n}</span>
        <span className="sr-only">
          {t('start.stepOf', { n, total })}
          {done ? `, ${t('start.done')}` : ''}
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}

// Only the next step's action is filled; the rest are outlined (one primary at a time).
const actionClass = (primary: boolean) =>
  `flex min-h-(--spacing-touch) items-center justify-center self-start rounded-(--radius-control) px-5 font-semibold ${
    primary
      ? 'bg-accent text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]'
      : 'border border-line bg-paper text-ink hover:bg-surface active:bg-line'
  }`;

export function GettingStarted({
  billing,
  organizationName,
  isOwner,
  billingFailed = false,
  onLoaded,
}: {
  billing: BillingState | null;
  /** Billing could not load: count it as in, so the page is not waited on forever. */
  billingFailed?: boolean;
  organizationName: string;
  /** Only an owner can start the trial (decision 0022). */
  isOwner: boolean;
  /** Called once everything the panel shows has loaded, so the page knows its height. */
  onLoaded?: () => void;
}) {
  const { t } = useStaffI18n();
  const [point, setPoint] = useState<EntryPointInfo | null>(null);
  const [pointIn, setPointIn] = useState(false);
  const [branding, setBranding] = useBranding();

  useEffect(() => {
    api.entryPoints().then(
      (points) => {
        setPoint(points.find((p) => p.url) ?? null);
        setPointIn(true);
      },
      () => {
        setPoint(null);
        setPointIn(true);
      },
    );
  }, []);
  const loaded = pointIn && branding !== null && (billing !== null || billingFailed);
  useEffect(() => {
    if (loaded) onLoaded?.();
  }, [loaded, onLoaded]);

  // In the order that works: the QR code only works once the trial has
  // started, so the trial comes first, then the poster, then a test.
  const billingOn = billing?.enabled === true;
  const trialDone = !billingOn || billing.qrActive;
  // Only a site's first subscription has a trial: a lapsed site chooses a plan.
  const lapsed = billingOn && !billing.trialAvailable;
  type Item = { key: string; done: boolean; render: (primary: boolean) => ReactNode };
  const items: Item[] = [
    ...(billingOn
      ? [
          {
            key: 'trial',
            done: trialDone,
            render: (primary: boolean) => (
              <>
                <p>{lapsed ? t('billing.lapsed') : t('start.trial', { days: TRIAL_DAYS })}</p>
                {!trialDone &&
                  (isOwner ? (
                    <Link href="/billing" className={actionClass(primary)}>
                      {t(lapsed ? 'billing.lapsedAction' : 'start.trialAction')}
                    </Link>
                  ) : (
                    <Notice tone="setup">{t(lapsed ? 'billing.askOwner' : 'qr.askOwner')}</Notice>
                  ))}
              </>
            ),
          },
        ]
      : []),
    ...(point
      ? [
          {
            key: 'poster',
            done: false,
            render: (primary: boolean) => (
              <>
                <p>{t('start.poster')}</p>
                <Link href={`/qr/${point.id}/poster`} className={actionClass(primary)}>
                  {t('start.posterAction')}
                </Link>
              </>
            ),
          },
        ]
      : []),
    { key: 'test', done: false, render: () => <p>{t('start.test')}</p> },
  ];
  const next = items.findIndex((item) => !item.done);

  return (
    <section
      aria-labelledby="start-title"
      className="flex flex-col gap-4 rounded-(--radius-card) border border-accent/40 bg-paper p-4 shadow-xs sm:p-6 print:hidden"
    >
      <div>
        <h2 id="start-title" className="text-2xl">
          {t('start.title')}
        </h2>
        <p className="text-ink-muted">{t('start.intro')}</p>
      </div>
      <ol className="flex flex-col gap-5">
        {items.map((item, i) => (
          <Step key={item.key} n={i + 1} total={items.length} done={item.done}>
            {item.render(i === next)}
          </Step>
        ))}
      </ol>
      {/* Beside the steps, not one of them: the sign-in as visitors see it,
          before the trial makes the QR code live (decision 0057). */}
      {point && (
        <div className="border-t border-accent/20 pt-4">
          <p className="pb-2 text-sm text-ink-muted">{t('preview.intro')}</p>
          <Link href={`/preview/${point.id}`} className={actionClass(false)}>
            {t('preview.link')}
          </Link>
        </div>
      )}
      <div className="border-t border-accent/20 pt-4">
        <p className="pb-2 text-sm text-ink-muted">{t('start.logo')}</p>
        <LogoControl
          branding={branding}
          onChange={setBranding}
          organizationName={organizationName}
          compact
        />
      </div>
      {/* Optional, beside the steps and not one of them (decision 0031): the
          ten-minute setup never opens it. */}
      <div className="border-t border-accent/20 pt-4">
        <p className="pb-2 text-sm text-ink-muted">{t('start.procedure')}</p>
        <Link href="/setup/procedure" className={actionClass(false)}>
          {t('start.procedureAction')}
        </Link>
      </div>
    </section>
  );
}
