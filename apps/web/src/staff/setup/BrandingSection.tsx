// The site's logo (upload, preview, remove), and in Setup its own color and
// welcome line for the visitor check-in.
import type { Branding } from '@app/shared';
import { useEffect, useId, useState } from 'react';
import { api } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { SmallButton } from './fields.tsx';
import { SiteLookSection } from './SiteLookSection.tsx';
import { failureReason } from './SetupPage.tsx';

const ACCEPTED = 'image/png,image/jpeg,image/webp';

export function BrandingSection({
  organizationName,
  compact = false,
}: {
  organizationName: string;
  /** Inside another panel: no heading or explanation of its own. */
  compact?: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [branding, setBranding] = useState<Branding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.branding().then(setBranding, () => {
      setBranding({ logoUrl: null, brandColor: null, welcome: null });
    });
  }, []);

  const run = async (work: () => Promise<Branding>) => {
    setBusy(true);
    setError(null);
    try {
      setBranding(await work());
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3">
      {!compact && (
        <>
          <h2 className="text-lg font-semibold">{t('branding.title')}</h2>
          <p className="text-ink-muted">{t('branding.hint')}</p>
        </>
      )}
      {branding?.logoUrl ? (
        <img
          src={branding.logoUrl}
          alt={t('branding.alt', { name: organizationName })}
          className="h-20 max-w-60 self-start rounded-(--radius-control) border border-line bg-paper object-contain p-2"
        />
      ) : (
        <p className="text-sm text-ink-muted">{t('branding.none')}</p>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={id}
          className="flex min-h-(--spacing-touch) cursor-pointer items-center rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface has-focus-visible:ring-2 has-focus-visible:ring-accent/40"
        >
          {t('branding.choose')}
          <input
            id={id}
            type="file"
            accept={ACCEPTED}
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void run(() => api.uploadLogo(file));
            }}
          />
        </label>
        {branding?.logoUrl && (
          <SmallButton disabled={busy} onClick={() => void run(() => api.removeLogo())}>
            {t('branding.remove')}
          </SmallButton>
        )}
      </div>
      {/* The first-run checklist shows the logo only; Setup has the rest. */}
      {!compact && branding && (
        <SiteLookSection branding={branding} onSaved={setBranding} siteName={organizationName} />
      )}
    </section>
  );
}
