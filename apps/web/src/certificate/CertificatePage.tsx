// A contractor's new certificate of insurance, from the link in the expiry
// email (decision 0099). One screen: the file and its expiration date. It
// shows the person's first name and the site's name and nothing else, never
// signs anyone in and asks no screening questions. Where AI reading is on, the
// certificate is read as it is chosen and shown beside its file for the
// contractor to check before it is saved (decision 0109).
//
// Its own download, like the invite page: the visitor check-in's first
// download does not carry it.
import type {
  CertificateDetailsInput,
  CertificateDetailsSaved,
  CertificateLinkPage,
  CertificateLinkUploaded,
  CertificateReading,
  CertificateReadingResponse,
} from '@app/shared';
import { useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { useCertificateReading } from '../ui/certificate-reading.ts';
import { ApiError, call } from '../api.ts';
import { useCertificateI18n } from '../i18n/certificate.tsx';
import { prepareDocument, toBase64 } from '../ui/document-file.ts';
import { LinkCard, LinkScreen } from '../links/LinkScreen.tsx';
import { Button, FieldError, Notice, TextField } from '../ui/ui.tsx';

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
  if (!token || page === 'gone') return <LinkScreen title={t('certificate.notFound')} />;
  if (!page) return <LinkScreen title={t('common.loading')} />;
  if (page.state !== 'open')
    return (
      <LinkScreen
        eyebrow={page.siteName}
        title={t(`certificate.${page.state}.title`)}
        lede={<p>{t(`certificate.${page.state}.body`)}</p>}
      />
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
  // Reading the certificate (decision 0109): never waited for.
  const readingId = useId();
  const postReading = useCallback(
    (data: string) => call<CertificateReadingResponse>('POST', `${link(token)}/readings`, { data }),
    [token],
  );
  const certificate = useCertificateReading(page.aiReading, postReading);
  const [prefilled, setPrefilled] = useState<string | null>(null);
  const typedDate = useRef(expiresOn);
  useEffect(() => {
    typedDate.current = expiresOn;
  }, [expiresOn]);
  const onRead = useCallback((r: CertificateReading) => {
    if (r.expiresOn && typedDate.current === '') {
      setExpiresOn(r.expiresOn);
      setPrefilled(r.expiresOn);
    }
  }, []);
  useEffect(() => {
    if (!done) return;
    const h = document.querySelector<HTMLElement>('main h1');
    if (!h) return;
    h.tabIndex = -1;
    h.focus();
  }, [done]);

  if (done)
    return (
      <LinkScreen
        eyebrow={page.siteName}
        title={t('certificate.done.title', { name: page.firstName })}
        lede={
          <>
            <p className="text-ink">
              {t('certificate.done.body', {
                site: page.siteName,
                date: showDate(language, done.expiresOn),
              })}
            </p>
            <p className="text-base">{t('certificate.done.next')}</p>
          </>
        }
      />
    );

  // Under the date once the file was read: filled in from it, or not readable.
  const readNote =
    certificate.state?.status !== 'read'
      ? null
      : prefilled !== null && expiresOn === prefilled
        ? ('filled' as const)
        : certificate.state.reading.expiresOn === null && expiresOn === ''
          ? ('unclear' as const)
          : null;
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
    certificate.reset();
    if (prefilled !== null && typedDate.current === prefilled) setExpiresOn('');
    setPrefilled(null);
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
      certificate.start(prepared.blob, onRead);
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
    const checked = certificate.state?.status === 'read' ? certificate.state : null;
    try {
      const uploaded = await call<CertificateLinkUploaded>('POST', link(token), {
        expiresOn,
        data: file,
      });
      // What the contractor checked, once the certificate is saved; never waited for.
      if (checked) {
        const details: CertificateDetailsInput = { ...checked.values, expiresOn };
        void call<CertificateDetailsSaved>(
          'POST',
          `${link(token)}/readings/${encodeURIComponent(checked.reading.id)}`,
          details,
        ).catch(() => undefined);
      }
      setDone(uploaded);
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
    <LinkScreen
      eyebrow={page.siteName}
      title={t('certificate.title')}
      lede={
        <>
          <p className="text-ink">
            {t('certificate.hello', { name: page.firstName, site: page.siteName })}
          </p>
          <p className="text-base">{t('certificate.onlyThis')}</p>
        </>
      }
      footer={
        <Button type="submit" form="certificate" disabled={saving || reading}>
          {saving ? t('certificate.saving') : t('certificate.save')}
        </Button>
      }
    >
      <LinkCard>
        <form
          id="certificate"
          onSubmit={(e) => void submit(e)}
          noValidate
          className="flex flex-col gap-5"
        >
          {error && <Notice tone="warning">{error}</Notice>}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fileId} className="text-sm font-semibold">
              {t('document.file')}
            </label>
            <input
              id={fileId}
              type="file"
              accept="image/*,application/pdf"
              onChange={(e) => void choose(e.target.files?.[0])}
              aria-invalid={(showErrors && errors.file) || fileError ? true : undefined}
              aria-describedby={`${fileId}-error`}
              className="field w-full min-w-0 py-1.5 pl-1.5 file:mr-3 file:min-h-9 file:rounded-full file:border file:border-field file:bg-paper file:px-4 file:font-semibold file:text-ink"
            />
            <FieldError
              id={`${fileId}-error`}
              message={fileError ?? (showErrors ? errors.file : undefined)}
            />
            {certificate.state?.status === 'reading' && !fileError && (
              <certificate.state.ui.ReadingStatus />
            )}
          </div>
          <TextField
            type="date"
            label={t('document.expiresOn')}
            hint={t('document.expiresOnHint')}
            value={expiresOn}
            onChange={setExpiresOn}
            error={showErrors ? errors.expiresOn : undefined}
            describedBy={readNote ? readingId : undefined}
          />
          {readNote && certificate.state?.status === 'read' && (
            <certificate.state.ui.ExpiresReadNote id={readingId} filled={readNote === 'filled'} />
          )}
          {certificate.state?.status === 'read' && (
            <certificate.state.ui.ReadingPanel
              file={certificate.state.file}
              read={certificate.state.reading.read}
              values={certificate.state.values}
              onChange={certificate.setValues}
            />
          )}
        </form>
      </LinkCard>
    </LinkScreen>
  );
}
