// A printable poster for one QR code: the site's logo, a bilingual headline,
// the code itself, three steps, and the link written out as a fallback.
// Letter-size print; everything but the poster is hidden when printing.
import type { Branding, EntryPointInfo } from '@app/shared';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { EntrisaLogo } from '../ui/EntrisaLogo.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { QrCode } from '../ui/QrCode.tsx';

export function PosterPage({
  entryPointId,
  organizationName,
}: {
  entryPointId: string;
  organizationName: string;
}) {
  const { t, language } = useStaffI18n();
  // The headline's second line is in the other language, and marked as such.
  const otherLanguage = language === 'en' ? 'es' : 'en';
  const [point, setPoint] = useState<EntryPointInfo | null | undefined>(undefined);
  const [branding, setBranding] = useState<Branding | null>(null);

  useEffect(() => {
    api.entryPoints().then(
      (points) => {
        setPoint(points.find((p) => p.id === entryPointId) ?? null);
      },
      () => {
        setPoint(null);
      },
    );
    api.branding().then(setBranding, () => {
      setBranding({
        logoUrl: null,
        brandColor: null,
        welcome: null,
        showEntrisaLink: true,
        fallback: null,
        fallbackPhone: null,
      });
    });
  }, [entryPointId]);

  if (point === undefined || !branding) return <p>{t('common.loading')}</p>;
  if (!point?.url) return <Notice tone="warning">{t('qr.unavailable')}</Notice>;

  return (
    <>
      <div className="print:hidden">
        <Button
          onClick={() => {
            window.print();
          }}
        >
          {t('poster.print')}
        </Button>
      </div>
      <article
        aria-label={t('poster.open')}
        className="mx-auto flex w-full max-w-[8.5in] flex-col items-center gap-6 overflow-hidden rounded-2xl border border-line p-8 text-center print:rounded-none print:border-0 print:p-0"
      >
        {/* The site's own color: a strip across the top, decorative only. Kept
            when printing, which otherwise drops background colors. */}
        {branding.brandColor && (
          <div
            aria-hidden
            data-brand-strip
            style={{
              backgroundColor: branding.brandColor,
              printColorAdjust: 'exact',
              WebkitPrintColorAdjust: 'exact',
            }}
            className="-mx-8 -mt-8 h-[0.15in] self-stretch print:mx-0 print:mt-0"
          />
        )}
        {branding.logoUrl && (
          <img
            src={branding.logoUrl}
            alt={t('branding.alt', { name: organizationName })}
            className="h-24 max-w-80 object-contain"
          />
        )}
        <div>
          <h1 className="font-sans text-5xl font-bold tracking-tight">{t('poster.headline')}</h1>
          <p className="text-3xl font-semibold text-ink-muted" lang={otherLanguage}>
            {t('poster.headlineOther')}
          </p>
        </div>
        <QrCode
          text={point.url}
          label={`${t('poster.headline')}: ${organizationName}, ${point.locationName}`}
        />
        <ol className="flex max-w-xl list-decimal flex-col gap-2 pl-6 text-left text-xl">
          <li>{t('poster.step1')}</li>
          <li>{t('poster.step2')}</li>
          <li>{t('poster.step3')}</li>
        </ol>
        <p className="max-w-xl text-lg text-ink-muted" lang={otherLanguage}>
          {t('poster.otherLanguage')}
        </p>
        <p className="text-base">
          <span className="font-semibold">
            {organizationName} · {point.locationName}
          </span>
          <br />
          <span className="text-ink-muted">
            {t('poster.orVisit')} <span className="break-all">{point.url}</span>
          </span>
        </p>
        {/* Small, last, and printed: the site's own logo leads the poster. */}
        <EntrisaLogo variant="mark-light" height={22} />
      </article>
    </>
  );
}
