// A document the site asks for, such as a certificate of insurance: a photo or
// PDF and its expiration date, on one screen. A certificate this phone uploaded
// before is offered again instead, while it is current (decision 0016).
import type { DocumentKind, EntryDocument, ExpiredDocuments } from '@app/shared';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';
import { prepareDocument, toBase64 } from '../ui/document-file.ts';
import { rememberedDocument } from './pass-store.ts';

/** What the visitor gives for one document: a new file, one on file, or nothing. */
export type GivenDocument =
  | { kind: DocumentKind; expiresOn: string; data: string }
  | { kind: DocumentKind; token: string }
  | null;

const today = () => new Intl.DateTimeFormat('en-CA').format(new Date());

const showDate = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

export function DocumentStep({
  eyebrow,
  logo,
  progress,
  kind,
  entryToken,
  remember,
  policy,
  initial,
  capReached = false,
  canContinue = true,
  noUpload,
  onBack,
  onNext,
}: {
  eyebrow: string;
  logo: { src: string; alt: string } | undefined;
  progress: string | undefined;
  kind: DocumentKind;
  entryToken: string;
  /** False on a shared kiosk: nothing is looked up or kept between visitors. */
  remember: boolean;
  policy: ExpiredDocuments;
  initial: GivenDocument;
  /**
   * The site would not take this file today (its daily upload limit): the
   * visitor goes on without it, and staff are told (decision 0048).
   */
  capReached?: boolean;
  /** False where the site blocks missing documents: the visitor sees staff instead. */
  canContinue?: boolean;
  /**
   * No upload here, and this said instead of the file field: the live demo
   * (decision 0049) and a staff preview (decision 0057) take no files.
   */
  noUpload?: string | undefined;
  onBack: () => void;
  onNext: (given: GivenDocument) => void;
}) {
  const { t, language } = useI18n();
  const fileId = useId();
  const [onFile, setOnFile] = useState<(EntryDocument & { token: string }) | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [file, setFile] = useState<{ name: string; data: string } | null>(
    initial && 'data' in initial ? { name: '', data: initial.data } : null,
  );
  const [expiresOn, setExpiresOn] = useState(
    initial && 'expiresOn' in initial ? initial.expiresOn : '',
  );
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  useEffect(() => {
    if (!remember) return;
    const token = rememberedDocument.get(entryToken, kind);
    if (!token) return;
    let current = true;
    api.documentOnFile(entryToken, token).then(
      (d) => {
        if (current) setOnFile({ ...d, token });
      },
      (e: unknown) => {
        // The site no longer holds it: stop offering it.
        if (e instanceof ApiError && e.code === 'not_found')
          rememberedDocument.clear(entryToken, kind);
      },
    );
    return () => {
      current = false;
    };
  }, [entryToken, kind, remember]);

  const onFileCurrent = onFile !== null && onFile.expiresOn >= today();
  const offerOnFile = onFile !== null && onFileCurrent && !replacing;
  const expired = expiresOn !== '' && expiresOn < today();
  const errors = {
    file: file ? undefined : t('document.fileRequired'),
    expiresOn: expiresOn ? undefined : t('document.expiresOnRequired'),
  };
  const blockedHere = expired && policy === 'block';

  const choose = async (picked: File | undefined) => {
    setFileError(null);
    if (!picked) return;
    setReading(true);
    try {
      const prepared = await prepareDocument(picked);
      if ('error' in prepared) {
        setFile(null);
        setFileError(
          t(prepared.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
        return;
      }
      setFile({ name: picked.name, data: await toBase64(prepared.blob) });
    } catch {
      setFile(null);
      setFileError(t('document.fileUnreadable'));
    } finally {
      setReading(false);
    }
  };

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (offerOnFile) {
      onNext({ kind, token: onFile.token });
      return;
    }
    if (errors.file || errors.expiresOn || blockedHere || !file) {
      setShowErrors(true);
      return;
    }
    onNext({ kind, expiresOn, data: file.data });
  };

  if (noUpload)
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        progress={progress}
        title={t(`document.${kind}.title`)}
        footer={
          <>
            <Button
              onClick={() => {
                onNext(null);
              }}
            >
              {t('common.continue')}
            </Button>
            <Button variant="secondary" onClick={onBack}>
              {t('common.back')}
            </Button>
          </>
        }
      >
        <Notice tone="info">
          <p className="text-lg">{noUpload}</p>
        </Notice>
      </Screen>
    );

  if (capReached)
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        progress={progress}
        title={t(`document.${kind}.title`)}
        footer={
          <>
            {canContinue && (
              <Button
                onClick={() => {
                  onNext(null);
                }}
              >
                {t('document.continueWithout')}
              </Button>
            )}
            <Button variant="secondary" onClick={onBack}>
              {t('common.back')}
            </Button>
          </>
        }
      >
        <Notice tone="warning">
          <p className="text-lg">
            {t(canContinue ? 'document.capReached' : 'document.capSeeStaff')}
          </p>
        </Notice>
      </Screen>
    );

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={t(`document.${kind}.title`)}
      footer={
        <>
          <Button type="submit" form="document" disabled={reading || blockedHere}>
            {t(offerOnFile ? 'document.useOnFile' : 'common.continue')}
          </Button>
          {offerOnFile && (
            <Button
              variant="secondary"
              onClick={() => {
                setReplacing(true);
              }}
            >
              {t('document.replace')}
            </Button>
          )}
          {!offerOnFile && policy === 'warn' && (
            <Button
              variant="secondary"
              onClick={() => {
                onNext(null);
              }}
            >
              {t('document.skip')}
            </Button>
          )}
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      <form id="document" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {offerOnFile ? (
          <Notice tone="info">
            {t('document.onFile', { date: showDate(language, onFile.expiresOn) })}
          </Notice>
        ) : (
          <>
            {onFile && !onFileCurrent && (
              <Notice tone="warning">
                {t('document.onFileExpired', { date: showDate(language, onFile.expiresOn) })}
              </Notice>
            )}
            <p>{t(`document.${kind}.intro`)}</p>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={fileId} className="text-sm font-medium">
                {t('document.file')}
              </label>
              <input
                id={fileId}
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => void choose(e.target.files?.[0])}
                aria-invalid={showErrors && errors.file ? true : undefined}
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
            {expired && (
              <Notice tone="warning">
                {t(policy === 'block' ? 'document.expiredBlock' : 'document.expiredWarn')}
              </Notice>
            )}
          </>
        )}
      </form>
    </Screen>
  );
}
