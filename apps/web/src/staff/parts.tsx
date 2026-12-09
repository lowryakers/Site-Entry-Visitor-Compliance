// Pieces only the staff app uses, kept out of ui.tsx so they never reach a
// visitor's phone with the check-in's code.
import type { ReactNode } from 'react';

/** A white card on the warm page: one section of a screen. */
export function Card({
  children,
  className = '',
  id,
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  /** The id of the card's own heading, which names it as a region. */
  labelledBy?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={`flex scroll-mt-6 flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6 ${className}`}
    >
      {children}
    </section>
  );
}

/** A quiet mint label for something that is fine, or a small fact. */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full bg-mint-100 px-2.5 py-0.5 text-sm font-semibold text-accent-strong">
      {children}
    </span>
  );
}

/** A screen's title and the one status line under it. */
export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h1 className="text-[1.75rem] leading-tight text-ink sm:text-[2rem]">{title}</h1>
      {children}
    </div>
  );
}
