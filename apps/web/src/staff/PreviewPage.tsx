// An owner or admin walking through their own visitor sign-in (decision 0057):
// the real visitor screens with the site's real types, questions, agreements
// and look, under a banner, ending on a pass marked as a preview. Reached from
// "Your site is ready" and the QR page, so a site can see what its visitors
// see before the trial starts. The site saves nothing; this phone keeps nothing.
import type {
  EntryConfig,
  PreviewSignInRequest,
  PreviewSignInResponse,
  VisitPass,
} from '@app/shared';
import { useCallback, useEffect, useRef } from 'react';
import { Link } from 'wouter';
import { call } from '../api.ts';
import { EntryPage } from '../entry/EntryPage.tsx';
import { PassCard, useNow } from '../entry/PassPage.tsx';
import { siteLabel } from '../entry/site-label.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice, Screen } from '../ui/ui.tsx';

const path = (entryPointId: string) => `/api/staff/preview/${encodeURIComponent(entryPointId)}`;

/** Above every preview screen; announced once, not on every step. */
function PreviewBanner() {
  const { t } = useStaffI18n();
  const bar = useRef<HTMLDivElement>(null);
  // It stays on top while the page scrolls, so whatever takes the keyboard's
  // focus is scrolled clear of it, never under it (WCAG 2.4.11).
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const fit = () => {
      root.style.scrollPaddingTop = `${el.offsetHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.scrollPaddingTop = '';
    };
  }, []);
  return (
    <div
      ref={bar}
      role="status"
      className="sticky top-0 z-20 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-ink px-4 py-2 text-center text-sm font-medium text-paper"
    >
      <p>{t('preview.banner')}</p>
      <Link
        href="/"
        className="inline-flex min-h-6 items-center font-semibold underline underline-offset-4"
      >
        {t('preview.exit')}
      </Link>
    </div>
  );
}

/** The pass the visitor would get, marked as a preview, and what was not saved. */
function PreviewPass({ pass, again }: { pass: VisitPass; again: () => void }) {
  const { t } = useStaffI18n();
  const now = useNow();
  return (
    <Screen
      eyebrow={siteLabel(pass)}
      title={t('pass.title')}
      footer={
        <>
          <Button onClick={again}>{t('preview.again')}</Button>
          <Link
            href="/"
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-line bg-paper px-5 text-base font-semibold text-ink hover:bg-surface"
          >
            {t('preview.exit')}
          </Link>
        </>
      }
    >
      <PassCard pass={pass} now={now} mark={t('preview.passMark')} />
      <p className="text-ink-muted">{t('pass.keep')}</p>
      <Notice tone="info">
        <p>{t('preview.passEnd')}</p>
      </Notice>
    </Screen>
  );
}

export function PreviewPage({ entryPointId }: { entryPointId: string }) {
  const { t } = useStaffI18n();
  // Stable, so the screens load the site's setup once, not on every render.
  const load = useCallback(() => call<EntryConfig>('GET', path(entryPointId)), [entryPointId]);
  return (
    <EntryPage
      entryToken={entryPointId}
      preview={{
        load,
        signIn: (request: PreviewSignInRequest) =>
          call<PreviewSignInResponse>('POST', `${path(entryPointId)}/visits`, request),
        banner: <PreviewBanner />,
        documentNote: t('preview.document'),
        pass: (pass, again) => <PreviewPass pass={pass} again={again} />,
      }}
    />
  );
}
