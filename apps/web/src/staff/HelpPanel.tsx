// Help (decision 0085): an email to Entrisa, written for the staff member with
// the site, the page and the last error's id, and what to expect back. Also
// where "Request a feature" lives (decision 0101): the header has no room for
// it on a phone, in Spanish least of all.
import { COMPANY } from '@app/shared/legal';
import { useEffect, useRef, useState } from 'react';
import { lastErrorId } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { FeatureRequestDialog } from './FeatureRequest.tsx';

export const HELP_PANEL_ID = 'help-panel';

export function HelpPanel({ site, onClose }: { site: string; onClose: () => void }) {
  const { t } = useStaffI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const requestButton = useRef<HTMLButtonElement>(null);
  const [requesting, setRequesting] = useState(false);
  const [thanked, setThanked] = useState(false);
  const opened = useRef(false);
  const closeRequest = (sent: boolean) => {
    setRequesting(false);
    setThanked(sent);
  };
  // Back to the control that opened it, once the modal is gone (while it is
  // open, the page behind it takes no focus).
  useEffect(() => {
    if (requesting) opened.current = true;
    else if (opened.current) requestButton.current?.focus();
  }, [requesting]);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const errorId = lastErrorId();
  const page = window.location.pathname + window.location.hash;
  const href = `mailto:${COMPANY.email}?${new URLSearchParams({
    subject: t('help.subject', { site }),
    body: t('help.mailBody', { site, page, id: errorId ?? t('help.noError') }),
  })
    .toString()
    // mailto wants %20, not +, for a space (RFC 6068).
    .replaceAll('+', '%20')}`;
  return (
    <section
      id={HELP_PANEL_ID}
      aria-labelledby="help-title"
      className="flex flex-col gap-2 rounded-(--radius-control) border border-line bg-paper p-4"
    >
      <h2 id="help-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">
        {t('help.title')}
      </h2>
      <p>{t('help.replies')}</p>
      {errorId && <p className="text-sm text-ink-muted">{t('help.lastError', { id: errorId })}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a
          href={href}
          className="flex min-h-(--spacing-touch) items-center font-semibold [overflow-wrap:anywhere] text-accent underline underline-offset-4"
        >
          {t('help.email', { email: COMPANY.email })}
        </a>
        <button
          ref={requestButton}
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            setThanked(false);
            setRequesting(true);
          }}
          className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-surface px-3 text-sm font-medium text-ink hover:bg-line"
        >
          {t('feature.button')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface hover:text-ink"
        >
          {t('help.close')}
        </button>
      </div>
      {/* Always in the page, so a screen reader hears the thanks when it comes. */}
      <p role="status" className="font-medium empty:hidden">
        {thanked ? t('feature.thanks') : ''}
      </p>
      {requesting && (
        <FeatureRequestDialog
          onClose={() => {
            closeRequest(false);
          }}
          onSent={() => {
            closeRequest(true);
          }}
        />
      )}
    </section>
  );
}
