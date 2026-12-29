// The daily staff screens' own layout pieces, on top of the shared parts
// (app.css btn/field/card/link, ui.tsx, parts.tsx). Kept here, small, until
// the shared parts have them: a page header with its actions, a way back, a
// red button, and a list whose rows stack on a phone.
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { PageTitle } from './parts.tsx';

/**
 * The red of an emergency or a step that cannot be undone, in the shared pill
 * shape. `outline` is the quiet form, for when nothing is at stake. Both have
 * the same 2px edge, so a button that changes from one to the other keeps its
 * size and never moves under a finger.
 */
export const BTN_DANGER =
  'btn border-2 border-danger bg-danger text-white hover:bg-danger/90 active:bg-danger/80';
export const BTN_DANGER_OUTLINE =
  'btn border-2 border-danger bg-paper text-danger hover:bg-danger/5 active:bg-danger/10';

/** A small pill for a row's own action: the shared shape, a little less padding. */
export const BTN_ROW = 'btn px-4 text-sm';

/** A field's label: the same as ui.tsx's TextField. */
export const LABEL = 'text-sm font-semibold';

/**
 * A screen's header: its title, its actions, then its status lines. Nothing
 * above or beside the actions depends on data that arrives later, so they
 * stay where they were first drawn (a button that moves between a press and
 * its release takes no tap: On site's Roll call, decision 0018). On a phone the
 * actions sit under the title and the status lines under them; from 640px the
 * actions are beside the title, at its top, and the status lines under it.
 */
export function PageHeader({
  title,
  children,
  actions,
}: {
  title: string;
  /** The status lines, which may arrive after the first render. */
  children?: ReactNode;
  /** The screen's main action first. */
  actions?: ReactNode;
}) {
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <PageTitle title={title} />
      {actions && (
        <div className="flex flex-wrap gap-2 print:hidden sm:col-start-2 sm:row-start-1">
          {actions}
        </div>
      )}
      {children && (
        <div className="flex min-w-0 flex-col gap-1 sm:col-start-1 sm:row-start-2">{children}</div>
      )}
    </div>
  );
}

/** The way back to the screen this one was opened from: a full touch target. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="link -mb-2 inline-flex min-h-(--spacing-touch) items-center gap-1.5 self-start text-sm print:hidden"
    >
      <span aria-hidden>←</span>
      {children}
    </Link>
  );
}

/** A list in a white card, one row under another. */
export const LIST = 'card flex flex-col divide-y divide-line overflow-hidden';

/**
 * A row: what it is, then its actions. On a phone the actions go under the
 * text, never squeezed beside it; from 640px, at its right.
 */
export const ROW =
  'flex min-w-0 flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6';

/** A row's secondary lines. */
export const META = 'text-sm text-ink-muted [overflow-wrap:anywhere]';

/** A section's heading inside a screen (h2): the shared heading size. */
export const SECTION_TITLE = 'text-heading text-ink';
