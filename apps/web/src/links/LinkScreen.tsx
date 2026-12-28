// The frame of the pages Entrisa itself shows to people outside a site: the
// auditor's page, a contractor's certificate link, and a link that no longer
// works (decision 0129). The public site's warm page with the Entrisa logo at
// the top, a Bricolage title, then the page's cards, on one spacing scale.
//
// A site's own visitor-facing pages (the booking and invite pages) keep the
// visitor check-in's frame, Screen in ui.tsx: the site's logo and colour lead
// there, and the site's owner decides whether Entrisa is named (decision 0055).
//
// Its own file in the links chunk, so the visitor check-in never downloads it.
import { useEffect, type ReactNode } from 'react';
import { EntrisaLogo } from '../ui/EntrisaLogo.tsx';
import { LanguageToggle } from '../ui/ui.tsx';

export function LinkScreen({
  eyebrow,
  title,
  lede,
  children,
  footer,
}: {
  /** Whose records or request this is: the site's name, as text. */
  eyebrow?: string | undefined;
  title: string;
  /** Under the title: what the page is for, in a line or two. */
  lede?: ReactNode;
  children?: ReactNode;
  /** The page's one main action, under everything else. */
  footer?: ReactNode;
}) {
  // The warm page on the whole page: no white band past the end.
  useEffect(() => {
    document.documentElement.classList.add('brand-page');
    return () => {
      document.documentElement.classList.remove('brand-page');
    };
  }, []);
  // On a tablet or wider, as every page a link opens (Screen in ui.tsx): 18px
  // text and 56px targets, by resizing the tokens for this page only.
  return (
    <div className="brand-page flex min-h-dvh flex-col md:text-lg md:[--spacing-touch:3.5rem] md:[--text-base:1.125rem]">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-8 sm:pt-6">
        <header className="flex min-h-14 items-center justify-between gap-3">
          <EntrisaLogo variant="horizontal-deep-teal" height={28} className="shrink-0" />
          <LanguageToggle />
        </header>
        <main className="flex flex-col gap-6 pt-8 sm:pt-12">
          <div className="flex min-w-0 flex-col gap-2">
            {eyebrow && (
              <p className="text-sm font-semibold [overflow-wrap:anywhere] text-ink-muted">
                {eyebrow}
              </p>
            )}
            {/* Focusable from code only, as on every screen (useNewScreen). */}
            <h1 tabIndex={-1} className="text-title text-ink outline-none">
              {title}
            </h1>
            {lede && <div className="flex flex-col gap-2 text-lg text-ink-muted">{lede}</div>}
          </div>
          {children}
          {footer && <div className="flex flex-col gap-3 sm:max-w-sm">{footer}</div>}
        </main>
      </div>
    </div>
  );
}

/** One white card of a LinkScreen: a section with its own heading. */
export function LinkCard({
  children,
  labelledBy,
  className = '',
}: {
  children: ReactNode;
  /** The id of the card's heading, which names it as a region. */
  labelledBy?: string;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      className={`card flex min-w-0 flex-col gap-3 p-5 sm:p-7 ${className}`}
    >
      {children}
    </section>
  );
}
