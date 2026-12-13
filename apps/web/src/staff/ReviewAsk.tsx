// The owner's request for a G2 review (decision 0063): one dismissible banner
// on On site. The server decides whether it shows; the page never works it
// out. Asks every eligible owner the same way: no stars, no "are you happy?"
// first, nothing offered in return (G2's rules).
import type { ReviewAskAnswer, ReviewAskState } from '@app/shared';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';

const ACTION =
  'inline-flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-5 text-base font-semibold';

export function ReviewAsk() {
  const { t } = useStaffI18n();
  const [state, setState] = useState<ReviewAskState>({ show: false });
  const region = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    // A failure only means no banner: nothing on the page depends on it.
    api.reviewAsk().then(
      (s) => {
        if (live) setState(s);
      },
      () => undefined,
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
    void api.answerReviewAsk({ action }).catch(() => undefined);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      answer('dismissed');
    }
  };

  // The live region is on the page from the start and filled once, so a screen
  // reader announces the banner politely, once, when it appears. Empty, it is
  // taken out of the flow (not hidden, which would drop it from the
  // accessibility tree), so it adds no gap to the screen.
  return (
    <div
      ref={region}
      role="status"
      aria-live="polite"
      className={state.show ? 'print:hidden' : 'absolute'}
    >
      {state.show && (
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
