// The live demo's own pieces (decision 0049): the banner on every demo screen,
// the pass's ending, and keeping the demo out of search results.
import { useEffect } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { onDemand } from '../ui/on-demand.tsx';
import { retryableImport } from '../ui/retryable-import.ts';

// The demo's tabs (decision 0097): around its check-in, on the demo only, so a
// real site's first download never carries them.
const importTabs = retryableImport(() => import('./DemoTabs.tsx'), '__chunk:DemoTabs__');
export const DemoTabs = onDemand(() => importTabs().then((m) => m.DemoTabs)).Component;

/** Shown once above the demo's screens; announced once, not on every step. */
export function DemoBanner() {
  const { t } = useI18n();
  return (
    <p
      role="status"
      className="sticky top-0 z-20 bg-ink px-4 py-2 text-center text-sm font-medium text-paper"
    >
      {t('demo.banner')}
    </p>
  );
}

/** The demo pass's last word: what this was, and where to go next. */
export function DemoPassEnd() {
  const { t } = useI18n();
  return (
    <section aria-labelledby="demo-end" className="flex flex-col gap-3 border-t border-line pt-4">
      <h2 id="demo-end" className="text-xl font-semibold">
        {t('demo.passTitle')}
      </h2>
      <a
        href="/signup"
        className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) bg-accent px-5 text-base font-semibold text-accent-ink hover:bg-accent-strong"
      >
        {t('demo.startTrial')}
      </a>
      <a
        href="https://entrisa.com"
        className="flex min-h-(--spacing-touch) items-center justify-center font-semibold text-ink underline underline-offset-4"
      >
        {t('demo.backHome')}
      </a>
    </section>
  );
}

/** Demo pages are never indexed. */
export function useNoIndex(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.append(meta);
    return () => {
      meta.remove();
    };
  }, [on]);
}
