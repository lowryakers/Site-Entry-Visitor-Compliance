// "Tell another plant manager" (decision 0100): one quiet, dismissible card on
// On site for owners and admins once the site is set up. The server decides
// whether it shows and hands over the site's referral link (decision 0098).
// Entrisa sends nothing: "Email" opens the person's own mail app, LinkedIn gets
// only the link, and the server learns which was clicked, never a recipient.
import type { ShareChannel, SharePromptState } from '@app/shared';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { staffApi } from '../staff-api.ts';
import { usePromptSettled } from './prompt-settled.ts';
import { useStaffI18n } from '../i18n/staff.tsx';

const ACTION =
  'inline-flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-5 text-base font-semibold';
const SECONDARY = `${ACTION} border border-field bg-paper text-ink hover:bg-surface active:bg-line`;

/** mailto: with only a subject and body; the person picks the recipient in their own mail app. */
export const shareMailto = (subject: string, body: string) =>
  `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/** LinkedIn's share dialog, carrying the referral link and nothing else. */
export const shareLinkedIn = (link: string) =>
  `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`;

/** onSettled: told once it has its final size (On site's list waits for it). */
export function ShareAsk({ onSettled }: { onSettled?: () => void } = {}) {
  const { t } = useStaffI18n();
  const [state, setState] = useState<SharePromptState>({ show: false });
  const [answered, setAnswered] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  // The live region goes in empty and is filled a moment later, so it is announced once.
  const [filled, setFilled] = useState(false);
  const region = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    // A failure only means no card: nothing on the page depends on it.
    staffApi.sharePrompt().then(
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

  useEffect(() => {
    if (!state.show) return;
    const timer = window.setTimeout(() => {
      setFilled(true);
    }, 100);
    return () => {
      window.clearTimeout(timer);
    };
  }, [state.show]);

  usePromptSettled(onSettled, answered, state.show, filled);
  if (!state.show) return null;
  const { link } = state;

  const shared = (channel: ShareChannel) => {
    void staffApi.answerSharePrompt({ action: 'shared', channel }).catch(() => undefined);
  };

  const notNow = () => {
    // The focused button is about to go: focus moves to the screen's title.
    const hadFocus = region.current?.contains(document.activeElement) ?? false;
    setState({ show: false });
    if (hadFocus) {
      const title = document.querySelector<HTMLElement>('main h1');
      if (title) {
        title.tabIndex = -1;
        title.focus();
      }
    }
    void staffApi.answerSharePrompt({ action: 'dismissed' }).catch(() => undefined);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      notNow();
    }
  };

  const copyLink = () => {
    shared('copy');
    navigator.clipboard.writeText(link).then(
      () => {
        setCopy('copied');
      },
      () => {
        setCopy('failed');
      },
    );
  };

  return (
    <div ref={region} role="status" aria-live="polite" className="print:hidden">
      {filled && (
        <section
          aria-labelledby="share-ask-title"
          onKeyDown={onKeyDown}
          className="flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-5"
        >
          <h2 id="share-ask-title" className="text-lg font-semibold text-ink">
            {t('tellAPlant.title')}
          </h2>
          <p className="text-base text-ink">{t('tellAPlant.text')}</p>
          <div className="flex flex-wrap gap-2">
            <a
              href={shareMailto(t('tellAPlant.emailSubject'), t('tellAPlant.emailBody', { link }))}
              onClick={() => {
                shared('email');
              }}
              className={`${ACTION} bg-accent text-accent-ink hover:bg-accent-strong`}
            >
              {t('tellAPlant.email')}
            </a>
            <a
              href={shareLinkedIn(link)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                shared('linkedin');
              }}
              className={SECONDARY}
            >
              {t('tellAPlant.linkedin')}
              <span className="sr-only"> {t('tellAPlant.newTab')}</span>
            </a>
            <button type="button" onClick={copyLink} className={SECONDARY}>
              {copy === 'copied' ? t('tellAPlant.copied') : t('tellAPlant.copy')}
            </button>
            <button type="button" onClick={notNow} className={SECONDARY}>
              {t('tellAPlant.notNow')}
            </button>
          </div>
          {copy === 'failed' && (
            <p className="text-base break-all text-ink">{t('tellAPlant.copyFailed', { link })}</p>
          )}
        </section>
      )}
    </div>
  );
}
