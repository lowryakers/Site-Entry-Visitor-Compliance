// A contractor's new certificate of insurance, from the link in the expiry
// email (decision 0093). One screen: the file and its expiration date. It
// shows the person's first name and the site's name and nothing else, never
// signs anyone in and asks no screening questions.
//
// Its own download, like the invite page: the visitor check-in's first
// download does not carry it.
import type { CertificateLinkPage, CertificateLinkUploaded } from '@app/shared';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { ApiError, call } from '../api.ts';
import { useCertificateI18n } from '../i18n/certificate.tsx';
import { prepareDocument, toBase64 } from '../ui/document-file.ts';
import { Button, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';

const TOKEN_KEY = 'certificate-link';
const link = (token: string) => `/api/certificate-links/${encodeURIComponent(token)}`;

/**
 * The link's token leaves the address bar once read. This tab keeps it, so a
 * reload (or a phone reloading the tab after the camera opened) still works.
 */
function useLinkToken(fromUrl: string | undefined): string | null {
  const [token] = useState(() => {
    try {
      if (fromUrl) sessionStorage.setItem(TOKEN_KEY, fromUrl);
      return fromUrl ?? sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return fromUrl ?? null;
    }
  });
  useEffect(() => {
    if (fromUrl) window.history.replaceState(null, '', '/c');
  }, [fromUrl]);
  return token;
}

const today = () => new Intl.DateTimeFormat('en-CA').format(new Date());
const showDate = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

export function CertificatePage({ token: fromUrl }: { token?: string | undefined }) {
  const { t, setLanguage } = useCertificateI18n();
  const token = useLinkToken(fromUrl);
  const [page, setPage] = useState<CertificateLinkPage | 'gone' | null>(null);
  const languageSet = useRef(false);
  useEffect(() => {
    if (!token) return;
    call<CertificateLinkPage>('GET', link(token)).then(
      (p) => {
        // In the language of the person's last visit; the toggle still works after.
        if (!languageSet.current) {
          languageSet.current = true;
          setLanguage(p.language);
        }
        setPage(p);
      },
      () => {
        setPage('gone');
      },
    );
  }, [token, setLanguage]);
  if (!token || page === 'gone') return <Screen title={t('certificate.notFound')} />;
  if (!page) return <Screen title={t('common.loading')} />;
  if (page.state !== 'open')
    return (
      <Screen eyebrow={page.siteName} title={t(`certificate.${page.state}.title`)}>
        <p className="text-lg">{t(`certificate.${page.state}.body`)}</p>
      </Screen>
    );
  return <UploadForm token={token} page={page} />;
}

function UploadForm({ token, page }: { token: string; page: CertificateLinkPage }) {
  const { t, language } = useCertificateI18n();
  const fileId = useId();
  const [file, setFile] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [expiresOn, setExpiresOn] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<CertificateLinkUploaded | null>(null);
  useEffect(() => {
    if (!done) return;
    const h = document.querySelector<HTMLElement>('main h1');
    if (!h) return;
    h.tabIndex = -1;
    h.focus();
  }, [done]);

  if (done)
    return (
      <Screen eyebrow={page.siteName} title={t('certificate.done.title', { name: page.firstName })}>
        <p className="text-lg">
          {t('certificate.done.body', {
            site: page.siteName,
            date: showDate(language, done.expiresOn),
          })}
        </p>
        <p>{t('certificate.done.next')}</p>
      </Screen>
    );

  const errors = {
    file: file ? undefined : t('document.fileRequired'),
    expiresOn: !expiresOn
      ? t('document.expiresOnRequired')
      : expiresOn < today()
        ? t('certificate.datePassed')
        : undefined,
  };

  const choose = async (picked: File | undefined) => {
    setFile(null);
    setFileError(null);
    if (!picked) return;
    setReading(true);
    try {
      const prepared = await prepareDocument(picked);
      if ('error' in prepared) {
        setFileError(
          t(prepared.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
        return;
      }
      setFile(await toBase64(prepared.blob));
    } catch {
      setFileError(t('document.fileUnreadable'));
    } finally {
      setReading(false);
    }
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    setError(null);
    if (!file || errors.file || errors.expiresOn || reading) return;
    setSaving(true);
    try {
      setDone(await call<CertificateLinkUploaded>('POST', link(token), { expiresOn, data: file }));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 400
          ? t('certificate.refused')
          : err instanceof ApiError && err.status === 410
            ? t('certificate.used.title')
            : t('certificate.failed'),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen
      eyebrow={page.siteName}
      title={t('certificate.title')}
      footer={
        <Button type="submit" form="certificate" disabled={saving || reading}>
          {saving ? t('certificate.saving') : t('certificate.save')}
        </Button>
      }
    >
      <form
        id="certificate"
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <p className="text-lg">
          {t('certificate.hello', { name: page.firstName, site: page.siteName })}
        </p>
        <p className="text-sm text-ink-muted">{t('certificate.onlyThis')}</p>
        {error && <Notice tone="warning">{error}</Notice>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fileId} className="text-sm font-medium">
            {t('document.file')}
          </label>
          <input
            id={fileId}
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => void choose(e.target.files?.[0])}
            aria-invalid={(showErrors && errors.file) || fileError ? true : undefined}
            aria-describedby={`${fileId}-error`}
            className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper p-2 text-base file:mr-3 file:rounded-(--radius-control) file:border-0 file:bg-surface file:px-3 file:py-2 file:font-medium"
          />
          <FieldError
            id={`${fileId}-error`}
            message={fileError ?? (showErrors ? errors.file : undefined)}
          />
        </div>
        <TextField
          type="date"
          label={t('document.expiresOn')}
          hint={t('document.expiresOnHint')}
          value={expiresOn}
          onChange={setExpiresOn}
          error={showErrors ? errors.expiresOn : undefined}
        />
      </form>
    </Screen>
  );
}
