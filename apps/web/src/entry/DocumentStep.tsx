// A document the site asks for, such as a certificate of insurance: a photo or
// PDF and its expiration date, on one screen. A certificate this phone uploaded
// before is offered again instead, while it is current (decision 0016). At
// another site, a certificate kept on this phone is offered while current by
// that site's date, and sent as that site's own copy (decision 0096). Where
// AI reading is on, a new certificate is read as it is chosen, and what was
// read is shown beside it for the visitor to check (decision 0109).
import type {
  CertificateReading,
  DocumentKind,
  EntryDocument,
  EntryUploadRequest,
  ExpiredDocuments,
  UploadMode,
  UploadTicket,
} from '@app/shared';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';
import { prepareDocument, toBase64 } from '../ui/document-file.ts';
import { rememberedDocument } from './pass-store.ts';
import {
  prefetchUploadEngine,
  startUpload,
  uploadSlots,
  useUploadSlot,
  useUploadState,
  type DirectUpload,
  type UploadSource,
} from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import type { KeptFile } from './kept-files.ts';
import type * as KeptUi from './KeptFile.tsx';
import { entrySlot } from './upload-notes.ts';
import { useCertificateReading } from '../ui/certificate-reading.ts';

type KeptModule = typeof KeptUi;
import { bounded } from './kiosk-queue.ts';

/** No answer in time: see `ticketedInTime`. */
const SLOW = Symbol('no answer in 8 seconds');

/**
 * The upload's id; null when issuing it failed; SLOW when it got no answer
 * in 8 seconds (decisions 0072, 0124): on weak Wi-Fi a request may hang
 * rather than fail. The 8 seconds start again each time the upload moves on
 * (the file made ready, the issue sent), so only the network's silence counts.
 */
const ticketedInTime = (upload: DirectUpload): Promise<string | null | typeof SLOW> =>
  bounded(
    ({ moving, signal }) => {
      const stop = upload.subscribe(moving);
      signal.addEventListener('abort', stop, { once: true });
      return upload.ticketed().finally(stop);
    },
    { visitor: true },
  ).catch(() => SLOW);

/** What the visitor gives for one document: a new file, one on file, or nothing. */
export type GivenDocument =
  | { kind: DocumentKind; expiresOn: string; data: string }
  // Sent to the file store (decision 0058); the expiry was given with the upload.
  | { kind: DocumentKind; expiresOn: string; uploadId: string }
  | { kind: DocumentKind; token: string }
  | null;

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Today by the site's own date, as the server counts expiry; the phone's without a zone. */
const today = (timezone?: string) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat('en-CA').format(new Date());
  }
};

const showDate = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** A chosen file once set up: its upload, kept on the tablet with no connection, or nothing. */
type Chosen = DirectUpload | { data: string } | null;

