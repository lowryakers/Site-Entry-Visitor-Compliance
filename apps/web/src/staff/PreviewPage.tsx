// An owner or admin walking through their own visitor sign-in (decision 0057):
// the real visitor screens with the site's real types, questions, agreements
// and look, under a banner, ending on a pass marked as a preview. Reached from
// "Your site is ready" and the QR page, so a site can see what its visitors
// see before the trial starts. The site saves nothing; this phone keeps nothing.
import type {
  EntryConfig,
  PreviewSignInRequest,
  PreviewSignInResponse,
  ScreeningRequest,
  ScreeningResponse,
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
export function PreviewBanner({
  text,
  exit,
}: {
  text: string;
  /** Where "close" goes, and what it says. */
  exit: { href: string; label: string };
}) {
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
      <p>{text}</p>
      <Link
        href={exit.href}
        // A 44px target that takes the 24px row it always took: the banner's
        // height, and everything under it, stay where they were. Its focus
        // ring is drawn inside it, in the banner's own text colour, so it is
        // never cut off at the top of the screen or lost on the dark bar.
        className="-mx-1.5 -my-2.5 inline-flex min-h-11 items-center px-1.5 font-semibold underline underline-offset-4 focus-visible:-outline-offset-4 focus-visible:outline-current"
      >
        {exit.label}
      </Link>
    </div>
  );
}

/** The pass the visitor would get, marked as a preview, and what was not saved. */
export function PreviewPass({
  pass,
  again,
  exit,
  end,
}: {
  pass: VisitPass;
  again: () => void;
  exit: { href: string; label: string };
  /** What the preview did not save, under the pass. */
  end: string;
}) {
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
            href={exit.href}
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-line bg-paper px-5 text-base font-semibold text-ink hover:bg-surface"
          >
            {exit.label}
          </Link>
        </>
      }
    >
      <PassCard pass={pass} now={now} mark={t('preview.passMark')} />
      <p className="text-ink-muted">{t('pass.keep')}</p>
      <Notice tone="info">
        <p>{end}</p>
      </Notice>
    </Screen>
  );
}

export function PreviewPage({ entryPointId }: { entryPointId: string }) {
  const { t } = useStaffI18n();
  // Stable, so the screens load the site's setup once, not on every render.
  const load = useCallback(() => call<EntryConfig>('GET', path(entryPointId)), [entryPointId]);
  const exit = { href: '/', label: t('preview.exit') };
  return (
    <EntryPage
      entryToken={entryPointId}
      preview={{
        load,
        signIn: (request: PreviewSignInRequest) =>
          call<PreviewSignInResponse>('POST', `${path(entryPointId)}/visits`, request),
        screening: (request: ScreeningRequest) =>
          call<ScreeningResponse>('POST', `${path(entryPointId)}/screening`, request),
        banner: <PreviewBanner text={t('preview.banner')} exit={exit} />,
        documentNote: t('preview.document'),
        pass: (pass, again) => (
          <PreviewPass pass={pass} again={again} exit={exit} end={t('preview.passEnd')} />
        ),
      }}
    />
  );
}
