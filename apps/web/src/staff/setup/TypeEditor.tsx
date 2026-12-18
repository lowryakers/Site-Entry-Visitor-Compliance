// Editing one visitor type: its name, whether it is offered, its questions,
// and which agreements it signs, in order.
import type { EditableVisitorType, Question, SiteContent, VisitorTypeUpdate } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice } from '../../ui/ui.tsx';
import { SaveRow } from '../parts.tsx';
import { trackSave, useSave } from '../pending-saves.ts';
import { Checkbox, cleanText, LocalizedFields, SmallButton } from './fields.tsx';
import { newQuestion, QuestionEditor } from './QuestionEditor.tsx';
import { failureReason, useSiteContent } from './SetupPage.tsx';

/** After a removal or a move, a condition may point at a question that is no longer earlier: drop it. */
export function keepValidConditions(questions: Question[]): Question[] {
  return questions.map((q, i) => {
    if (!q.showIf) return q;
    const earlierKeys = questions.slice(0, i).map((e) => e.key);
    if (earlierKeys.includes(q.showIf.question)) return q;
    const { showIf, ...rest } = q;
    return rest;
  });
}

const move = <T,>(list: T[], from: number, delta: -1 | 1): T[] => {
  const to = from + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

export function TypeEditor({ typeId }: { typeId: string }) {
  const { t } = useStaffI18n();
  const { content, setContent, failed } = useSiteContent();
  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!content) return <p>{t('common.loading')}</p>;
  const initial = content.visitorTypes.find((v) => v.id === typeId);
  if (!initial) return <Notice tone="warning">{t('notFound.title')}</Notice>;
  return <TypeForm typeId={typeId} initial={initial} content={content} setContent={setContent} />;
}

