// One visit in full: who, when, what they were asked, and every agreement they
// signed, in the language they signed it, with the fingerprint of the exact words.
import type {
  CertificateReading,
  CertificateReview,
  UploadMode,
  VisitDetail,
  VisitDocument,
} from '@app/shared';
import { localize, SIGNATURE_VIEWBOX } from '@app/shared/locale';
import { useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import {
  useCertificateReading,
  type CertificateReadingState,
  type ReadingUi,
} from '../ui/certificate-reading.ts';
import type { ReadingValues } from '../ui/CertificateReading.tsx';
import {
  startUpload,
  useUploadState,
  type DirectUpload,
  type UploadSource,
} from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { Link } from 'wouter';
import { ApiError } from '../api.ts';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { prepareDocument } from '../ui/document-file.ts';
import { Button, FieldError, Notice, TextField } from '../ui/ui.tsx';
import { formatDate, formatDateTime, formatDay, visitStatus } from './format.ts';

export function VisitPage({
  visitId,
  canEdit = false,
  uploads = 'inline',
  aiReading = false,
}: {
  visitId: string;
  canEdit?: boolean;
  /** How a late file is sent: to the file store first, or with the request (decision 0058). */
  uploads?: UploadMode;
  /** Certificates are read as they are added, and can be checked here (decision 0109). */
  aiReading?: boolean;
}) {
  const { t, language } = useStaffI18n();
  const [visit, setVisit] = useState<VisitDetail | null>(null);
  // 'missing': no such visit on this site (a wrong or old link). 'failed': no answer.
  const [failed, setFailed] = useState<'missing' | 'failed' | null>(null);

  useEffect(() => {
    staffApi.visit(visitId).then(setVisit, (err: unknown) => {
      setFailed(err instanceof ApiError && err.status === 404 ? 'missing' : 'failed');
    });
  }, [visitId]);

  if (failed === 'missing')
    return (
      <>
        <Notice tone="warning">{t('visit.notFound')}</Notice>
        <Link
          href="/visits"
          className="self-start font-semibold text-accent underline underline-offset-4"
        >
          {t('visit.back')}
        </Link>
      </>
    );
  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!visit) return <p>{t('common.loading')}</p>;

  return (
    <>
      <Link
        href="/visits"
        className="text-sm font-medium text-accent underline underline-offset-4 print:hidden"
      >
        ← {t('visit.back')}
      </Link>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 className="text-[1.75rem] leading-tight [overflow-wrap:anywhere] sm:text-[2rem]">
          {visit.visitorName}
        </h1>
        <p className="text-ink-muted">
          {[localize(visit.visitorTypeName, language), visit.company, visit.locationName]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <dl className="grid gap-3 tabular-nums sm:grid-cols-2">
        <div>
          <dt className="text-sm text-ink-muted">{t('visit.signedIn')}</dt>
          <dd>{formatDateTime(language, visit.signedInAt)}</dd>
        </div>
        <div>
          <dt className="text-sm text-ink-muted">{t('visit.status')}</dt>
          <dd>
            {visit.signedOutAt && visit.signedOutMethod !== 'auto'
              ? `${formatDateTime(language, visit.signedOutAt)} · `
              : ''}
            {visitStatus(t, visit)}
          </dd>
        </div>
        {visit.hostName && (
          <div>
            <dt className="text-sm text-ink-muted">{t('visit.host')}</dt>
            <dd>{visit.hostName}</dd>
          </div>
        )}
        {(visit.email ?? visit.phone) && (
          <div>
            <dt className="text-sm text-ink-muted">{t('visit.contact')}</dt>
            <dd>{[visit.email, visit.phone].filter(Boolean).join(' · ')}</dd>
          </div>
        )}
      </dl>

      {visit.documents.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t('documents.title')}</h2>
          {visit.documents.map((d) => (
            <DocumentRow
              key={d.kind}
              visitId={visit.id}
              document={d}
              canAdd={canEdit}
              uploads={uploads}
              aiReading={aiReading}
              onAdded={setVisit}
            />
          ))}
        </section>
      )}

      {visit.answers.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t('visit.answers')}</h2>
          <dl className="flex flex-col gap-2">
            {visit.answers.map((a) => (
              <div key={a.key}>
                <dt className="text-sm text-ink-muted">{localize(a.label, language)}</dt>
                <dd>
                  {a.screening
                    ? t('visit.screeningPassed')
                    : a.answerLabel
                      ? localize(a.answerLabel, language)
                      : a.answer === 'yes'
                        ? t('questions.yes')
                        : a.answer === 'no'
                          ? t('questions.no')
                          : (a.answer ?? t('visit.noAnswer'))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {visit.videoNotWatched === 'offline' && (
        // Signed in on a kiosk with no signal: the video could not play (decision 0090).
        <p className="font-semibold text-danger" data-testid="video-offline">
          {t('visit.videoOffline')}
        </p>
      )}
      {visit.safetyVideo && (
        // The site's safety video watch it was signed in with (decision 0089).
        <p data-testid="visit-video">
          <span className="font-semibold">
            {t('visit.video', {
              n: visit.safetyVideo.version,
              at: formatDateTime(language, visit.safetyVideo.watchedAt),
            })}
          </span>
          <span className="block text-sm text-ink-muted">
            {t(
              visit.safetyVideo.earlierVisit
                ? 'visit.video.earlier'
                : visit.safetyVideo.place === 'invite'
                  ? 'visit.video.invite'
                  : 'visit.video.gate',
            )}
          </span>
        </p>
      )}
      {visit.signatures.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('visit.signatures')}</h2>
          {visit.signatures.map((s) => (
            <article
              key={`${s.agreementTitle.en}-${s.signedAt}`}
              className="flex flex-col gap-2 rounded-(--radius-control) border border-line p-4"
            >
              <h3 className="font-semibold">
                {localize(s.agreementTitle, s.language)}{' '}
                <span className="font-normal text-ink-muted">
                  · {t('visit.revision', { n: s.revision })} · {t(`visit.language.${s.language}`)}
                </span>
              </h3>
              {s.drawing ? (
                <svg
                  role="img"
                  aria-label={s.signedName}
                  viewBox={`0 0 ${SIGNATURE_VIEWBOX.width} ${SIGNATURE_VIEWBOX.height}`}
                  className="aspect-[3/1] w-full max-w-sm rounded-(--radius-control) bg-surface"
                >
                  <path
                    d={s.drawing}
                    fill="none"
                    className="stroke-ink"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <p className="text-sm text-ink-muted">{t('visit.typedOnly')}</p>
              )}
              <p className="text-lg [overflow-wrap:anywhere]">{s.signedName}</p>
              <p className="text-sm text-ink-muted tabular-nums">
                {formatDateTime(language, s.signedAt)}
              </p>
              {s.beforeArrival && <p className="text-sm font-medium">{t('visit.beforeArrival')}</p>}
              <p className="text-xs break-all text-ink-muted">
                {t('visit.wordingHash')}: <code>{s.contentSha256}</code>
              </p>
            </article>
          ))}
        </section>
      )}
      {visit.covered.length > 0 && (
        // Agreements this visit relied on an earlier signature for (decision
        // 0035): the original, as it was made, and the visit it was made in.
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t('visit.covered')}</h2>
          {visit.covered.map((c) => (
            <article
              key={`${c.agreementTitle.en}-${c.signedAt}`}
              className="flex flex-col gap-2 rounded-(--radius-control) border border-line p-4"
            >
              <h3 className="font-semibold">
                {localize(c.agreementTitle, c.language)}{' '}
                <span className="font-normal text-ink-muted">
                  · {t('visit.revision', { n: c.revision })} · {t(`visit.language.${c.language}`)}
                </span>
              </h3>
              <p className="text-lg [overflow-wrap:anywhere]">{c.signedName}</p>
              <p className="text-sm">
                <Link
                  href={`/visits/${c.signedInVisitId}`}
                  className="font-medium text-accent underline underline-offset-4"
                >
                  {t('visit.coveredBy', { date: formatDateTime(language, c.signedAt) })}
                </Link>
              </p>
              <p className="text-xs break-all text-ink-muted">
                {t('visit.wordingHash')}: <code>{c.contentSha256}</code>
              </p>
            </article>
          ))}
        </section>
      )}
    </>
  );
}

