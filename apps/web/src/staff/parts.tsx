// Pieces only the staff app uses, kept out of ui.tsx so they never reach a
// visitor's phone with the check-in's code.
import type { ReactNode, Ref } from 'react';
import { useStaffI18n } from '../i18n/staff.tsx';
import type { SaveState } from './pending-saves.ts';

/** A white card on the warm page: one section of a screen (the site's line, radius and soft shadow). */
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
      className={`card flex scroll-mt-6 flex-col gap-3 p-5 sm:p-7 ${className}`}
    >
      {children}
    </section>
  );
}

/**
 * A small status chip, calm in every tone: mint for something that is fine or a
 * small fact, the warm page for something neutral, soft amber for something to
 * look at (never red: nothing here is an alarm).
 */
export function Badge({
  children,
  tone = 'ok',
}: {
  children: ReactNode;
  tone?: 'ok' | 'neutral' | 'attention';
}) {
  const tones = {
    ok: 'bg-mint-100 text-accent-strong',
    neutral: 'border border-line bg-page text-ink-muted',
    attention: 'border border-notice-line bg-notice text-ink',
  }[tone];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-semibold ${tones}`}
    >
      {children}
    </span>
  );
}

/** Nothing to show yet: a calm line in a dashed frame, and what to do next if anything. */
export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-(--radius-card) border border-dashed border-field/60 bg-paper/60 p-5 text-ink-muted sm:p-7">
      {children}
    </div>
  );
}

/**
 * A screen's title and the one status line under it. The heading can be focused
 * from code (pass `ref`), to move focus to it when the screen changes; never by Tab.
 */
export function PageTitle({
  title,
  children,
  ref,
}: {
  title: string;
  children?: ReactNode;
  ref?: Ref<HTMLHeadingElement>;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h1 ref={ref} tabIndex={-1} className="text-title text-ink outline-none">
        {title}
      </h1>
      {children}
    </div>
  );
}

/**
 * A save button with a quiet word beside it: "No changes" while there is
 * nothing to save (the button is disabled), "Saving…" from the moment a save
 * is sent until the server answers, then "Saved".
 */
export function SaveRow({
  children,
  changed,
  save,
}: {
  /** The save Button itself. */
  children: ReactNode;
  changed: boolean;
  /** The section's saves, from useSave. */
  save: SaveState;
}) {
  const { t } = useStaffI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="w-full sm:w-auto sm:min-w-56">{children}</div>
      <p role="status" className="text-sm text-ink-muted">
        {save.saving
          ? t('setup.saving')
          : changed
            ? ''
            : save.saved
              ? t('setup.saved')
              : t('setup.noChanges')}
      </p>
    </div>
  );
}

// The "Saved" words a status line can end on. Only this file names them: a
// Saved line anywhere else could say Saved for a save the leave warning never
// counted (apps/api/test/invariants/save-status.test.ts).
const SAVED = {
  plain: 'setup.saved',
  settings: 'settings.saved',
  fieldLabels: 'fieldLabels.saved',
} as const;

/**
 * A section's save status without a button of its own (a switch, a choice, a
 * form): "Saving…" while a save is on its way, then "Saved", said politely.
 */
export function SaveStatus({
  save,
  saved = 'plain',
  otherwise = '',
}: {
  save: SaveState;
  /** Which "Saved" to end on: some say what happens next. */
  saved?: keyof typeof SAVED;
  /** What the line says between saves (never a "Saved"). */
  otherwise?: string;
}) {
  const { t } = useStaffI18n();
  return (
    <p role="status" className="text-sm text-ink-muted">
      {save.saving ? t('setup.saving') : save.saved ? t(SAVED[saved]) : otherwise}
    </p>
  );
}
