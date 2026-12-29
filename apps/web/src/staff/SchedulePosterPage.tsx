// A printable poster for the booking page (decision 0047): the same layout as
// the check-in poster, with the booking link's QR code.
import type { Branding, ScheduleSettings } from '@app/shared';
import { useEffect, useState } from 'react';
import { staffApi } from '../staff-api.ts';
import { schedulingApi } from '../scheduling-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { QrCode } from '../ui/QrCode.tsx';
import { Button } from '../ui/ui.tsx';

export function SchedulePosterPage({ organizationName }: { organizationName: string }) {
  const { t } = useStaffI18n();
  const [settings, setSettings] = useState<ScheduleSettings | null>(null);
  const [branding, setBranding] = useState<Branding | null>(null);
  useEffect(() => {
    void schedulingApi.scheduleSettings().then(setSettings);
    staffApi.branding().then(setBranding, () => {
      setBranding({
        logoUrl: null,
        brandColor: null,
        welcome: null,
        showEntrisaLink: true,
        fallback: null,
        fallbackPhone: null,
      });
    });
  }, []);
  if (!settings || !branding) return <p>{t('common.loading')}</p>;
  return (
    <>
      <div className="print:hidden sm:max-w-sm">
        <Button
          onClick={() => {
            window.print();
          }}
        >
          {t('schedulePoster.print')}
        </Button>
      </div>
      <article className="mx-auto flex w-full max-w-[8.5in] flex-col items-center gap-6 rounded-2xl border border-line p-8 text-center print:rounded-none print:border-0 print:p-0">
        {branding.logoUrl && (
          <img
            src={branding.logoUrl}
            alt={organizationName}
            className="h-16 max-w-64 object-contain"
          />
        )}
        <h1 className="text-4xl font-bold text-balance">{t('schedulePoster.title')}</h1>
        <QrCode
          text={settings.bookingUrl}
          label={t('schedulePoster.scan')}
          className="w-full max-w-[22rem]"
        />
        <p className="text-xl font-semibold">{t('schedulePoster.scan')}</p>
        <p className="text-sm break-all text-ink-muted">{settings.bookingUrl}</p>
      </article>
    </>
  );
}
