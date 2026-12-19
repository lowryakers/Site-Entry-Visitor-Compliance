// The owner's testimonial prompt (decision 0103), on On site: "How's Entrisa
// working for your plant?", then a quote Lowry may publish by hand, or private
// feedback. The server decides whether it shows, and never alongside the G2
// banner. It offers no G2 link at any step: asking only happy owners for a
// review is the gating G2's rules forbid, so the G2 banner stays separate and
// asks every eligible owner the same way.
import type { TestimonialAnswer, TestimonialAskState } from '@app/shared';
import {
  ATTRIBUTION_MAX,
  FEEDBACK_MAX,
  QUOTE_MAX,
  TESTIMONIAL_RATINGS,
  type TestimonialRating,
} from '@app/shared/testimonial';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { staffApi } from '../staff-api.ts';
import { usePromptSettled } from './prompt-settled.ts';
import { useStaffI18n } from '../i18n/staff.tsx';

type Step = 'rate' | 'good' | 'feedback' | 'thanks';

const ACTION =
  'inline-flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-5 text-base font-semibold';
const PRIMARY = `${ACTION} bg-accent text-accent-ink hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-line disabled:text-ink-muted`;
const SECONDARY = `${ACTION} border border-field bg-paper text-ink hover:bg-surface active:bg-line`;
const INPUT =
  'w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';
const HEADING = 'text-base font-semibold text-ink outline-none';

