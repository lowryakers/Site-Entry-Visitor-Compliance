import type { BillingState, EntryPointInfo } from '@app/shared';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import { QrCode } from './QrCode.tsx';

/** Live unless billing is on and the subscription does not allow sign-in (decision 0011). */
export function QrPage({ billing, canEdit }: { billing: BillingState | null; canEdit: boolean }) {
  const { t } = useStaffI18n();
  const [points, setPoints] = useState<EntryPointInfo[] | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    api.entryPoints().then(setPoints, () => {
      setPoints([]);
    });
  }, []);

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t('qr.title')}</h1>
      <p className="text-ink-muted">{t('qr.body')}</p>
      {billing?.enabled && !billing.qrActive ? (
        <Notice tone="warning">
          {t('qr.notLive')}{' '}
          {canEdit && (
            <Link href="/billing" className="font-semibold text-accent">
              {t('billing.qrOffAction')}
            </Link>
          )}
        </Notice>
      ) : (
        <p role="status" className="font-semibold text-accent">
          ● {t('qr.live')}
        </p>
      )}
      {points?.map((p) => (
        <section
          key={p.id}
          className="flex flex-col gap-3 rounded-(--radius-control) border border-line p-4"
        >
          <h2 className="font-semibold">
            {p.locationName} · {p.label}
          </h2>
          {p.url ? (
            <>
              <QrCode
                text={p.url}
                label={t('qr.imageLabel', { place: `${p.locationName} · ${p.label}` })}
                className="w-48 border border-line"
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
                  className="min-h-(--spacing-touch) rounded-(--radius-control) bg-accent px-4 text-sm font-semibold text-accent-ink"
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
              </div>
            </>
          ) : (
            <Notice>{t('qr.unavailable')}</Notice>
          )}
        </section>
      ))}
    </>
  );
}