export function DocumentStep({
  eyebrow,
  logo,
  progress,
  kind,
  entryToken,
  remember,
  timezone,
  policy,
  initial,
  capReached = false,
  canContinue = true,
  uploads = 'inline',
  aiReading = false,
  notice,
  onCapReached,
  onNoConnection,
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
  /** The site's time zone: a document's expiry is counted by the site's date. */
  timezone?: string | undefined;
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
  /**
   * A new certificate is read as it is chosen (decision 0109). Never waited
   * for: until it is back, or when nothing was read, the form is today's.
   */
  aiReading?: boolean;
  /** A sign-in problem to show here (it may be sent from this step). */
  notice?: ReactNode;
  /** direct only: the site would not take the file today (decision 0048). */
  onCapReached?: (canContinue: boolean) => void;
  /**
   * direct only, on a kiosk tablet (decision 0090): the file could not be sent
   * for want of a connection. The tablet then keeps the file itself, and the
   * step goes on with it as if it had been chosen with no signal.
   */
  onNoConnection?: (() => void) | undefined;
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
  // Reading the certificate (decision 0109): never with an invite's own files
  // (decision 0088) or where no file is taken.
  const readingId = useId();
  const postReading = useCallback(
    (data: string) => api.entryCertificateReading(entryToken, data),
    [entryToken],
  );
  const reads = aiReading && !files && !noUpload;
  const certificate = useCertificateReading(reads, postReading);
  // The date filled in from the reading, while the visitor has not changed it.
  const [prefilled, setPrefilled] = useState<string | null>(null);
  const typedDate = useRef(expiresOn);
  useEffect(() => {
    typedDate.current = expiresOn;
  }, [expiresOn]);
  /** A reading is back: the date is filled in only when it was read clearly and none was typed. */
  const onRead = useCallback((r: CertificateReading) => {
    if (r.expiresOn && typedDate.current === '') {
      setExpiresOn(r.expiresOn);
      setPrefilled(r.expiresOn);
    }
  }, []);
  /** A new file: any earlier reading, and a date filled in from it, are forgotten. */
  const forgetReading = () => {
    certificate.reset();
    if (prefilled !== null && typedDate.current === prefilled) setExpiresOn('');
    setPrefilled(null);
  };
  /** Going on with a new file: what the visitor checked is sent with it, never waited for. */
  const nextWithFile = (given: Exclude<GivenDocument, null | { token: string }>) => {
    const s = certificate.state;
    if (s?.status === 'read')
      void api
        .entryCertificateConfirm(entryToken, s.reading.id, {
          ...s.values,
          expiresOn: given.expiresOn,
        })
        .catch(() => undefined);
    onNext(given);
  };
  // Direct uploads (decision 0058): the file is on its way the moment it is chosen.
  // A kiosk that found it has no connection keeps the file itself from then
  // on, whatever the site's mode (decision 0090).
  const [keptHere, setKeptHere] = useState(false);
  const direct = uploads === 'direct' && !keptHere;
  const slot = files?.slot ?? entrySlot(entryToken, kind);
  const upload = useUploadSlot(slot);
  const uploadState = useUploadState(direct ? upload : null);
  const [sendFailed, setSendFailed] = useState(false);
  // A file just chosen and still being made ready (a photo shrunk, or its
  // upload set up while the sending code is on its way): Continue stays
  // tappable and says so, and a tap waits for it, never dropped
  // (decision 0058, addendum).
  const pending = useRef<Promise<Chosen> | null>(null);
  const [preparing, setPreparing] = useState(false);
  // Continue was tapped while the file was being made ready: it goes on once it is.
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    // The sending code, fetched as the step opens rather than at the first file.
    if (direct) prefetchUploadEngine();
  }, [direct]);
  useEffect(() => {
    // A file from an earlier visitor on a shared tablet, or an earlier round:
    // not this one's. Forgotten here, never stopped.
    if (direct && !(initial && 'uploadId' in initial)) uploadSlots.release(slot);
    // Only on arrival at the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sourceFor = useCallback(
    (expiry: string): UploadSource =>
      files
        ? { issue: (f) => files.issue({ kind, expiresOn: expiry, ...f }), reissue: files.reissue }
        : {
            issue: (f) => api.entryUpload(entryToken, { kind, expiresOn: expiry, ...f }),
            reissue: (uploadId) => api.entryUploadRetry(entryToken, uploadId),
          },
    [entryToken, kind, files],
  );
  const source = useMemo(() => sourceFor(expiresOn), [sourceFor, expiresOn]);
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

  // A certificate kept on this phone from another site (decision 0096): only
  // on a visitor's own phone, where this site holds none on file for it, and
  // nothing was given yet. Its code and words are fetched only here.
  const [kept, setKept] = useState<{ file: KeptFile; ui: KeptModule } | null>(null);
  const [keptUi, setKeptUi] = useState<KeptModule | null>(null);
  const [forgotten, setForgotten] = useState(false);
  // Once the visitor starts on a file or a date, the offer never takes the screen.
  const touched = useRef(false);
  useEffect(() => {
    if (!remember || !timezone || files || noUpload || initial) return;
    if (rememberedDocument.get(entryToken, kind)) return;
    let current = true;
    import('./KeptFile.tsx').then(
      (ui) =>
        ui.offerable(kind, timezone).then((file) => {
          if (current && file && !touched.current) setKept({ file, ui });
        }),
      () => undefined,
    );
    return () => {
      current = false;
    };
    // Only on arrival at the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendKept = async (k: KeptFile) => {
    setSendFailed(false);
    setExpiresOn(k.expiresOn);
    setReading(true);
    try {
      const picked = new File([k.file], 'certificate', { type: k.file.type });
      if (!direct) {
        onNext({ kind, expiresOn: k.expiresOn, data: await toBase64(k.file) });
        return;
      }
      // The normal upload, as if chosen now: the server hashes and keeps its own copy.
      const next = await startUpload(picked);
      uploadSlots.set(slot, next);
      next.ensure(k.expiresOn, sourceFor(k.expiresOn));
      const uploadId = await ticketedInTime(next);
      if (typeof uploadId === 'string') {
        onNext({ kind, expiresOn: k.expiresOn, uploadId });
        return;
      }
      // Not sent: the form, with the file and its date in place, says why.
      setKeptUi(kept?.ui ?? null);
      setKept(null);
      if (next.state.error !== 'cap') setSendFailed(true);
    } finally {
      setReading(false);
    }
  };

  const onFileCurrent = onFile !== null && onFile.expiresOn >= today(timezone);
  const offerOnFile = onFile !== null && onFileCurrent && !replacing;
  const expired = expiresOn !== '' && expiresOn < today(timezone);
  const hasFile = direct ? upload !== undefined : file !== null;
  const errors = {
    file: hasFile ? undefined : t('document.fileRequired'),
    expiresOn: expiresOn ? undefined : t('document.expiresOnRequired'),
  };
  const blockedHere = expired && policy === 'block';
  // Under the date once the file was read: filled in from it (until changed),
  // or a coverage's date could not be read, so the visitor types it.
  const readNote =
    certificate.state?.status !== 'read'
      ? null
      : prefilled !== null && expiresOn === prefilled
        ? ('filled' as const)
        : certificate.state.reading.expiresOn === null && expiresOn === ''
          ? ('unclear' as const)
          : null;

  // The file last chosen: a kiosk that loses its signal keeps it itself (decision 0090).
  const lastPicked = useRef<File | null>(null);
  /** The file read for sending inside the sign-in, or null with the reason shown. */
  const readInline = async (picked: File): Promise<string | null> => {
    try {
      const prepared = await prepareDocument(picked);
      if ('error' in prepared) {
        setFile(null);
        setFileError(
          t(prepared.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
        return null;
      }
      const data = await toBase64(prepared.blob);
      setFile({ name: picked.name, data });
      certificate.start(prepared.blob, onRead);
      return data;
    } catch {
      setFile(null);
      setFileError(t('document.fileUnreadable'));
      return null;
    }
  };

  /** Continue waits for the file being made ready from here (`started`), never drops a tap. */
  const prepare = async (started: Promise<Chosen>): Promise<Chosen> => {
    pending.current = started;
    setPreparing(true);
    try {
      return await started;
    } finally {
      if (pending.current === started) {
        pending.current = null;
        setPreparing(false);
      }
    }
  };

  const choose = async (picked: File | undefined) => {
    touched.current = true;
    setFileError(null);
    setSendFailed(false);
    forgetReading();
    if (!picked) return;
    setPickedName(picked.name);
    lastPicked.current = picked;
    if (direct) {
      const started: Promise<Chosen> = startUpload(picked).then(
        (made) => {
          uploadSlots.set(slot, made);
          if (isDay(expiresOn)) made.ensure(expiresOn, source);
          // Read from the exact bytes that are uploaded, so the two are tied together.
          void made.sentFile().then((sent) => {
            if (sent) certificate.start(sent, onRead);
          });
          return made;
        },
        async () => {
          // The sending code itself could not be fetched: no connection.
          if (onNoConnection) {
            onNoConnection();
            setKeptHere(true);
            const data = await readInline(picked);
            return data ? { data } : null;
          }
          setSendFailed(true);
          return null;
        },
      );
      const next = await prepare(started);
      if (!next || 'data' in next) return;
      const failed = await next.ready();
      if (failed.error === 'tooLarge' || failed.error === 'unreadable') {
        uploadSlots.clear(slot);
        setFileError(
          t(failed.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
      }
      return;
    }
    await prepare(readInline(picked).then((data) => (data ? { data } : null)));
  };

  /** The chosen file's upload: issued, then on to the next step. */
  const send = (chosen: DirectUpload | undefined) => {
    if (!chosen || errors.expiresOn || blockedHere) {
      setReading(false);
      setShowErrors(true);
      return;
    }
    // Waits only for the upload to be issued (a quick answer), never for the
    // file itself to arrive: that goes on in the background.
    setReading(true);
    chosen.ensure(expiresOn, source);
    // No answer in the sign-in's 8 seconds (decisions 0072, 0124) is no
    // connection too: a request on weak Wi-Fi may hang rather than fail.
    void ticketedInTime(chosen).then(async (uploadId) => {
      setReading(false);
      if (typeof uploadId === 'string') nextWithFile({ kind, expiresOn, uploadId });
      else if (
        (uploadId === SLOW || chosen.state.error === 'network') &&
        onNoConnection &&
        lastPicked.current
      ) {
        // A kiosk with no signal: the tablet keeps the file and goes on (decision 0090).
        onNoConnection();
        setKeptHere(true);
        setReading(true);
        const data = await readInline(lastPicked.current);
        setReading(false);
        if (data) nextWithFile({ kind, expiresOn, data });
      } else if (chosen.state.error !== 'cap') setSendFailed(true);
    });
  };

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (offerOnFile) {
      onNext({ kind, token: onFile.token });
      return;
    }
    // A file chosen a moment ago and still being made ready: go on once it is.
    // Nothing is dropped: a file that could not be used says why under it.
    const waiting = pending.current;
    if (waiting) {
      setQueued(true);
      setReading(true);
      void waiting.then((made) => {
        setQueued(false);
        if (made && !('data' in made)) {
          send(made);
          return;
        }
        setReading(false);
        if (!made) {
          setShowErrors(true);
          return;
        }
        // Sent inside the sign-in: no file store, or a kiosk with no connection
        // keeping it (decision 0090).
        if (errors.expiresOn || blockedHere) setShowErrors(true);
        else nextWithFile({ kind, expiresOn, data: made.data });
      });
      return;
    }
    if (direct) {
      send(upload);
      return;
    }
    if (errors.file || errors.expiresOn || blockedHere || !file) {
      setShowErrors(true);
      return;
    }
    nextWithFile({ kind, expiresOn, data: file.data });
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

  if (kept && !offerOnFile) {
    const { KeptOffer } = kept.ui;
    return (
      <KeptOffer
        eyebrow={eyebrow}
        logo={logo}
        progress={progress}
        kept={kept.file}
        busy={reading}
        notice={notice}
        onUse={() => void sendKept(kept.file)}
        onOther={() => {
          setKeptUi(kept.ui);
          setKept(null);
        }}
        onForget={() => {
          void kept.ui.forgetFiles().then(() => {
            setKeptUi(kept.ui);
            setForgotten(true);
            setKept(null);
          });
        }}
        onBack={onBack}
      />
    );
  }

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={t(`document.${kind}.title`)}
      footer={
        <>
          <Button type="submit" form="document" disabled={reading || blockedHere} busy={preparing}>
            {t(
              preparing
                ? 'upload.preparing'
                : offerOnFile
                  ? 'document.useOnFile'
                  : 'common.continue',
            )}
          </Button>
          {/* Out of the layout: says, politely, that the tap was taken. In
              place (empty) from the moment a file is chosen, so it is announced. */}
          {pickedName !== null && (
            <p role="status" className="sr-only">
              {queued ? t('document.preparingQueued') : ''}
            </p>
          )}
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
        {forgotten && keptUi && <keptUi.Forgotten />}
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
                  the real field is kept, visually hidden in this label, worded in the page's. */}
              <label className="relative flex min-h-(--spacing-touch) w-full min-w-0 cursor-pointer items-center gap-3 rounded-(--radius-control) border border-field bg-paper p-2 text-base has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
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
                  className="sr-only"
                />
              </label>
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
              {/* Its line is kept while the file is read, shown or not, so nothing
                  below it (Continue included) moves as "Reading…" comes and goes. */}
              {reads && pickedName !== null && (
                <div className="min-h-5">
                  {certificate.state?.status === 'reading' && !fileError && (
                    <certificate.state.ui.ReadingStatus />
                  )}
                </div>
              )}
            </div>
            <TextField
              type="date"
              label={t('document.expiresOn')}
              hint={t('document.expiresOnHint')}
              value={expiresOn}
              onChange={(v) => {
                touched.current = true;
                setExpiresOn(v);
              }}
              error={showErrors ? errors.expiresOn : undefined}
              describedBy={readNote ? readingId : undefined}
            />
            {readNote && certificate.state?.status === 'read' && (
              <certificate.state.ui.ExpiresReadNote id={readingId} filled={readNote === 'filled'} />
            )}
            {expired && (
              <Notice tone="warning">
                {t(policy === 'block' ? 'document.expiredBlock' : 'document.expiredWarn')}
              </Notice>
            )}
            {certificate.state?.status === 'read' && (
              <certificate.state.ui.ReadingPanel
                file={certificate.state.file}
                read={certificate.state.reading.read}
                values={certificate.state.values}
                onChange={certificate.setValues}
              />
            )}
          </>
        )}
      </form>
    </Screen>
  );
}