/** The form itself: starts from the loaded type, and owns its draft from then on. */
function TypeForm({
  typeId,
  initial,
  content,
  setContent,
}: {
  typeId: string;
  initial: EditableVisitorType;
  content: SiteContent;
  setContent: (c: SiteContent) => void;
}) {
  const { t, language } = useStaffI18n();
  const [draft, setDraft] = useState<EditableVisitorType>(initial);
  // What was last saved, to tell the editor when there is something to save.
  const [saved, setSaved] = useState<EditableVisitorType>(initial);
  const unsaved = JSON.stringify(draft) !== JSON.stringify(saved);
  // One question open at a time keeps a long list scannable on a phone.
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const justSaved = useSave();
  const [, navigate] = useLocation();
  // Arrived here from "Make a copy" (decision 0078): say what the copy is.
  const [isCopy] = useState(() => new URLSearchParams(window.location.search).has('copy'));

  const duplicate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const { id, content: next } = await trackSave(() => staffApi.duplicateVisitorType(typeId));
      setContent(next);
      navigate(`/setup/types/${id}?copy`);
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
      setBusy(false);
    }
  };

  const setQuestions = (questions: Question[]) => {
    setDraft({ ...draft, questions: keepValidConditions(questions) });
  };
  const available = content.agreements.filter(
    (a) => !a.retired || draft.agreementIds.includes(a.id),
  );

  const save = async () => {
    setBusy(true);
    setStatus(null);
    const update: VisitorTypeUpdate = {
      name: cleanText(draft.name),
      active: draft.active,
      questions: draft.questions.map((q) => ({
        ...q,
        label: cleanText(q.label),
        ...(q.type === 'choice'
          ? { options: q.options.map((o) => ({ ...o, label: cleanText(o.label) })) }
          : {}),
        ...(q.type === 'yes_no' && q.blockedMessage
          ? { blockedMessage: cleanText(q.blockedMessage) }
          : {}),
      })),
      agreementIds: draft.agreementIds,
      documents: draft.documents,
    };
    try {
      const next = await justSaved.run(() => staffApi.updateVisitorType(typeId, update));
      setContent(next);
      const fresh = next.visitorTypes.find((v) => v.id === typeId);
      if (fresh) {
        setDraft(fresh);
        setSaved(fresh);
      }
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Link href="/setup" className="text-sm font-medium text-accent underline underline-offset-4">
        ← {t('setup.back')}
      </Link>
      <h1 className="text-[1.75rem] leading-tight break-words sm:text-[2rem]">
        {localize(draft.name, language) || t('type.name')}
      </h1>
      {isCopy && <Notice tone="info">{t('type.copyNotice')}</Notice>}

      <LocalizedFields
        legend={t('type.name')}
        value={draft.name}
        maxLength={80}
        onChange={(name) => {
          setDraft({ ...draft, name });
        }}
      />
      <Checkbox
        label={t('type.active')}
        checked={draft.active}
        onChange={(active) => {
          setDraft({ ...draft, active });
        }}
      />
      {/* A copy is made of what is saved, so the button waits for a save. */}
      <div className="flex flex-col items-start gap-1">
        <SmallButton onClick={() => void duplicate()} disabled={busy || unsaved}>
          {t('type.duplicate')}
        </SmallButton>
        {unsaved && <p className="text-sm text-ink-muted">{t('type.duplicateUnsaved')}</p>}
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('type.questions')}</h2>
        {draft.questions.length === 0 && <p className="text-ink-muted">{t('type.noQuestions')}</p>}
        {draft.questions.map((q, i) =>
          open !== q.key ? (
            <div
              key={q.key}
              className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-line px-4 py-2"
            >
              <span className="min-w-0">
                <span className="font-medium">
                  {i + 1}. {localize(q.label, language) || t('question.label')}
                </span>
                <span className="block text-sm text-ink-muted">
                  {t(`question.kind.${q.type}`)}
                  {q.type === 'yes_no' && q.allowedAnswer !== undefined
                    ? ` · ${t('question.screening')}`
                    : ''}
                </span>
              </span>
              {/* Reordered from the list itself, without opening each question. */}
              <span className="flex gap-1">
                <SmallButton
                  label={t('question.moveUp')}
                  disabled={i === 0}
                  onClick={() => {
                    setQuestions(move(draft.questions, i, -1));
                  }}
                >
                  ↑
                </SmallButton>
                <SmallButton
                  label={t('question.moveDown')}
                  disabled={i === draft.questions.length - 1}
                  onClick={() => {
                    setQuestions(move(draft.questions, i, 1));
                  }}
                >
                  ↓
                </SmallButton>
                <SmallButton
                  onClick={() => {
                    setOpen(q.key);
                  }}
                >
                  {t('setup.edit')}
                </SmallButton>
              </span>
            </div>
          ) : (
            <QuestionEditor
              key={q.key}
              question={q}
              index={i}
              earlier={draft.questions.slice(0, i)}
              isFirst={i === 0}
              isLast={i === draft.questions.length - 1}
              onChange={(changed) => {
                setQuestions(draft.questions.map((x) => (x.key === q.key ? changed : x)));
              }}
              onMove={(delta) => {
                setQuestions(move(draft.questions, i, delta));
              }}
              onRemove={() => {
                setQuestions(draft.questions.filter((x) => x.key !== q.key));
              }}
            />
          ),
        )}
        <div className="flex flex-wrap gap-2">
          {(['yes_no', 'text', 'choice'] as const).map((kind) => (
            <SmallButton
              key={kind}
              onClick={() => {
                const added = newQuestion(kind);
                setQuestions([...draft.questions, added]);
                setOpen(added.key);
              }}
            >
              {t('type.addQuestion')}: {t(`question.kind.${kind}`)}
            </SmallButton>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('type.agreements')}</h2>
        {draft.agreementIds.map((id, i) => {
          const a = content.agreements.find((x) => x.id === id);
          if (!a) return null;
          return (
            <div
              key={id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-(--radius-control) border border-line px-4 py-2"
            >
              <span className="font-medium">
                {i + 1}. {localize(a.title, language)}
              </span>
              <span className="flex gap-1">
                <SmallButton
                  label={t('question.moveUp')}
                  disabled={i === 0}
                  onClick={() => {
                    setDraft({ ...draft, agreementIds: move(draft.agreementIds, i, -1) });
                  }}
                >
                  ↑
                </SmallButton>
                <SmallButton
                  label={t('question.moveDown')}
                  disabled={i === draft.agreementIds.length - 1}
                  onClick={() => {
                    setDraft({ ...draft, agreementIds: move(draft.agreementIds, i, 1) });
                  }}
                >
                  ↓
                </SmallButton>
                <SmallButton
                  onClick={() => {
                    setDraft({
                      ...draft,
                      agreementIds: draft.agreementIds.filter((x) => x !== id),
                    });
                  }}
                >
                  {t('question.remove')}
                </SmallButton>
              </span>
            </div>
          );
        })}
        {available
          .filter((a) => !draft.agreementIds.includes(a.id) && !a.retired)
          .map((a) => (
            <SmallButton
              key={a.id}
              onClick={() => {
                setDraft({ ...draft, agreementIds: [...draft.agreementIds, a.id] });
              }}
            >
              + {localize(a.title, language)}
            </SmallButton>
          ))}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{t('type.documents')}</h2>
        <label className="flex min-h-(--spacing-touch) items-start gap-3 rounded-(--radius-control) border border-line px-4 py-3">
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0"
            checked={draft.documents.includes('insurance')}
            onChange={(e) => {
              setDraft({ ...draft, documents: e.target.checked ? ['insurance'] : [] });
            }}
          />
          <span>
            <span className="font-medium">{t('type.askInsurance')}</span>
            <span className="block text-sm text-ink-muted">{t('type.askInsuranceHint')}</span>
          </span>
        </label>
      </section>

      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      {/* Last on the page, after everything it saves, not floating over the middle. */}
      <div className="flex flex-col gap-2 border-t border-line pt-4">
        {unsaved && (
          <p role="status" className="text-sm font-semibold text-danger">
            {t('setup.unsaved')}
          </p>
        )}
        <SaveRow changed={unsaved} save={justSaved.state}>
          <Button onClick={() => void save()} disabled={busy || !unsaved}>
            {t('setup.save')}
          </Button>
        </SaveRow>
      </div>
    </>
  );
}