/** onSettled: told once it has its final size (On site's list waits for it). */
export function TestimonialAsk({ onSettled }: { onSettled?: () => void } = {}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [state, setState] = useState<TestimonialAskState>({ show: false });
  const [answered, setAnswered] = useState(false);
  const [step, setStep] = useState<Step>('rate');
  const [rating, setRating] = useState<TestimonialRating>('good');
  // The live region goes in empty and is filled a moment later: content that
  // arrives with its region is not reliably announced.
  const [filled, setFilled] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [quote, setQuote] = useState('');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [okToPublish, setOkToPublish] = useState(false);
  const [feedback, setFeedback] = useState('');
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let live = true;
    // A failure only means no prompt: nothing on the page depends on it.
    staffApi.testimonialAsk().then(
      (s) => {
        setAnswered(true);
        if (!live) return;
        setState(s);
        if (s.show) {
          setName(s.name);
          setCompany(s.company);
        }
      },
      () => {
        setAnswered(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!state.show) return;
    const timer = window.setTimeout(() => {
      setFilled(true);
    }, 100);
    return () => {
      window.clearTimeout(timer);
    };
  }, [state.show]);

  // Each later step's title takes focus, so it is read out and the next tab is inside it.
  useEffect(() => {
    if (step !== 'rate') heading.current?.focus();
  }, [step]);

  /** The prompt goes; focus moves to the screen's title, not the page's start. */
  const close = () => {
    const hadFocus = section.current?.contains(document.activeElement) ?? false;
    setState({ show: false });
    if (hadFocus) {
      const screenTitle = document.querySelector<HTMLElement>('main h1');
      if (screenTitle) {
        screenTitle.tabIndex = -1;
        screenTitle.focus();
      }
    }
  };

  const notNow = () => {
    close();
    // Not shown again whatever the answer's fate; the server keeps what counts.
    void staffApi.answerTestimonialAsk({ action: 'dismissed' }).catch(() => undefined);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (step === 'thanks') close();
    else notNow();
  };

  const choose = (r: TestimonialRating) => {
    setRating(r);
    setStep(r === 'good' ? 'good' : 'feedback');
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (sending) return;
    const answer: TestimonialAnswer =
      rating === 'good'
        ? { action: 'sent', rating, quote, name, title, company, okToPublish }
        : { action: 'sent', rating, feedback };
    setSending(true);
    setFailed(false);
    try {
      await staffApi.answerTestimonialAsk(answer);
      setStep('thanks');
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  usePromptSettled(onSettled, answered, state.show, filled);
  // Only for an owner the server says to ask: nobody else gets even an empty region.
  if (!state.show) return null;

  const headingId = `${id}-heading`;
  const sendRow = (
    <div className="flex flex-wrap gap-2">
      <button type="submit" disabled={sending} className={PRIMARY}>
        {sending ? t('testimonial.sending') : t('testimonial.send')}
      </button>
      <button type="button" onClick={notNow} className={SECONDARY}>
        {t('testimonial.notNow')}
      </button>
    </div>
  );
  const failure = (
    <div role="alert">
      {failed && <p className="text-sm font-medium text-danger">{t('testimonial.failed')}</p>}
    </div>
  );

  return (
    <section
      ref={section}
      onKeyDown={onKeyDown}
      {...(filled ? { 'aria-labelledby': headingId } : {})}
      className={
        filled
          ? 'flex flex-col gap-4 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-5 print:hidden'
          : 'print:hidden'
      }
    >
      {/* Announced politely, once, when it first appears. */}
      {/* Out of the layout once step 1 has gone: its job, the one announcement, is done. */}
      <div role="status" aria-live="polite" className={step === 'rate' ? undefined : 'hidden'}>
        {filled && step === 'rate' && (
          <h2 id={headingId} className={HEADING}>
            {t('testimonial.question')}
          </h2>
        )}
      </div>

      {filled && step === 'rate' && (
        <div className="flex flex-col gap-2">
          <div role="group" aria-labelledby={headingId} className="grid gap-2 sm:grid-cols-3">
            {TESTIMONIAL_RATINGS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  choose(r);
                }}
                className={SECONDARY}
              >
                {t(`testimonial.${r}`)}
              </button>
            ))}
          </div>
          <div>
            <button
              type="button"
              onClick={notNow}
              className={`${ACTION} -mx-2 px-2 text-ink-muted underline-offset-4 hover:underline`}
            >
              {t('testimonial.notNow')}
            </button>
          </div>
        </div>
      )}

      {step === 'good' && (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1">
            <h2 id={headingId} ref={heading} tabIndex={-1} className={HEADING}>
              {t('testimonial.goodTitle')}
            </h2>
            <p id={`${id}-hint`} className="text-sm text-ink-muted">
              {t('testimonial.goodHint')}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-quote`} className="text-sm font-medium">
              {t('testimonial.quote')}{' '}
              <span className="font-normal text-ink-muted">{t('testimonial.optional')}</span>
            </label>
            <textarea
              id={`${id}-quote`}
              value={quote}
              maxLength={QUOTE_MAX}
              rows={2}
              aria-describedby={`${id}-hint`}
              onChange={(e) => {
                setQuote(e.target.value);
              }}
              className={`${INPUT} min-h-(--spacing-touch) py-2 leading-relaxed`}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ['name', name, setName, 'name'],
                ['title', title, setTitle, 'organization-title'],
                ['company', company, setCompany, 'organization'],
              ] as const
            ).map(([key, value, set, autoComplete]) => (
              <div key={key} className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={`${id}-${key}`} className="text-sm font-medium">
                  {t(`testimonial.${key}`)}{' '}
                  <span className="font-normal text-ink-muted">{t('testimonial.optional')}</span>
                </label>
                <input
                  id={`${id}-${key}`}
                  value={value}
                  maxLength={ATTRIBUTION_MAX}
                  autoComplete={autoComplete}
                  onChange={(e) => {
                    set(e.target.value);
                  }}
                  className={`${INPUT} min-h-(--spacing-touch)`}
                />
              </div>
            ))}
          </div>
          <label className="flex min-h-(--spacing-touch) items-center gap-3 text-base">
            <input
              type="checkbox"
              checked={okToPublish}
              onChange={(e) => {
                setOkToPublish(e.target.checked);
              }}
              className="size-5 shrink-0 accent-(--color-accent)"
            />
            {t('testimonial.publish')}
          </label>
          {failure}
          {sendRow}
        </form>
      )}

      {step === 'feedback' && (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-1.5">
            <h2 id={headingId} ref={heading} tabIndex={-1} className={HEADING}>
              <label htmlFor={`${id}-feedback`}>{t('testimonial.badTitle')}</label>
            </h2>
            <p id={`${id}-private`} className="text-sm text-ink-muted">
              {t('testimonial.badHint')}
            </p>
            <textarea
              id={`${id}-feedback`}
              value={feedback}
              maxLength={FEEDBACK_MAX}
              rows={4}
              aria-describedby={`${id}-private`}
              onChange={(e) => {
                setFeedback(e.target.value);
              }}
              className={`${INPUT} min-h-(--spacing-touch) py-2 leading-relaxed`}
            />
          </div>
          {failure}
          {sendRow}
        </form>
      )}

      {step === 'thanks' && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id={headingId} ref={heading} tabIndex={-1} className={HEADING}>
            {t('testimonial.thanks')}
          </h2>
          <div>
            <button type="button" onClick={close} className={SECONDARY}>
              {t('testimonial.close')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
