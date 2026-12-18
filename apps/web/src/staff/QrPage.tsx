import type { BillingState, EntryPointInfo } from '@app/shared';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { COMPANY } from '@app/shared/legal';
import { Notice } from '../ui/ui.tsx';
import { Badge, PageTitle } from './parts.tsx';
import { QrCode } from '../ui/QrCode.tsx';

const CARD =
  'flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6';

/** Live unless billing is on and the subscription does not allow sign-in (decision 0011). */
export function QrPage({
  billing,
  canEdit,
  kiosk = true,
  isOwner,
}: {
  billing: BillingState | null;
  canEdit: boolean;
  /** The tablet at the door is the first location's (decision 0097): shown to those who have it. */
  kiosk?: boolean;
  /** Only an owner can start the trial (decision 0022); everyone else is told who can. */
  isOwner: boolean;
}) {
  const { t } = useStaffI18n();
  const [points, setPoints] = useState<EntryPointInfo[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    staffApi.entryPoints().then(setPoints, () => {
      setPoints([]);
    });
  }, []);

  return (
    <>
      <PageTitle title={t('qr.title')}>
        <p className="text-ink-muted">{t('qr.body')}</p>
      </PageTitle>
      {billing?.enabled && !billing.qrActive ? (
        // Something still to do, not an error: calm amber, and the one next step.
        <Notice tone="setup">
          {isOwner ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>{t(billing.trialAvailable ? 'qr.notLive' : 'billing.lapsed')}</p>
              <Link
                href="/billing"
                className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) bg-accent px-4 font-semibold text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]"
              >
                {t(billing.trialAvailable ? 'billing.qrOffAction' : 'billing.lapsedAction')}
              </Link>
            </div>
          ) : billing.trialAvailable ? (
            <p>{t('qr.askOwner')}</p>
          ) : (
            // A lapsed site is never told to start a trial (only the first subscription has one).
            <p>
              {t('billing.lapsed')} {t('billing.askOwner')}
            </p>
          )}
        </Notice>
      ) : (
        <p role="status">
          <Badge>● {t('qr.live')}</Badge>
        </p>
      )}
      {points?.filter((p) => p.kind === 'qr').length === 0 && (
        <Notice tone="warning">{t('qr.none', { email: COMPANY.email })}</Notice>
      )}
      {points
        ?.filter((p) => p.kind === 'qr')
        .map((p) => (
          <section key={p.id} className={CARD}>
            <h2 className="text-xl">
              {p.locationName} · {p.label}
            </h2>
            {p.url ? (
              <>
                <QrCode
                  text={p.url}
                  label={t('qr.imageLabel', { place: `${p.locationName} · ${p.label}` })}
                  className="w-48 rounded-(--radius-control) border border-line bg-paper p-2"
                />
                <code className="rounded-(--radius-control) bg-surface p-3 text-sm break-all">
                  {p.url}
                </code>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!p.url) return;
                      void navigator.clipboard.writeText(p.url).then(() => {
                        setCopied(p.id);
                      });
                    }}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]"
                  >
                    {copied === p.id ? t('qr.copied') : t('qr.copy')}
                  </button>
                  <Link
                    href={`/qr/${p.id}/poster`}
                    className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
                  >
                    {t('poster.print')}
                  </Link>
                  <a
                    href={p.url}
                    className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
                  >
                    {t('qr.open')}
                  </a>
                  {/* Works before the trial too; nothing is saved (decision 0057). */}
                  {canEdit && (
                    <Link
                      href={`/preview/${p.id}`}
                      className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
                    >
                      {t('preview.link')}
                    </Link>
                  )}
                </div>
              </>
            ) : (
              <Notice>{t('qr.unavailable')}</Notice>
            )}
          </section>
        ))}
      {points && kiosk && (
        <TabletCard
          point={points.find((p) => p.kind === 'kiosk' && p.url) ?? null}
          canCreate={canEdit}
          onCreated={setPoints}
        />
      )}
    </>
  );
}

/**
 * The tablet at the door: a link that resets after every visitor and never
 * keeps anyone's pass (decision 0012's kiosk). Created on first use.
 */
function TabletCard({
  point,
  canCreate,
  onCreated,
}: {
  point: EntryPointInfo | null;
  canCreate: boolean;
  onCreated: (points: EntryPointInfo[]) => void;
}) {
  const { t } = useStaffI18n();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <section aria-labelledby="tablet-title" className={CARD}>
      <h2 id="tablet-title" className="text-xl">
        {t('tablet.title')}
      </h2>
      <p className="text-ink-muted">{t('tablet.body')}</p>
      {point?.url ? (
        <>
          <label htmlFor="tablet-link" className="text-sm font-medium">
            {t('tablet.link')}
          </label>
          <input
            id="tablet-link"
            readOnly
            value={point.url}
            onFocus={(e) => {
              e.target.select();
            }}
            className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-surface px-3 text-sm"
          />
          <button
            type="button"
            onClick={() => {
              if (!point.url) return;
              void navigator.clipboard.writeText(point.url).then(() => {
                setCopied(true);
              });
            }}
            className="min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface active:bg-line"
          >
            {copied ? t('qr.copied') : t('qr.copy')}
          </button>
        </>
      ) : canCreate ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            staffApi.createKioskLink().then(onCreated, () => {
              setFailed(true);
              setBusy(false);
            });
          }}
          className="min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface active:bg-line"
        >
          {t('tablet.create')}
        </button>
      ) : (
        <p className="text-sm text-ink-muted">{t('tablet.askOwner')}</p>
      )}
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
    </section>
  );
}
