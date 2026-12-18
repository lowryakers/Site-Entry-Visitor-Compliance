// The site's logo (upload, preview, remove), and in Setup its own color and
// welcome line for the visitor check-in.
import type { Branding } from '@app/shared';
import { useEffect, useId, useState } from 'react';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { SmallButton } from './fields.tsx';
import { SiteLookSection } from './SiteLookSection.tsx';
import { failureReason } from './SetupPage.tsx';

const ACCEPTED = 'image/png,image/jpeg,image/webp';

/** The site's branding, loaded once for whichever screen shows the logo. */
export function useBranding() {
  const [branding, setBranding] = useState<Branding | null>(null);
  useEffect(() => {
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
  return [branding, setBranding] as const;
}

/**
 * The logo: preview, choose, remove, and what went wrong. One control for
 * Setup and the first-run checklist, so both say and do the same; the
 * checklist's is only smaller.
 */
export function LogoControl({
  branding,
  onChange,
  organizationName,
  compact = false,
}: {
  branding: Branding | null;
  onChange: (b: Branding) => void;
  organizationName: string;
  compact?: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<Branding>) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await work());
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {branding?.logoUrl ? (
        <img
          src={branding.logoUrl}
          alt={t('branding.alt', { name: organizationName })}
          className={`${compact ? 'h-14 max-w-44' : 'h-20 max-w-60'} self-start rounded-(--radius-control) border border-line bg-paper object-contain p-2`}
        />
      ) : (
        <p className="text-sm text-ink-muted">{t('branding.none')}</p>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={id}
          className="flex min-h-(--spacing-touch) cursor-pointer items-center rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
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
              if (file) void run(() => staffApi.uploadLogo(file));
            }}
          />
        </label>
        {branding?.logoUrl && (
          <SmallButton disabled={busy} onClick={() => void run(() => staffApi.removeLogo())}>
            {t('branding.remove')}
          </SmallButton>
        )}
      </div>
    </div>
  );
}

/** Setup's "your site look": the logo, then the site's color and welcome line. */
export function BrandingSection({
  organizationName,
  onLoaded,
}: {
  organizationName: string;
  /** Called once the look has loaded (or failed to), so the page knows its height. */
  onLoaded?: () => void;
}) {
  const { t } = useStaffI18n();
  const [branding, setBranding] = useBranding();
  const loaded = branding !== null;
  useEffect(() => {
    if (loaded) onLoaded?.();
  }, [loaded, onLoaded]);
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t('branding.title')}</h3>
      <p className="text-sm text-ink-muted">{t('branding.hint')}</p>
      <LogoControl branding={branding} onChange={setBranding} organizationName={organizationName} />
      {branding && (
        <SiteLookSection branding={branding} onSaved={setBranding} siteName={organizationName} />
      )}
    </div>
  );
}
