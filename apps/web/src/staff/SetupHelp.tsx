// "Want us to set this up?" (decision 0074): beside the steps on "Your site is
// ready", never one of them. One tap picks a photo or PDF of the form the site
// uses today; it goes to Entrisa (the bucket where there is one, else inside
// the request) and is deleted after 30 days. Owners and admins see what was sent.
import type { SetupForm, UploadMode } from '@app/shared';
import { SETUP_FORM_DAYS } from '@app/shared/rules';
import { useEffect, useId, useState } from 'react';
import { Link } from 'wouter';
import { setupHelpApi } from './setup-help-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import type { UploadSource } from '../ui/direct-upload.ts';
import { Notice } from '../ui/ui.tsx';
import { formatDate } from './format.ts';
import { failureReason } from './setup/SetupPage.tsx';

/** The forms sent, each a download (always a file, never shown in the page). */
export function SetupFormList({ forms }: { forms: SetupForm[] }) {
  const { t, language } = useStaffI18n();
  return (
    <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
      {forms.map((f) => (
        <li key={f.id} className="flex flex-col px-4 py-2">
          <a
            href={setupHelpApi.setupFormUrl(f.id)}
            download={f.filename}
            aria-label={t('setupHelp.download', { name: f.filename })}
            className="inline-flex min-h-(--spacing-touch) items-center self-start font-semibold break-all text-accent underline underline-offset-4"
          >
            {f.filename}
          </a>
          <span className="text-sm text-ink-muted">
            {t('setupHelp.form', {
              date: formatDate(language, f.uploadedAt),
              name: f.uploadedBy,
              deletes: formatDate(language, f.deletesAt),
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SetupHelpOffer({ uploads }: { uploads: UploadMode }) {
  const { t } = useStaffI18n();
  const id = useId();
  const [forms, setForms] = useState<SetupForm[]>([]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setupHelpApi.setupForms().then(setForms, () => undefined);
  }, []);

  const send = async (file: File) => {
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      if (uploads === 'direct') {
        // Straight to the bucket (decision 0058), shrunk and hashed in the browser.
        const { startUpload } = await import('../ui/direct-upload.ts');
        const sending = await startUpload(file);
        const source: UploadSource = {
          issue: (f) => setupHelpApi.setupFormUpload({ filename: file.name, ...f }),
          reissue: () => Promise.reject(new Error('expired')),
        };
        sending.ensure(file.name, source);
        const ready = await sending.ready();
        if (ready.error === 'tooLarge' || ready.error === 'unreadable') {
          setError(t(ready.error === 'tooLarge' ? 'setupHelp.tooLarge' : 'setupHelp.unreadable'));
          return;
        }
        if (!(await sending.saved(5 * 60_000)) || !sending.state.uploadId) {
          setError(t('documents.addFailed'));
          return;
        }
        setForms(await setupHelpApi.attachSetupForm(file.name, sending.state.uploadId));
      } else {
        const { prepareDocument } = await import('../ui/document-file.ts');
        const prepared = await prepareDocument(file);
        if ('error' in prepared) {
          setError(
            t(prepared.error === 'tooLarge' ? 'setupHelp.tooLarge' : 'setupHelp.unreadable'),
          );
          return;
        }
        setForms(await setupHelpApi.sendSetupForm(file.name, prepared.blob));
      }
      setSent(true);
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 border-t border-accent/20 pt-4">
      <h3 id={`${id}-title`} className="font-semibold">
        {t('setupHelp.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('setupHelp.hint', { days: SETUP_FORM_DAYS })}</p>
      <label
        htmlFor={`${id}-file`}
        aria-disabled={busy}
        className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-center self-start rounded-(--radius-control) border border-line bg-paper px-5 font-semibold text-ink hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {busy ? t('setupHelp.sending') : t('setupHelp.choose')}
        <input
          id={`${id}-file`}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          disabled={busy}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void send(file);
          }}
        />
      </label>
      {sent && (
        <Notice tone="info">
          {t('setupHelp.sent')}{' '}
          <Link href="/setup#team" className="font-semibold underline underline-offset-4">
            {t('setupHelp.team')}
          </Link>
        </Notice>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
      {forms.length > 0 && <SetupFormList forms={forms} />}
    </div>
  );
}
