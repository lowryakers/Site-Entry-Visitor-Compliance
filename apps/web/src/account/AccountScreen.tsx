// The frame of Entrisa's own account screens: sign-in, sign-up, the emailed
// link and "Check your email" (decision 0129). The public site's warm page, the
// Entrisa logo at the top leading back to the site, a Bricolage heading and the
// form in one white card, with one clear action. The language switch stays at
// the top right, where every other screen has it.
import { COMPANY } from '@app/shared/legal';
import { useEffect, type ReactNode } from 'react';
import { EntrisaLogo } from '../ui/EntrisaLogo.tsx';
import { LanguageToggle } from '../ui/ui.tsx';

export function AccountScreen({
  title,
  lede,
  children,
  after,
}: {
  title: string;
  /** One line under the heading. */
  lede?: ReactNode;
  /** The card's contents: the form and its one button. */
  children?: ReactNode;
  /** Under the card: the way to the other screen, small print. */
  after?: ReactNode;
}) {
  // The page behind the card, on the whole page: no white band past the end.
  useEffect(() => {
    document.documentElement.classList.add('brand-page');
    return () => {
      document.documentElement.classList.remove('brand-page');
    };
  }, []);
  return (
    <div className="brand-page flex min-h-dvh flex-col">
      <div className="mx-auto flex w-full max-w-[30rem] flex-1 flex-col px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-8">
        <header className="flex min-h-14 items-center justify-between gap-3">
          <a href={COMPANY.website} className="flex min-h-11 shrink-0 items-center">
            <EntrisaLogo variant="horizontal-deep-teal" height={30} />
          </a>
          <LanguageToggle />
        </header>
        <main className="flex flex-col gap-6 pt-8 sm:gap-8 sm:pt-14">
          <div className="flex flex-col gap-3">
            {/* Focusable from code only, as on every screen (useNewScreen). */}
            <h1 tabIndex={-1} className="text-display text-ink outline-none">
              {title}
            </h1>
            {lede && <div className="text-lg text-ink-muted">{lede}</div>}
          </div>
          {children && <div className="card flex flex-col gap-5 p-5 sm:p-7">{children}</div>}
          {after && <div className="flex flex-col items-center gap-3 text-center">{after}</div>}
        </main>
      </div>
    </div>
  );
}
