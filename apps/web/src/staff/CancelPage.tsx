// "Cancel plan": one screen asking why, then on to Stripe's cancel page, which
// may show an offer that fits the reason (decision 0038). The page itself never
// mentions or promises an offer, and keeping the plan is as easy as continuing.
import { COMPANY } from '@app/shared/legal';
import {
  NOTE_MAX,
  REASONS_WITH_NOTE,
  RETENTION_REASONS,
  type RetentionReason,
} from '@app/shared/retention';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, ChoiceGroup, Notice } from '../ui/ui.tsx';

export function CancelPage() {
  const { t } = useStaffI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const noteId = useId();
  const [reason, setReason] = useState<RetentionReason | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Focus lands on the heading, so a screen reader starts at the question.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const withNote = reason !== undefined && REASONS_WITH_NOTE.includes(reason);
  const go = async () => {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.billingCancel({
        reason,
        ...(withNote && note.trim() !== '' ? { note: note.trim() } : {}),
      });
      window.location.assign(url);
    } catch {
      setError(t('billing.portalFailed', { email: COMPANY.email }));
      setBusy(false);
    }
  };

  return (
    <>
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-[1.75rem] leading-tight text-ink outline-none sm:text-[2rem]"
      >
        {t('cancel.title')}
      </h1>
      {error && <Notice tone="warning">{error}</Notice>}
      <section className="flex max-w-xl flex-col gap-4">
        <ChoiceGroup
          legend={t('cancel.legend')}
          options={RETENTION_REASONS.map((value) => ({
            value,
            label: t(`cancel.reason.${value}`),
          }))}
          value={reason}
          onChange={(value) => {
            setReason(value as RetentionReason);
          }}
        />
        {withNote && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-sm font-medium">
              {t(
                reason === 'other'
                  ? 'cancel.noteOther'
                  : reason === 'switching'
                    ? 'cancel.noteSwitching'
                    : 'cancel.noteMissing',
              )}
            </label>
            <textarea
              id={noteId}
              value={note}
              maxLength={NOTE_MAX}
              rows={4}
              onChange={(e) => {
                setNote(e.target.value);
              }}
              aria-describedby={`${noteId}-left`}
              className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 py-2 text-base leading-relaxed outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            />
            <p id={`${noteId}-left`} className="text-sm text-ink-muted tabular-nums">
              {t('cancel.noteLeft', { n: NOTE_MAX - note.length })}
            </p>
          </div>
        )}
        <p className="text-ink-muted">{t('cancel.next')}</p>
        {/* Continuing and keeping the plan carry the same weight. */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Button disabled={!reason || busy} onClick={() => void go()}>
            {t('cancel.continue')}
          </Button>
          <Link
            href="/billing"
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-field bg-paper px-5 text-base font-semibold text-ink hover:bg-surface active:bg-line"
          >
            {t('cancel.keep')}
          </Link>
        </div>
      </section>
    </>
  );
}
