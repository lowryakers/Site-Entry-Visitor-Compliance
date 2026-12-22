// The staff app's look for the demo's staff-side sample (decision 0102,
// addendum): the same class strings as staff/parts.tsx, copied rather than
// imported, because that file loads the staff catalog. Nothing here calls the
// server, stores anything, or touches the address.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { useDemoI18n } from '../../i18n/demo.tsx';
import type { DemoTab } from '../DemoTabs.tsx';

/** A white card on the warm page (staff/parts.tsx Card). */
export const CARD =
  'flex scroll-mt-6 flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6';

/** The staff app's quiet outlined button. */
export const OUTLINE =
  'flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line';

/** The staff app's filled teal button. */
export const PRIMARY =
  'flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]';

/** A link-looking action (the real app's underlined teal links). */
export const LINKISH =
  'flex min-h-(--spacing-touch) items-center self-start text-left font-semibold text-accent underline underline-offset-4';

/** A plain field: white, with an edge of at least 3:1. */
export const FIELD =
  'min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base read-only:bg-surface';

/** The staff app's on/off switch (EmailsSection). */
export const SWITCH =
  'relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-field transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-6 before:rounded-full before:bg-paper before:shadow before:transition-transform checked:bg-accent checked:before:translate-x-5';

/** A screen's title and the one status line under it (staff/parts.tsx PageTitle). */
export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h1 className="text-[1.75rem] leading-tight [overflow-wrap:anywhere] text-ink sm:text-[2rem]">
        {title}
      </h1>
      {children}
    </div>
  );
}

/** A quiet mint label for something that is fine (staff/parts.tsx Badge). */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center rounded-full bg-mint-100 px-2.5 py-0.5 text-sm font-semibold [overflow-wrap:anywhere] text-accent-strong">
      {children}
    </span>
  );
}

/**
 * The line a control that would save, send or download shows in the demo
 * instead: said politely, empty until something asks for it.
 */
export function useSampleNote() {
  const [note, setNote] = useState('');
  const line = (
    <p role="status" className="min-h-5 text-sm font-medium text-ink-muted empty:hidden">
      {note}
    </p>
  );
  return { note, show: setNote, line };
}

/** A switch that only flips this page's sample, with its label as the target. */
export function SampleSwitch({
  label,
  hint,
  checked,
  onChange,
  id,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  id: string;
}) {
  return (
    <>
      <label className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-4">
        <span className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">{label}</span>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => {
            onChange(e.target.checked);
          }}
          className={SWITCH}
        />
      </label>
      {hint && (
        <p id={`${id}-hint`} className="-mt-2 text-sm text-ink-muted">
          {hint}
        </p>
      )}
    </>
  );
}

/** The demo's own translate, typed for the staff-side views. */
export type T = ReturnType<typeof useDemoI18n>['t'];

/** A time of day, as the staff app shows it. */
export const formatTime = (language: string, at: Date) =>
  new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(at);

/** A day and time, as the visit log shows it. */
export const formatDateTime = (language: string, at: Date) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(at);

/** A calendar date on this device, as YYYY-MM-DD. */
export const localDay = (d: Date) => new Intl.DateTimeFormat('en-CA').format(d);

/**
 * A new view in place of the last: back to the top, so the tab bar is in view,
 * and its title focused without scrolling, as useNewScreen does (decision 0111).
 */
export function focusTitle(tab: DemoTab) {
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  const title = document.querySelector<HTMLElement>(`#demo-panel-${tab} h1`);
  if (!title) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

/** focusTitle each time `key` changes, never on the first render. */
export function useFocusTitle(tab: DemoTab, key: unknown) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    focusTitle(tab);
  }, [tab, key]);
}