/**
 * One document the visit was asked for. A file staff added later shows who
 * added it and when, and how it stood at sign-in, which never changes
 * (decision 0045). Owners and admins can add a file while one is missing or
 * expired.
 */
function DocumentRow({
  visitId,
  document: d,
  canAdd,
  uploads,
  aiReading,
  onAdded,
}: {
  visitId: string;
  document: VisitDocument;
  canAdd: boolean;
  uploads: UploadMode;
  aiReading: boolean;
  onAdded: (visit: VisitDetail) => void;
}) {
  const { t, language } = useStaffI18n();
  const [adding, setAdding] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const late = d.source === 'staff_later' && d.addedAt && d.expiresOn;
  const statusLine = late
    ? t(d.status === 'current' ? 'documents.addedLater' : 'documents.addedLaterExpired', {
        name: d.addedByName ?? '',
        date: formatDate(language, d.addedAt ?? ''),
        expires: formatDay(language, d.expiresOn ?? ''),
      })
    : d.status === 'missing' || !d.expiresOn
      ? t(d.notStored ? 'documents.notStored' : 'documents.missing')
      : t(d.status === 'current' ? 'documents.current' : 'documents.expiredOn', {
          date: formatDay(language, d.expiresOn),
        });
  const signInLine = late
    ? d.atSignIn === 'expired' && d.atSignInExpiresOn
      ? t('documents.expiredAtSignIn', { date: formatDay(language, d.atSignInExpiresOn) })
      : t(d.notStored ? 'documents.notStoredAtSignIn' : 'documents.notGivenAtSignIn')
    : null;
  return (
    <div className="flex flex-col gap-3 rounded-(--radius-control) border border-line px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{t(`documents.kind.${d.kind}`)}</p>
          <p
            className={
              d.status === 'current'
                ? 'text-sm text-ink-muted'
                : 'text-sm font-semibold text-danger'
            }
          >
            {statusLine}
          </p>
          {signInLine && <p className="text-sm text-ink-muted">{signInLine}</p>}
          {d.reading && (
            <p
              data-testid="doc-reading"
              data-reading={d.reading}
              className="text-sm text-ink-muted"
            >
              {t(
                d.reading === 'checked'
                  ? 'documents.reading.checked'
                  : 'documents.reading.unchecked',
              )}
            </p>
          )}
          {d.upload && (
            <p
              data-testid="doc-upload-status"
              data-status={d.upload}
              className={
                d.upload === 'not_received'
                  ? 'text-sm font-semibold text-danger'
                  : 'text-sm text-ink-muted'
              }
            >
              {t(
                d.upload === 'received'
                  ? 'documents.upload.received'
                  : d.upload === 'waiting'
                    ? 'documents.upload.waiting'
                    : 'documents.upload.notReceived',
              )}
            </p>
          )}
        </div>
        {d.documentId && (
          <a
            href={`/api/staff/documents/${d.documentId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-line px-4 font-semibold hover:bg-surface active:bg-line"
          >
            {t('documents.open')}
          </a>
        )}
      </div>
      {canAdd && aiReading && d.reading && d.documentId && !reviewing && !adding && (
        <div className="self-start">
          <Button
            variant="secondary"
            testId="check-details"
            onClick={() => {
              setReviewing(true);
            }}
          >
            {t('documents.reading.review')}
          </Button>
        </div>
      )}
      {reviewing && d.documentId && (
        <ReviewPanel
          visitId={visitId}
          documentId={d.documentId}
          onClose={() => {
            setReviewing(false);
          }}
          onSaved={onAdded}
        />
      )}
      {canAdd && d.status !== 'current' && !adding && !reviewing && (
        <div className="self-start">
          <Button
            variant="secondary"
            onClick={() => {
              setAdding(true);
            }}
          >
            {t('documents.add')}
          </Button>
        </div>
      )}
      {adding && (
        <AddDocumentPanel
          visitId={visitId}
          kind={d.kind}
          uploads={uploads}
          aiReading={aiReading}
          onCancel={() => {
            setAdding(false);
          }}
          onSaved={(visit) => {
            setAdding(false);
            onAdded(visit);
          }}
        />
      )}
    </div>
  );
}

/** A chosen file made ready to save: as it is sent, and the file itself. */
interface Ready {
  blob: Blob;
  picked: File;
  /** Direct: its upload, set up as it was chosen. */
  made: DirectUpload | null;
}

/** Inline, not a modal: the file (camera or files on a phone), its expiry, Save. */
function AddDocumentPanel({
  visitId,
  kind,
  uploads,
  aiReading,
  onCancel,
  onSaved,
}: {
  visitId: string;
  kind: VisitDocument['kind'];
  uploads: UploadMode;
  aiReading: boolean;
  onCancel: () => void;
  onSaved: (visit: VisitDetail) => void;
}) {
  const { t } = useStaffI18n();
  const fileId = useId();
  const titleId = useId();
  const [file, setFile] = useState<Blob | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [expiresOn, setExpiresOn] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // Direct (decision 0058): the chosen file, and its upload once Save is pressed.
  const [picked, setPicked] = useState<File | null>(null);
  const [upload, setUpload] = useState<DirectUpload | null>(null);
  const uploadState = useUploadState(upload);
  // Direct: the chosen file's upload, made ready (not yet sent) as it is chosen,
  // so it is read from the exact bytes that are sent (decision 0109).
  const prepared = useRef<DirectUpload | null>(null);
  // The file just chosen, while it is made ready (a photo shrunk, its upload
  // set up). Save stays tappable and says so; a tap waits for it, never dropped.
  const pending = useRef<Promise<Ready | null> | null>(null);
  const choice = useRef(0);
  // Read fresh after a wait (each may have changed meanwhile).
  const pendingNow = () => pending.current;
  const preparedNow = () => prepared.current;
  const [preparing, setPreparing] = useState(false);
  // Save was tapped while the file was being made ready: it saves once it is.
  const [queued, setQueued] = useState(false);

  // Reading the certificate (decision 0109): never waited for.
  const readingId = useId();
  const postReading = useCallback(
    (data: string) => staffApi.lateCertificateReading(visitId, kind, data),
    [visitId, kind],
  );
  const certificate = useCertificateReading(aiReading, postReading);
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
  const readNote =
    certificate.state?.status !== 'read'
      ? null
      : prefilled !== null && expiresOn === prefilled
        ? ('filled' as const)
        : certificate.state.reading.expiresOn === null && expiresOn === ''
          ? ('unclear' as const)
          : null;

  /**
   * Saved: what was read and checked here is saved against the new file, and
   * the visit shown again with it. A file still on its way to the file store
   * has no document yet; its reading is checked later from the visit.
   */
  const saved = async (visit: VisitDetail, checked: CertificateReadingState | null) => {
    const documentId = visit.documents.find((x) => [x.kind].includes(kind))?.documentId;
    if (checked?.status === 'read' && documentId) {
      try {
        await staffApi.confirmCertificate(documentId, checked.values);
        onSaved(await staffApi.visit(visitId));
        return;
      } catch {
        // The file is saved either way; its details can be checked from the visit.
      }
    }
    onSaved(visit);
  };

  /** Waits for the file to reach the file store, then attaches it to the visit. */
  const finish = async (sending: DirectUpload) => {
    const checked = certificate.state;
    const sent = await sending.saved(5 * 60_000);
    if (!sent || !sending.state.uploadId) {
      setSaving(false);
      return;
    }
    try {
      await saved(
        await staffApi.attachLateDocument(visitId, kind, expiresOn, sending.state.uploadId),
        checked,
      );
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const choose = async (picked: File | undefined) => {
    setFileError(null);
    setFile(null);
    setPicked(picked ?? null);
    certificate.reset();
    if (prefilled !== null && typedDate.current === prefilled) setExpiresOn('');
    setPrefilled(null);
    prepared.current?.cancel();
    prepared.current = null;
    if (!picked) {
      choice.current += 1;
      pending.current = null;
      setPreparing(false);
      return;
    }
    // Made ready: the file as sent and, direct, its upload set up (not yet sent).
    const mine = ++choice.current;
    const started = (async (): Promise<Ready | null> => {
      const ready = await prepareDocument(picked);
      if (mine !== choice.current) return null;
      if ('error' in ready) {
        setFileError(
          t(ready.error === 'tooLarge' ? 'documents.addTooLarge' : 'documents.addUnreadable'),
        );
        return null;
      }
      setFile(ready.blob);
      if (uploads !== 'direct') return { blob: ready.blob, picked, made: null };
      const made = await startUpload(picked);
      if (mine !== choice.current) {
        made.cancel();
        return null;
      }
      prepared.current = made;
      return { blob: ready.blob, picked, made };
    })();
    pending.current = started;
    setPreparing(true);
    let ready: Ready | null;
    try {
      ready = await started;
    } finally {
      if (pending.current === started) {
        pending.current = null;
        setPreparing(false);
      }
    }
    if (!ready) return;
    const { made } = ready;
    if (made) {
      const sent = await made.sentFile();
      if (sent && preparedNow() === made) certificate.start(sent, onRead);
      return;
    }
    certificate.start(ready.blob, onRead);
  };

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setFailed(false);
    let chosen: Ready | null = file && picked ? { blob: file, picked, made: null } : null;
    // A file chosen a moment ago and still being made ready: saved once it is.
    // One that cannot be used says why under the file field.
    let waiting = pending.current;
    if (waiting) {
      setQueued(true);
      // A newer file chosen meanwhile: that one is the one saved.
      while (waiting) {
        chosen = await waiting;
        const latest = pendingNow();
        waiting = latest === waiting ? null : latest;
      }
      setQueued(false);
    }
    setShowErrors(true);
    if (!chosen || !expiresOn) return;
    setSaving(true);
    if (uploads === 'direct') {
      upload?.cancel();
      // The upload made ready as the file was chosen, the first time; a new one after that.
      const ready = prepared.current;
      prepared.current = null;
      const sending = ready ?? (await startUpload(chosen.picked));
      const source: UploadSource = {
        issue: (f) => staffApi.lateUpload(visitId, kind, { expiresOn, ...f }),
        reissue: (uploadId) => staffApi.lateUploadRetry(visitId, kind, uploadId),
      };
      setUpload(sending);
      sending.ensure(expiresOn, source);
      await finish(sending);
      return;
    }
    const checked = certificate.state;
    try {
      await saved(await staffApi.addLateDocument(visitId, kind, expiresOn, chosen.blob), checked);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const fileMessage = fileError ?? (showErrors && !file ? t('documents.addNoFile') : null);
  return (
    <form
      aria-labelledby={titleId}
      onSubmit={(e) => {
        void save(e);
      }}
      noValidate
      className="flex flex-col gap-4 border-t border-line pt-3"
    >
      <h3 id={titleId} className="font-semibold">
        {t('documents.addTitle')}
      </h3>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={fileId} className="text-sm font-medium">
          {t('documents.addFile')}
        </label>
        <input
          id={fileId}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
          }}
          aria-invalid={fileMessage ? true : undefined}
          aria-describedby={fileMessage ? `${fileId}-error` : undefined}
          className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper p-2 text-base file:mr-3 file:rounded-(--radius-control) file:border-0 file:bg-surface file:px-3 file:py-2 file:font-medium"
        />
        <FieldError id={`${fileId}-error`} message={fileMessage ?? undefined} />
        {/* Its line is kept while the file is read, shown or not, so nothing
            below it (Save included) moves as "Reading…" comes and goes. */}
        {aiReading && picked && (
          <div className="min-h-5">
            {certificate.state?.status === 'reading' && !fileError && (
              <certificate.state.ui.ReadingStatus />
            )}
          </div>
        )}
      </div>
      <TextField
        label={t('documents.addExpires')}
        type="date"
        value={expiresOn}
        onChange={setExpiresOn}
        error={showErrors && !expiresOn ? t('documents.addNoDate') : undefined}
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
          headingLevel={3}
        />
      )}
      {uploadState && upload && (
        <UploadStatus
          state={uploadState}
          labels={{
            preparing: t('documents.upload.preparing'),
            uploading: (percent) => t('documents.upload.uploading', { percent }),
            saved: t('documents.upload.saved'),
            failed: t('documents.upload.failed'),
            retry: t('documents.upload.retry'),
          }}
          failedMessage={t('documents.upload.failedNetwork')}
          onRetry={() => {
            setSaving(true);
            setFailed(false);
            upload.retry();
            void finish(upload);
          }}
        />
      )}
      {failed && <Notice tone="warning">{t('documents.addFailed')}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || queued} busy={preparing}>
          {t(preparing ? 'documents.upload.preparing' : 'documents.addSave')}
        </Button>
        {/* Out of the layout: says, politely, that the tap was taken. In place
            (empty) from the moment a file is chosen, so it is announced. */}
        {picked && (
          <p role="status" className="sr-only">
            {queued ? t('documents.addPreparingQueued') : ''}
          </p>
        )}
        <Button variant="secondary" onClick={onCancel}>
          {t('documents.addCancel')}
        </Button>
      </div>
    </form>
  );
}

const loadReadingUi = () => import('../ui/CertificateReading.tsx');

/** The values last confirmed, or as read when nobody has checked them yet. */
function reviewValues(review: CertificateReview, ui: ReadingUi): ReadingValues {
  const confirmed = review.confirmed?.details;
  if (!confirmed || confirmed.coverages.length !== review.read.coverages.length)
    return ui.valuesFrom(review.read);
  return {
    insured: confirmed.insured.value ?? '',
    insurer: confirmed.insurer.value ?? '',
    coverages: confirmed.coverages.map((c) => ({
      type: c.type.value ?? '',
      policyNumber: c.policyNumber.value ?? '',
      effectiveOn: c.effectiveOn.value ?? '',
      expiresOn: c.expiresOn.value ?? '',
    })),
  };
}

/**
 * A certificate's reading, checked by an owner or admin from the visit
 * (decision 0109): the file beside what was read, each field editable, Save.
 * Optional: a reading nobody checked is labelled so. Saving never changes the
 * document or its expiration date.
 */
function ReviewPanel({
  visitId,
  documentId,
  onClose,
  onSaved,
}: {
  visitId: string;
  documentId: string;
  onClose: () => void;
  onSaved: (visit: VisitDetail) => void;
}) {
  const { t, language } = useStaffI18n();
  const titleId = useId();
  const [loaded, setLoaded] = useState<
    { review: CertificateReview; ui: ReadingUi; values: ReadingValues } | 'failed' | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<'saved' | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all([staffApi.certificateReview(documentId), loadReadingUi()]).then(
      ([review, ui]) => {
        if (current) setLoaded({ review, ui, values: reviewValues(review, ui) });
      },
      () => {
        if (current) setLoaded('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [documentId]);

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!loaded || loaded === 'failed') return;
    setSaving(true);
    setResult(null);
    try {
      const review = await staffApi.confirmCertificate(documentId, loaded.values);
      setLoaded({ ...loaded, review });
      setResult('saved');
      onSaved(await staffApi.visit(visitId));
    } catch {
      setResult('failed');
    } finally {
      setSaving(false);
    }
  };

  if (loaded === null) return <p>{t('common.loading')}</p>;
  if (loaded === 'failed')
    return (
      <div className="flex flex-col gap-3 border-t border-line pt-3">
        <Notice tone="warning">{t('documents.reading.loadFailed')}</Notice>
        <div className="self-start">
          <Button variant="secondary" onClick={onClose}>
            {t('documents.reading.close')}
          </Button>
        </div>
      </div>
    );
  const { review, ui } = loaded;
  const ReadingPanel = ui.ReadingPanel;
  const by = review.confirmed
    ? review.confirmed.by === 'staff'
      ? t('documents.reading.byStaff', {
          name: review.confirmed.name ?? '',
          date: formatDateTime(language, review.confirmed.at),
        })
      : t('documents.reading.byUploader', { date: formatDateTime(language, review.confirmed.at) })
    : t('documents.reading.unchecked');
  return (
    <form
      aria-labelledby={titleId}
      onSubmit={(e) => {
        void save(e);
      }}
      noValidate
      className="flex flex-col gap-3 border-t border-line pt-3"
    >
      <h3 id={titleId} className="font-semibold">
        {t('documents.reading.review')}
      </h3>
      <p className="text-sm text-ink-muted" data-testid="reading-checked-by">
        {by}
      </p>
      <p className="text-sm text-ink-muted">
        {t('documents.reading.expiresOnFile', { date: formatDay(language, review.expiresOn) })}
      </p>
      <ReadingPanel
        file={{
          url: `/api/staff/documents/${encodeURIComponent(documentId)}`,
          type: review.contentType === 'application/pdf' ? 'pdf' : 'image',
        }}
        read={review.read}
        values={loaded.values}
        onChange={(values) => {
          setResult(null);
          setLoaded({ ...loaded, values });
        }}
        headingLevel={3}
      />
      <div role="status">
        {result === 'saved' && <p className="font-medium">{t('documents.reading.saved')}</p>}
      </div>
      {result === 'failed' && <Notice tone="warning">{t('documents.reading.failed')}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {t('documents.reading.save')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('documents.reading.close')}
        </Button>
      </div>
    </form>
  );
}
