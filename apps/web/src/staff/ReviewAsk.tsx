// The owner's request for a G2 review (decision 0064): one dismissible banner
// on On site. The server decides whether it shows; the page never works it
// out. Asks every eligible owner the same way: no stars, no "are you happy?"
// first, nothing offered in return (G2's rules).
import type { ReviewAskAnswer, ReviewAskState } from '@app/shared';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { staffApi } from '../staff-api.ts';
import { usePromptSettled } from './prompt-settled.ts';
import { useStaffI18n } from '../i18n/staff.tsx';

const ACTION =
  'inline-flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-5 text-base font-semibold';

/** onSettled: told once it has its final size (On site's list waits for it). */
export function ReviewAsk({ onSettled }: { onSettled?: () => void } = {}) {
  const { t } = useStaffI18n();
  const [state, setState] = useState<ReviewAskState>({ show: false });
  const [answered, setAnswered] = useState(false);
  // The live region goes in empty and is filled a moment later: content that
  // arrives with its region is not reliably announced.
  const [filled, setFilled] = useState(false);
  const region = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!state.show) return;
    const timer = window.setTimeout(() => {
      setFilled(true);
    }, 100);
    return () => {
      window.clearTimeout(timer);
    };
  }, [state.show]);

  useEffect(() => {
    let live = true;
    // A failure only means no banner: nothing on the page depends on it.
    staffApi.reviewAsk().then(
      (s) => {
        setAnswered(true);
        if (live) setState(s);
      },
      () => {
        setAnswered(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const answer = (action: ReviewAskAnswer['action']) => {
    // The focused button is about to go: focus moves to the screen's title, not the page's start.
    const hadFocus = region.current?.contains(document.activeElement) ?? false;
    setState({ show: false });
    if (hadFocus) {
      const title = document.querySelector<HTMLElement>('main h1');
      if (title) {
        title.tabIndex = -1;
        title.focus();
      }
    }
    // Not shown again whatever the answer's fate; the server keeps what counts.
    void staffApi.answerReviewAsk({ action }).catch(() => undefined);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      answer('dismissed');
    }
  };

  usePromptSettled(onSettled, answered, state.show, filled);
  // Only for an owner the server says to ask: nobody else gets even an empty
  // region. Announced politely, once, when it is filled.
  if (!state.show) return null;
  return (
    <div ref={region} role="status" aria-live="polite" className="print:hidden">
      {filled && (
        <div
          onKeyDown={onKeyDown}
          className="flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-5"
        >
          <p className="text-base text-ink">{t('reviewAsk.text')}</p>
          <div className="flex shrink-0 flex-wrap gap-2">
            <a
              href={state.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                answer('clicked');
              }}
              className={`${ACTION} bg-accent text-accent-ink hover:bg-accent-strong`}
            >
              {t('reviewAsk.leave')}
              <span className="sr-only"> {t('reviewAsk.newTab')}</span>
            </a>
            <button
              type="button"
              onClick={() => {
                answer('dismissed');
              }}
              className={`${ACTION} border border-field bg-paper text-ink hover:bg-surface active:bg-line`}
            >
              {t('reviewAsk.notNow')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
