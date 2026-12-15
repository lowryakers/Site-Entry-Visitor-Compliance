// "Start from your current form" (decision 0083), on wherever the server has
// the model's key: without it these screens are not routed at all. An owner or
// admin sends a photo, a PDF or the pasted text of the BLANK sign-in form the
// site uses today (never a filled-in copy) and gets a draft next to the
// original. The server deletes the form as soon as the draft is made, so the
// original shown here is the copy this page still holds, until it is left: visitor types, questions and agreements
// in the form's own words, a Spanish version marked "needs a native read",
// and the parts the reader was unsure of. Nothing reaches the site until the
// owner previews a visitor type and adds it, one at a time.
import type { Language, PaperFormDraft, PaperFormUnsure, UploadMode } from '@app/shared';
import { localize } from '@app/shared/locale';
import { PAPER_FORM_HOURS, PAPER_FORM_TEXT_MAX } from '@app/shared/rules';
import { useEffect, useId, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { trackSave } from '../pending-saves.ts';
import type { UploadSource } from '../../ui/direct-upload.ts';
import { Button, Notice } from '../../ui/ui.tsx';
import { Card, PageTitle } from '../parts.tsx';
import { paperFormApi } from '../paper-forms-api.ts';
import { formatDate } from '../format.ts';
import { failureReason } from './SetupPage.tsx';

type Draft = PaperFormDraft;
type Content = NonNullable<Draft['content']>;
type DraftType = Content['visitorTypes'][number];

/**
 * The form just sent, kept only in this page (the server deletes its copy as
 * soon as the draft is made): shown beside the draft until the app is closed
 * or reloaded.
 */
type Sent = { kind: 'text'; text: string } | { kind: 'photo' | 'pdf'; url: string };
const sentForms = new Map<string, Sent>();

const LINK =
  'flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4';

function BackToSetup() {
  const { t } = useStaffI18n();
  return (
    <Link href="/setup#types" className={LINK}>
      {t('paperForm.back')}
    </Link>
  );
}

/** The Spanish of a draft: translated, so marked until a native speaker reads it. */
function NativeRead() {
  const { t } = useStaffI18n();
  return (
    <span className="ml-1 inline-flex items-center rounded-full border border-notice-line bg-notice px-2 py-0.5 text-xs font-semibold text-ink">
      {t('paperForm.nativeRead')}
    </span>
  );
}

function Unsure({ notes }: { notes: PaperFormUnsure[] }) {
  const { t, language } = useStaffI18n();
  if (!notes.length) return null;
  return (
    <ul className="flex flex-col gap-2">
      {notes.map((n, i) => (
        <li
          key={i}
          className="rounded-(--radius-control) border border-notice-line bg-notice p-3 text-sm text-ink"
        >
          <span className="font-semibold">{t('paperForm.unsure')}</span>{' '}
          {localize(n.note, language)}
        </li>
      ))}
    </ul>
  );
}

// ── Start ───────────────────────────────────────────────────────────────────

export function PaperFormStart({ uploads }: { uploads: UploadMode }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [, navigate] = useLocation();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    paperFormApi.drafts().then(setDrafts, () => undefined);
  }, []);

  const open = (draft: Draft) => {
    navigate(`/setup/from-form/${draft.id}`);
  };

  const sendFile = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      let draft: Draft;
      if (uploads === 'direct') {
        // Straight to the bucket (decision 0058), shrunk and hashed in the browser.
        const { startUpload } = await import('../../ui/direct-upload.ts');
        const sending = await startUpload(file);
        const source: UploadSource = {
          issue: (f) => paperFormApi.upload(f),
          reissue: () => Promise.reject(new Error('expired')),
        };
        sending.ensure('paper-form', source);
        const ready = await sending.ready();
        if (ready.error === 'tooLarge' || ready.error === 'unreadable') {
          setError(
            t(ready.error === 'tooLarge' ? 'paperForm.tooLarge' : 'paperForm.unreadableFile'),
          );
          return;
        }
        if (!(await sending.saved(5 * 60_000)) || !sending.state.uploadId) {
          setError(t('documents.addFailed'));
          return;
        }
        draft = await paperFormApi.fromUpload(sending.state.uploadId);
      } else {
        const { prepareDocument } = await import('../../ui/document-file.ts');
        const prepared = await prepareDocument(file);
        if ('error' in prepared) {
          setError(
            t(prepared.error === 'tooLarge' ? 'paperForm.tooLarge' : 'paperForm.unreadableFile'),
          );
          return;
        }
        draft = await paperFormApi.fromFile(prepared.blob);
      }
      sentForms.set(draft.id, {
        kind: file.type === 'application/pdf' ? 'pdf' : 'photo',
        url: URL.createObjectURL(file),
      });
      open(draft);
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  const sendText = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const draft = await paperFormApi.fromText(text);
      sentForms.set(draft.id, { kind: 'text', text });
      open(draft);
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BackToSetup />
      <PageTitle title={t('paperForm.title')} />
      <Card labelledBy={`${id}-send`}>
        <h2 id={`${id}-send`} className="text-xl">
          {t('paperForm.sendTitle')}
        </h2>
        <p>{t('paperForm.intro')}</p>
        {/* Blank forms only: a filled-in copy carries a visitor's details and
            answers, which never leave the site (decision 0021). */}
        <div
          role="note"
          className="rounded-(--radius-control) border-2 border-notice-line bg-notice p-4 text-ink"
        >
          <p className="font-semibold">{t('paperForm.blankTitle')}</p>
          <p>{t('paperForm.blankBody')}</p>
        </div>
        <p className="text-sm text-ink-muted">
          {t('paperForm.privacy', { hours: PAPER_FORM_HOURS })}
        </p>
        <label
          htmlFor={`${id}-file`}
          aria-disabled={busy}
          className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-center self-start rounded-(--radius-control) border border-line bg-paper px-5 font-semibold text-ink hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        >
          {busy ? t('paperForm.sending') : t('paperForm.choose')}
          <input
            id={`${id}-file`}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void sendFile(file);
            }}
          />
        </label>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="font-medium">
            {t('paperForm.paste')}
          </label>
          <textarea
            id={`${id}-text`}
            value={text}
            rows={6}
            maxLength={PAPER_FORM_TEXT_MAX}
            onChange={(e) => {
              setText(e.target.value);
            }}
            className="w-full min-w-0 rounded-(--radius-control) border border-field bg-paper p-3 text-base"
          />
        </div>
        <div className="self-start">
          <Button
            variant="secondary"
            disabled={busy || !text.trim()}
            onClick={() => void sendText()}
          >
            {t('paperForm.draftText')}
          </Button>
        </div>
        {error && <Notice tone="warning">{error}</Notice>}
      </Card>
      {drafts.length > 0 && (
        <Card labelledBy={`${id}-drafts`}>
          <h2 id={`${id}-drafts`} className="text-xl">
            {t('paperForm.drafts')}
          </h2>
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
            {drafts.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/setup/from-form/${d.id}`}
                  className="flex min-h-(--spacing-touch) flex-col justify-center px-4 py-2 hover:bg-surface active:bg-line"
                >
                  <span className="font-semibold">{t(`paperForm.source.${d.source}`)}</span>
                  <span className="text-sm text-ink-muted">
                    {t(`paperForm.state.${d.state}`)} ·{' '}
                    {t('paperForm.deletes', { date: formatDate(language, d.deletesAt) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

// ── The draft ───────────────────────────────────────────────────────────────

export function PaperFormReview({ draftId }: { draftId: string }) {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // While the form is being read, ask again every two seconds.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const load = () => {
      paperFormApi.draft(draftId).then(
        (d) => {
          if (stopped) return;
          setDraft(d);
          if (d.state === 'reading') timer = setTimeout(load, 2_000);
        },
        () => {
          if (!stopped) setFailed(true);
        },
      );
    };
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [draftId]);

  if (failed)
    return (
      <>
        <BackToSetup />
        <Notice tone="warning">{t('paperForm.gone')}</Notice>
      </>
    );
  if (!draft) return <p>{t('common.loading')}</p>;

  const act = async (work: () => Promise<Draft>) => {
    setError(null);
    try {
      setDraft(await work());
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };
  const discard = async () => {
    try {
      await paperFormApi.discard(draft.id);
      navigate('/setup/from-form');
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };

  return (
    <>
      <Link href="/setup/from-form" className={LINK}>
        {t('paperForm.backToStart')}
      </Link>
      <PageTitle title={t('paperForm.draftTitle')}>
        <p className="text-ink-muted">
          {t('paperForm.deletes', { date: formatDate(language, draft.deletesAt) })}
        </p>
      </PageTitle>
      {draft.state === 'reading' && <Notice>{t('paperForm.reading')}</Notice>}
      {draft.state === 'failed' && (
        <Notice tone="warning">
          {t(`paperForm.failure.${draft.failure ?? 'unavailable'}`)}{' '}
          <Link href="/setup/from-form" className="font-semibold underline underline-offset-4">
            {t('paperForm.tryAgain')}
          </Link>
        </Notice>
      )}
      {error && <Notice tone="warning">{error}</Notice>}
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-2 lg:items-start">
        <Original draft={draft} />
        {draft.content && (
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <Notice tone="setup">{t('paperForm.check')}</Notice>
            <Unsure notes={draft.content.unsure.filter((u) => u.visitorType === null)} />
            {draft.content.visitorTypes.map((type) => (
              <TypeCard
                key={type.key}
                draft={draft}
                content={draft.content as Content}
                type={type}
                onPreview={() => act(() => paperFormApi.preview(draft.id, type.key))}
                onApprove={() =>
                  act(() => trackSave(() => paperFormApi.approve(draft.id, type.key)))
                }
              />
            ))}
          </div>
        )}
      </div>
      {draft.state !== 'reading' && (
        <div className="self-start">
          <Button variant="secondary" onClick={() => void discard()}>
            {t('paperForm.discard')}
          </Button>
        </div>
      )}
    </>
  );
}

function Original({ draft }: { draft: Draft }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const sent = sentForms.get(draft.id);
  return (
    <Card labelledBy={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        {t('paperForm.original')}
      </h2>
      {sent?.kind === 'text' && (
        <p className="max-h-[32rem] overflow-y-auto rounded-(--radius-control) border border-line p-3 break-words whitespace-pre-wrap">
          {sent.text}
        </p>
      )}
      {sent?.kind === 'photo' && (
        <img
          src={sent.url}
          alt={t('paperForm.photoAlt')}
          className="max-w-full rounded-(--radius-control) border border-line"
        />
      )}
      {sent?.kind === 'pdf' && (
        <a href={sent.url} target="_blank" rel="noreferrer" className={LINK}>
          {t('paperForm.openPdf')}
        </a>
      )}
      <p className="text-sm text-ink-muted">
        {t(sent ? 'paperForm.onlyHere' : 'paperForm.formDeleted', {
          date: formatDate(language, draft.deletesAt),
        })}
      </p>
    </Card>
  );
}

function Both({ text, className = '' }: { text: { en: string; es: string }; className?: string }) {
  return (
    <>
      <span className={`block break-words ${className}`}>{text.en}</span>
      <span lang="es" className={`block break-words text-ink-muted ${className}`}>
        {text.es}
        <NativeRead />
      </span>
    </>
  );
}

function TypeCard({
  draft,
  content,
  type,
  onPreview,
  onApprove,
}: {
  draft: Draft;
  content: Content;
  type: DraftType;
  onPreview: () => Promise<void>;
  onApprove: () => Promise<void>;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [previewing, setPreviewing] = useState(false);
  const agreements = type.agreements
    .map((key) => content.agreements.find((a) => a.key === key))
    .filter((a) => a !== undefined);
  const previewed = draft.previewed.includes(type.key);
  const addedId = draft.approved[type.key];
  const name = localize(type.name, language);

  return (
    <Card labelledBy={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        <Both text={type.name} />
      </h2>
      <Unsure notes={content.unsure.filter((u) => u.visitorType === type.key)} />
      <h3 className="font-semibold">{t('paperForm.questions')}</h3>
      {type.questions.length === 0 ? (
        <p className="text-ink-muted">{t('paperForm.noQuestions')}</p>
      ) : (
        <ol className="flex list-decimal flex-col gap-2 pl-6">
          {type.questions.map((q) => (
            <li key={q.key}>
              <Both text={q.label} />
              {q.type === 'yes_no' && q.allowedAnswer && q.blockedMessage && (
                <span className="block text-sm">
                  {t('paperForm.stops', {
                    answer: t(q.allowedAnswer === 'yes' ? 'paperForm.no' : 'paperForm.yes'),
                    message: localize(q.blockedMessage, language),
                  })}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      <h3 className="font-semibold">{t('paperForm.agreements')}</h3>
      {agreements.length === 0 ? (
        <p className="text-ink-muted">{t('paperForm.noAgreements')}</p>
      ) : (
        agreements.map((a) => (
          <div
            key={a.key}
            className="flex flex-col gap-1 rounded-(--radius-control) border border-line p-3"
          >
            <span className="font-semibold">{a.title.en}</span>
            <span className="break-words whitespace-pre-wrap">{a.body.en}</span>
            <details className="text-ink-muted">
              <summary className="flex min-h-(--spacing-touch) cursor-pointer items-center font-medium text-ink">
                {t('paperForm.spanish')}
                <NativeRead />
              </summary>
              <span lang="es" className="block font-semibold">
                {a.title.es}
              </span>
              <span lang="es" className="block break-words whitespace-pre-wrap">
                {a.body.es}
              </span>
            </details>
          </div>
        ))
      )}
      {type.documents.includes('insurance') && <p>{t('paperForm.insurance')}</p>}

      {previewing && <Preview type={type} agreements={agreements} />}

      {addedId ? (
        <Notice>
          {t('paperForm.added', { name })}{' '}
          <Link
            href={`/setup/types/${addedId}`}
            className="font-semibold underline underline-offset-4"
          >
            {t('paperForm.edit')}
          </Link>
        </Notice>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="secondary"
            onClick={() => {
              setPreviewing(true);
              void onPreview();
            }}
          >
            {t('paperForm.preview')}
          </Button>
          <Button disabled={!previewed} onClick={() => void onApprove()}>
            {t('paperForm.approve', { name })}
          </Button>
        </div>
      )}
      {!addedId && !previewed && (
        <p className="text-sm text-ink-muted">{t('paperForm.previewFirst')}</p>
      )}
    </Card>
  );
}

/** The visitor type as a visitor would see it, in either language. */
function Preview({ type, agreements }: { type: DraftType; agreements: Content['agreements'] }) {
  const { t } = useStaffI18n();
  const id = useId();
  const [lang, setLang] = useState<Language>('en');
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-(--radius-card) border-2 border-ink/20 bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="font-semibold">
          {t('paperForm.previewTitle')}
        </h3>
        <div role="group" aria-label={t('paperForm.previewLanguage')} className="flex gap-1">
          {(['en', 'es'] as const).map((l) => (
            <button
              key={l}
              type="button"
              aria-pressed={lang === l}
              onClick={() => {
                setLang(l);
              }}
              className="min-h-(--spacing-touch) min-w-(--spacing-touch) rounded-(--radius-control) border border-line px-3 font-semibold aria-pressed:bg-accent aria-pressed:text-accent-ink"
            >
              {t(`paperForm.previewIn.${l}`)}
            </button>
          ))}
        </div>
      </div>
      <div lang={lang} className="flex flex-col gap-3 rounded-(--radius-control) bg-paper p-4">
        <p className="text-lg font-semibold">{type.name[lang]}</p>
        {type.questions.map((q) => (
          <div key={q.key} className="flex flex-col gap-2">
            <p className="break-words">{q.label[lang]}</p>
            {q.type === 'yes_no' && (
              <div aria-hidden className="flex gap-2">
                <span className="flex min-h-(--spacing-touch) flex-1 items-center justify-center rounded-(--radius-control) border border-field">
                  {t(`paperForm.previewYes.${lang}`)}
                </span>
                <span className="flex min-h-(--spacing-touch) flex-1 items-center justify-center rounded-(--radius-control) border border-field">
                  {t(`paperForm.previewNo.${lang}`)}
                </span>
              </div>
            )}
          </div>
        ))}
        {agreements.map((a) => (
          <div key={a.key} className="flex flex-col gap-1 border-t border-line pt-3">
            <p className="font-semibold">{a.title[lang]}</p>
            <p className="break-words whitespace-pre-wrap">{a.body[lang]}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
