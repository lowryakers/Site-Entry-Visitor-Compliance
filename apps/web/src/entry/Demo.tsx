// The live demo's own pieces (decision 0049): the banner on every demo screen,
// the pass's ending, and keeping the demo out of search results.
import { COMPANY } from '@app/shared/legal';
import { useEffect } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { onDemand } from '../ui/on-demand.tsx';
import { retryableImport } from '../ui/retryable-import.ts';

// The demo's tabs (decision 0102): around its check-in, on the demo only, so a
// real site's first download never carries them.
const importTabs = retryableImport(() => import('./DemoTabs.tsx'), '__chunk:DemoTabs__');
export const DemoTabs = onDemand(() => importTabs().then((m) => m.DemoTabs)).Component;

/**
 * Above every demo screen: the way back to Entrisa's site, then the line saying
 * this is the demo (announced once, not on every step). The link sits outside
 * the status so the status says only that. On a phone the link has its own row,
 * as the Spanish line already takes two; from a tablet up, one row, the line
 * centered between the link and an invisible copy of it.
 */
export function DemoBanner() {
  const { t } = useI18n();
  const back = (
    <>
      <span aria-hidden="true">←</span>
      {t('demo.backHome')}
    </>
  );
  // The box the link and its stand-in share, so the line stays centered.
  const box =
    'min-h-(--spacing-touch) items-center gap-1.5 px-3 text-sm font-semibold whitespace-nowrap';
  return (
    <div className="top-0 z-20 grid sm:sticky grid-cols-1 items-center bg-ink pt-[max(0.375rem,env(safe-area-inset-top))] pr-[max(0.5rem,env(safe-area-inset-right))] pb-0 pl-[max(0.5rem,env(safe-area-inset-left))] text-paper sm:grid-cols-[1fr_auto_1fr] sm:pb-1.5">
      <a
        href={COMPANY.website}
        className={`${box} inline-flex justify-self-start rounded-(--radius-control) text-paper underline underline-offset-4 outline-paper focus-visible:outline-3 focus-visible:outline-offset-2`}
      >
        {back}
      </a>
      <p role="status" className="px-2 py-1.5 text-center text-sm font-medium">
        {t('demo.banner')}
      </p>
      <span aria-hidden="true" className={`${box} invisible hidden sm:inline-flex`}>
        {back}
      </span>
    </div>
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
