// A document the site asks for, such as a certificate of insurance: a photo or
// PDF and its expiration date, on one screen. A certificate this phone uploaded
// before is offered again instead, while it is current (decision 0016).
import type {
  DocumentKind,
  EntryDocument,
  EntryUploadRequest,
  ExpiredDocuments,
  UploadMode,
  UploadTicket,
} from '@app/shared';
import { useEffect, useId, useMemo, useState, type ReactNode, type SyntheticEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';
import { prepareDocument, toBase64 } from '../ui/document-file.ts';
import { rememberedDocument } from './pass-store.ts';
import {
  startUpload,
  uploadSlots,
  useUploadSlot,
  useUploadState,
  type UploadSource,
} from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { entrySlot } from './upload-notes.ts';

/** What the visitor gives for one document: a new file, one on file, or nothing. */
export type GivenDocument =
  | { kind: DocumentKind; expiresOn: string; data: string }
  // Sent to the file store (decision 0058); the expiry was given with the upload.
  | { kind: DocumentKind; expiresOn: string; uploadId: string }
  | { kind: DocumentKind; token: string }
  | null;

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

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
  uploads = 'inline',
  notice,
  onCapReached,
  noUpload,
  files,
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
  /** How the file is sent: to the file store as soon as it is chosen, or with the sign-in. */
  uploads?: UploadMode;
  /** A sign-in problem to show here (it may be sent from this step). */
  notice?: ReactNode;
  /** direct only: the site would not take the file today (decision 0048). */
  onCapReached?: (canContinue: boolean) => void;
  /**
   * No upload here, and this said instead of the file field: the live demo
   * (decision 0049) and a staff preview (decision 0057) take no files.
   */
  noUpload?: string | undefined;
  /**
   * Where a file is sent, when not to the QR code's own upload route: the
   * invite page's (decision 0088). Its own slot, so the two never mix.
   */
  files?: {
    slot: string;
    issue: (request: EntryUploadRequest) => Promise<UploadTicket>;
    reissue: (uploadId: string) => Promise<UploadTicket>;
  };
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
  // The chosen file's name, shown in the page's language (not the browser's).
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  // Direct uploads (decision 0058): the file is on its way the moment it is chosen.
  const direct = uploads === 'direct';
  const slot = files?.slot ?? entrySlot(entryToken, kind);
  const upload = useUploadSlot(slot);
  const uploadState = useUploadState(direct ? upload : null);
  const [sendFailed, setSendFailed] = useState(false);
  useEffect(() => {
    // A file from an earlier visitor on a shared tablet, or an earlier round:
    // not this one's. Forgotten here, never stopped.
    if (direct && !(initial && 'uploadId' in initial)) uploadSlots.release(slot);
    // Only on arrival at the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const source = useMemo<UploadSource>(
    () =>
      files
        ? { issue: (f) => files.issue({ kind, expiresOn, ...f }), reissue: files.reissue }
        : {
            issue: (f) => api.entryUpload(entryToken, { kind, expiresOn, ...f }),
            reissue: (uploadId) => api.entryUploadRetry(entryToken, uploadId),
          },
    [entryToken, kind, expiresOn, files],
  );
  // Issued once there is a file and a full date; again if the date changes
  // (the expiry is given with the upload). Briefly delayed while it is typed.
  useEffect(() => {
    if (!direct || !upload || !isDay(expiresOn)) return;
    const timer = setTimeout(() => {
      upload.ensure(expiresOn, source);
    }, 600);
    return () => {
      clearTimeout(timer);
    };
  }, [direct, upload, expiresOn, source]);
  const capped = uploadState?.phase === 'failed' && uploadState.error === 'cap';
  const cappedCanContinue = uploadState?.canContinue !== false;
  useEffect(() => {
    if (capped) onCapReached?.(cappedCanContinue);
  }, [capped, cappedCanContinue, onCapReached]);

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
  const hasFile = direct ? upload !== undefined : file !== null;
  const errors = {
    file: hasFile ? undefined : t('document.fileRequired'),
    expiresOn: expiresOn ? undefined : t('document.expiresOnRequired'),
  };
  const blockedHere = expired && policy === 'block';

  const choose = async (picked: File | undefined) => {
    setFileError(null);
    setSendFailed(false);
    if (!picked) return;
    setPickedName(picked.name);
    if (direct) {
      const next = await startUpload(picked);
      uploadSlots.set(slot, next);
      if (isDay(expiresOn)) next.ensure(expiresOn, source);
      const failed = await next.ready();
      if (failed.error === 'tooLarge' || failed.error === 'unreadable') {
        uploadSlots.clear(slot);
        setFileError(
          t(failed.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
      }
      return;
    }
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
    if (direct) {
      if (errors.file || errors.expiresOn || blockedHere || !upload) {
        setShowErrors(true);
        return;
      }
      // Waits only for the upload to be issued (a quick answer), never for the
      // file itself to arrive: that goes on in the background.
      setReading(true);
      upload.ensure(expiresOn, source);
      void upload.ticketed().then((uploadId) => {
        setReading(false);
        if (uploadId) onNext({ kind, expiresOn, uploadId });
        else if (upload.state.error !== 'cap') setSendFailed(true);
      });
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
        {notice && <Notice tone="warning">{notice}</Notice>}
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
              <label id={`${fileId}-label`} htmlFor={fileId} className="text-sm font-medium">
                {t('document.file')}
              </label>
              {/* The browser words its own file field in the browser's language:
                  the real field is kept, see-through over this one, worded in the page's. */}
              <div className="relative flex min-h-(--spacing-touch) w-full min-w-0 items-center gap-3 rounded-(--radius-control) border border-field bg-paper p-2 text-base has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
                <span
                  id={`${fileId}-choose`}
                  aria-hidden
                  className="shrink-0 rounded-(--radius-control) bg-surface px-3 py-2 font-medium"
                >
                  {t('document.chooseFile')}
                </span>
                <span id={`${fileId}-name`} className="min-w-0 truncate">
                  {(!fileError && pickedName) || t('document.noFile')}
                </span>
                <input
                  id={fileId}
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={(e) => void choose(e.target.files?.[0])}
                  aria-invalid={showErrors && errors.file ? true : undefined}
                  aria-labelledby={`${fileId}-label ${fileId}-choose`}
                  aria-describedby={`${fileId}-name ${fileId}-error`}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
              </div>
              <FieldError
                id={`${fileId}-error`}
                message={fileError ?? (showErrors ? errors.file : undefined)}
              />
              {direct && upload && uploadState && !fileError && !capped && (
                <UploadStatus
                  state={uploadState}
                  labels={{
                    preparing: t('upload.preparing'),
                    uploading: (percent) => t('upload.uploading', { percent }),
                    saved: t('upload.saved'),
                    failed: t('upload.failed'),
                    retry: t('upload.retry'),
                  }}
                  failedMessage={t('upload.failedNetwork')}
                  onRetry={() => {
                    setSendFailed(false);
                    upload.retry();
                  }}
                />
              )}
              {sendFailed && uploadState?.phase !== 'failed' && (
                <Notice tone="warning">{t('upload.failedNetwork')}</Notice>
              )}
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
