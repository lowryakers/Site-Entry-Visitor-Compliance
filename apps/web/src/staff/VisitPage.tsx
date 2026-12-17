// One visit in full: who, when, what they were asked, and every agreement they
// signed, in the language they signed it, with the fingerprint of the exact words.
import type { UploadMode, VisitDetail, VisitDocument } from '@app/shared';
import { localize, SIGNATURE_VIEWBOX } from '@app/shared/locale';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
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
}: {
  visitId: string;
  canEdit?: boolean;
  /** How a late file is sent: to the file store first, or with the request (decision 0058). */
  uploads?: UploadMode;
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
  onAdded,
}: {
  visitId: string;
  document: VisitDocument;
  canAdd: boolean;
  uploads: UploadMode;
  onAdded: (visit: VisitDetail) => void;
}) {
  const { t, language } = useStaffI18n();
  const [adding, setAdding] = useState(false);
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
      {canAdd && d.status !== 'current' && !adding && (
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

/** Inline, not a modal: the file (camera or files on a phone), its expiry, Save. */
function AddDocumentPanel({
  visitId,
  kind,
  uploads,
  onCancel,
  onSaved,
}: {
  visitId: string;
  kind: VisitDocument['kind'];
  uploads: UploadMode;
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

  /** Waits for the file to reach the file store, then attaches it to the visit. */
  const finish = async (sending: DirectUpload) => {
    const saved = await sending.saved(5 * 60_000);
    if (!saved || !sending.state.uploadId) {
      setSaving(false);
      return;
    }
    try {
      onSaved(await staffApi.attachLateDocument(visitId, kind, expiresOn, sending.state.uploadId));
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
    if (!picked) return;
    const prepared = await prepareDocument(picked);
    if ('error' in prepared)
      setFileError(
        t(prepared.error === 'tooLarge' ? 'documents.addTooLarge' : 'documents.addUnreadable'),
      );
    else setFile(prepared.blob);
  };

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    setFailed(false);
    if (!file || !expiresOn) return;
    setSaving(true);
    if (uploads === 'direct' && picked) {
      upload?.cancel();
      const sending = await startUpload(picked);
      const source: UploadSource = {
        issue: (f) => staffApi.lateUpload(visitId, kind, { expiresOn, ...f }),
        reissue: (uploadId) => staffApi.lateUploadRetry(visitId, kind, uploadId),
      };
      setUpload(sending);
      sending.ensure(expiresOn, source);
      await finish(sending);
      return;
    }
    try {
      onSaved(await staffApi.addLateDocument(visitId, kind, expiresOn, file));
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
      </div>
      <TextField
        label={t('documents.addExpires')}
        type="date"
        value={expiresOn}
        onChange={setExpiresOn}
        error={showErrors && !expiresOn ? t('documents.addNoDate') : undefined}
      />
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
        <Button type="submit" disabled={saving}>
          {t('documents.addSave')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('documents.addCancel')}
        </Button>
      </div>
    </form>
  );
}
