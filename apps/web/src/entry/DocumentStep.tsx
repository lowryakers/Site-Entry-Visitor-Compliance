// A document the site asks for, such as a certificate of insurance: a photo or
// PDF and its expiration date, on one screen. A certificate this phone uploaded
// before is offered again instead, while it is current (decision 0016).
import type { DocumentKind, EntryDocument, ExpiredDocuments } from '@app/shared';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';
import { rememberedDocument } from './pass-store.ts';

/** The largest file sent; matches the API's limit (DOCUMENT_MAX_BYTES). */
const MAX_BYTES = 8 * 1024 * 1024;
/** Photos are shrunk to this many pixels on their longer side: plenty to read, small to send. */
const PHOTO_MAX_EDGE = 2000;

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

async function toBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('unreadable'));
    };
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** A phone photo is several megabytes; re-encoded smaller it sends in a moment on a weak signal. */
async function prepare(file: File): Promise<Blob> {
  if (file.type === 'application/pdf') return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('unreadable'));
      },
      'image/jpeg',
      0.85,
    );
  });
}

export function DocumentStep({
  eyebrow,
  logo,
  progress,
  kind,
  entryToken,
  remember,
  policy,
  initial,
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
      const blob = await prepare(picked);
      if (blob.size > MAX_BYTES) {
        setFile(null);
        setFileError(t('document.fileTooLarge'));
        return;
      }
      setFile({ name: picked.name, data: await toBase64(blob) });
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
