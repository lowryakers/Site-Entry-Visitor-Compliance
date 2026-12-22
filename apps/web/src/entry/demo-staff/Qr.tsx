// The QR code, as staff/QrPage.tsx lays it out, for a made-up link that is no
// real site's entry link. Copy link copies it when the browser allows; Print
// poster shows the poster here; the two sign-in buttons go to the demo's own
// Sign-in tab rather than leaving the demo.
import { useState } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import { QrCode } from '../../ui/QrCode.tsx';
import type { StaffGo } from './StaffSample.tsx';
import { Badge, CARD, OUTLINE, PRIMARY, PageTitle, useSampleNote } from './parts.tsx';

/** Made up, on a domain that never resolves (RFC 2606). */
export const SAMPLE_LINK = 'https://example.invalid/e/sample-foods-plant';

export function Qr({ site, go }: { site: string; go: StaffGo }) {
  const { t, language } = useDemoI18n();
  const [copied, setCopied] = useState(false);
  const [poster, setPoster] = useState(false);
  const copy = useSampleNote();
  const tablet = useSampleNote();
  const place = `${site} · ${t('demoStaff.x.mainEntrance')}`;
  return (
    <>
      <PageTitle title={t('demoStaff.qr.title')}>
        <p className="text-ink-muted">{t('demoStaff.qr.body')}</p>
      </PageTitle>
      <p role="status">
        <Badge>● {t('demoStaff.qr.live')}</Badge>
      </p>
      <section aria-labelledby="demo-qr-place" className={CARD}>
        <h2 id="demo-qr-place" className="text-xl [overflow-wrap:anywhere]">
          {place}
        </h2>
        <QrCode
          text={SAMPLE_LINK}
          label={t('demoStaff.qr.imageLabel', { place })}
          className="w-48 rounded-(--radius-control) border border-line bg-paper p-2"
        />
        <code className="rounded-(--radius-control) bg-surface p-3 text-sm break-all">
          {SAMPLE_LINK}
        </code>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              const done = () => {
                setCopied(true);
                copy.show('');
              };
              const failed = () => {
                setCopied(false);
                copy.show(t('demoStaff.x.copyNote'));
              };
              try {
                navigator.clipboard.writeText(SAMPLE_LINK).then(done, failed);
              } catch {
                failed();
              }
            }}
            className={PRIMARY}
          >
            {copied ? t('demoStaff.qr.copied') : t('demoStaff.qr.copy')}
          </button>
          <button
            type="button"
            aria-expanded={poster}
            aria-controls="demo-poster"
            onClick={() => {
              setPoster(!poster);
            }}
            className={OUTLINE}
          >
            {t('demoStaff.poster.print')}
          </button>
          <button
            type="button"
            onClick={() => {
              go('visitor');
            }}
            className={OUTLINE}
          >
            {t('demoStaff.qr.open')}
          </button>
          <button
            type="button"
            onClick={() => {
              go('visitor');
            }}
            className={OUTLINE}
          >
            {t('demoStaff.preview.link')}
          </button>
        </div>
        {copy.line}
        {poster && (
          <div
            id="demo-poster"
            data-testid="demo-poster"
            className="flex flex-col gap-3 rounded-(--radius-control) border border-line bg-surface p-3"
          >
            <h3 className="text-base font-semibold">{t('demoStaff.x.posterTitle')}</h3>
            <p className="text-sm text-ink-muted">{t('demoStaff.x.posterNote')}</p>
            <div className="flex flex-col items-center gap-3 rounded-(--radius-control) border border-line bg-paper p-4 text-center sm:p-6">
              <p className="text-sm font-medium text-ink-muted [overflow-wrap:anywhere]">{site}</p>
              <p className="font-display text-3xl font-semibold">
                {t('demoStaff.poster.headline')}
              </p>
              <p className="text-lg" lang={language === 'en' ? 'es' : 'en'}>
                {t('demoStaff.poster.headlineOther')}
              </p>
              <QrCode
                text={SAMPLE_LINK}
                label={t('demoStaff.qr.imageLabel', { place })}
                className="w-40"
              />
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-left text-sm">
                <li>{t('demoStaff.poster.step1')}</li>
                <li>{t('demoStaff.poster.step2')}</li>
                <li>{t('demoStaff.poster.step3')}</li>
              </ol>
              <p className="text-sm break-all">
                {t('demoStaff.poster.orVisit')} {SAMPLE_LINK}
              </p>
            </div>
          </div>
        )}
      </section>
      <section aria-labelledby="demo-tablet-title" className={CARD}>
        <h2 id="demo-tablet-title" className="text-xl">
          {t('demoStaff.tablet.title')}
        </h2>
        <p className="text-ink-muted">{t('demoStaff.tablet.body')}</p>
        <button
          type="button"
          onClick={() => {
            tablet.show(t('demoStaff.x.tabletNote'));
          }}
          className={`${OUTLINE} self-start`}
        >
          {t('demoStaff.tablet.create')}
        </button>
        {tablet.line}
      </section>
    </>
  );
}
