// "Request a feature" (decision 0101): one box, Send and Cancel, emailed to
// Entrisa. A native modal <dialog>: the browser keeps focus inside it and
// makes the page behind it inert; Escape is Cancel. Whoever opens it puts
// focus back on the control that did.
import type { FeatureRequestSent } from '@app/shared';
import { FEATURE_REQUEST_MAX } from '@app/shared/feature-request';
import { COMPANY } from '@app/shared/legal';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { ApiError, call } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button } from '../ui/ui.tsx';

type Problem = 'empty' | 'tooLong' | 'offline' | 'wait' | 'dailyCap' | 'signedOut' | 'failed';

/** What went wrong, in the words the staff member reads; the server's are English only. */
function problemOf(error: unknown): Problem {
  if (!(error instanceof ApiError)) return 'failed';
  if (error.code === 'network') return 'offline';
  if (error.status === 401) return 'signedOut';
  // The per-address limit says when to come back; the site's day does not.
  if (error.status === 429) return error.retryAfter === undefined ? 'dailyCap' : 'wait';
  return 'failed';
}

export function FeatureRequestDialog({
  onClose,
  onSent,
}: {
  onClose: () => void;
  onSent: () => void;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    box.current?.focus();
  }, []);

  const length = text.trim().length;
  const over = length - FEATURE_REQUEST_MAX;
  const number = (n: number) => n.toLocaleString(language === 'es' ? 'es-MX' : 'en-US');
  // Too long is said as soon as it is; empty only once they try to send.
  const shown: Problem | null = over > 0 ? 'tooLong' : problem === 'tooLong' ? null : problem;
  const fieldProblem = shown === 'empty' || shown === 'tooLong';

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    if (busy) return;
    if (length === 0 || over > 0) {
      setProblem(length === 0 ? 'empty' : 'tooLong');
      box.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await call<FeatureRequestSent>('POST', '/api/staff/feature-requests', {
        text,
        page: window.location.pathname + window.location.hash,
      });
      onSent();
    } catch (error) {
      // Their words stay in the box; the message says what to do next.
      setProblem(problemOf(error));
      setBusy(false);
      box.current?.focus();
    }
  };

  const message = shown
    ? t(`feature.${shown}`, { max: number(FEATURE_REQUEST_MAX), email: COMPANY.email })
    : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        // The browser lets Tab leave a modal for its own toolbar; here it wraps,
        // so focus stays in the dialog until it closes.
        if (event.key !== 'Tab') return;
        const stops = [
          ...event.currentTarget.querySelectorAll<HTMLElement>('textarea, button:not(:disabled)'),
        ];
        const first = stops[0];
        const last = stops.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      onCancel={(event) => {
        // Escape is Cancel; the page puts focus back where it was.
        event.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-(--radius-card) border border-line bg-paper p-5 text-ink shadow-lg backdrop:bg-ink/40"
    >
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <h2 id={`${id}-title`} className="text-xl font-semibold">
          {t('feature.title')}
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="font-medium">
            {t('feature.label')}
          </label>
          <textarea
            ref={box}
            id={`${id}-text`}
            name="text"
            value={text}
            rows={5}
            aria-invalid={fieldProblem || undefined}
            aria-describedby={`${id}-count${fieldProblem ? ` ${id}-problem` : ''}`}
            onChange={(e) => {
              setText(e.target.value);
              if (problem === 'empty') setProblem(null);
            }}
            className="min-h-(--spacing-touch) w-full rounded-(--radius-control) border border-field bg-paper px-3 py-2 text-base leading-relaxed outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 aria-invalid:border-danger"
          />
          <p
            id={`${id}-count`}
            className={`text-sm tabular-nums ${over > 0 ? 'font-medium text-danger' : 'text-ink-muted'}`}
          >
            {over > 0
              ? t('feature.over', { n: number(over) })
              : t('feature.left', { n: number(FEATURE_REQUEST_MAX - length) })}
          </p>
        </div>
        {/* Always in the page, so a screen reader hears what changes in it. */}
        <p
          id={`${id}-problem`}
          role="alert"
          className="text-sm font-medium text-danger empty:hidden"
        >
          {message}
        </p>
        <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
          <Button type="submit" disabled={busy}>
            {busy ? t('feature.sending') : t('feature.send')}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('feature.cancel')}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
