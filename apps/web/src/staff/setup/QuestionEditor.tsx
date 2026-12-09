// One question in the visitor-type editor: wording, kind of answer, options,
// screening, and the condition under which it is asked.
import type { LocalizedText, Question } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { ChoiceGroup } from '../../ui/ui.tsx';
import { Checkbox, LocalizedFields, SmallButton } from './fields.tsx';

const randomKey = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 8)}`;

export function newQuestion(type: Question['type']): Question {
  const base = { key: randomKey('q'), label: { en: '' }, required: true };
  switch (type) {
    case 'text':
      return { ...base, type, maxLength: 200 };
    case 'yes_no':
      return { ...base, type };
    case 'choice':
      return {
        ...base,
        type,
        options: [
          { value: randomKey('o'), label: { en: '' } },
          { value: randomKey('o'), label: { en: '' } },
        ],
      };
  }
}

/** Changes a question's kind, keeping what still applies. */
function withType(q: Question, type: Question['type']): Question {
  const next = newQuestion(type);
  return {
    ...next,
    key: q.key,
    label: q.label,
    required: q.required,
    ...(q.showIf ? { showIf: q.showIf } : {}),
  };
}

export function QuestionEditor({
  question: q,
  index,
  earlier,
  onChange,
  onMove,
  onRemove,
  isFirst,
  isLast,
}: {
  question: Question;
  index: number;
  earlier: Question[];
  onChange: (q: Question) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  isFirst: boolean;
  isLast: boolean;
}) {
  const { t, language } = useStaffI18n();
  const yesNo = (v: string) => (v === 'yes' ? t('questions.yes') : t('questions.no'));

  // Conditions an earlier yes/no or choice question can provide.
  const conditions = earlier.flatMap((e) =>
    e.type === 'yes_no'
      ? (['yes', 'no'] as const).map((v) => ({
          question: e.key,
          equals: v,
          label: t('question.onlyIf', {
            question: localize(e.label, language) || e.key,
            answer: yesNo(v),
          }),
        }))
      : e.type === 'choice'
        ? e.options.map((o) => ({
            question: e.key,
            equals: o.value,
            label: t('question.onlyIf', {
              question: localize(e.label, language) || e.key,
              answer: localize(o.label, language),
            }),
          }))
        : [],
  );
  const conditionValue = q.showIf ? `${q.showIf.question}=${q.showIf.equals}` : '';

  return (
    <article className="flex flex-col gap-4 rounded-(--radius-control) border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {index + 1}. {localize(q.label, language) || t('question.label')}
        </h3>
        <div className="flex gap-1">
          <SmallButton
            label={t('question.moveUp')}
            disabled={isFirst}
            onClick={() => {
              onMove(-1);
            }}
          >
            ↑
          </SmallButton>
          <SmallButton
            label={t('question.moveDown')}
            disabled={isLast}
            onClick={() => {
              onMove(1);
            }}
          >
            ↓
          </SmallButton>
          <SmallButton onClick={onRemove}>{t('question.remove')}</SmallButton>
        </div>
      </div>

      <LocalizedFields
        legend={t('question.label')}
        value={q.label}
        maxLength={300}
        onChange={(label) => {
          onChange({ ...q, label });
        }}
      />

      <ChoiceGroup
        legend={t('question.kind')}
        layout="stack"
        value={q.type}
        onChange={(type) => {
          onChange(withType(q, type as Question['type']));
        }}
        options={(['text', 'yes_no', 'choice'] as const).map((k) => ({
          value: k,
          label: t(`question.kind.${k}`),
        }))}
      />

      {q.type === 'choice' && (
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-1 text-base font-medium">{t('question.options')}</legend>
          {q.options.map((o, i) => (
            <div
              key={o.value}
              className="flex flex-col gap-2 rounded-(--radius-control) bg-surface p-3"
            >
              <LocalizedFields
                legend={t('question.option', { n: i + 1 })}
                value={o.label}
                maxLength={120}
                onChange={(label: LocalizedText) => {
                  onChange({
                    ...q,
                    options: q.options.map((x) => (x.value === o.value ? { ...x, label } : x)),
                  });
                }}
              />
              {q.options.length > 2 && (
                <SmallButton
                  onClick={() => {
                    onChange({ ...q, options: q.options.filter((x) => x.value !== o.value) });
                  }}
                >
                  {t('question.remove')}
                </SmallButton>
              )}
            </div>
          ))}
          <SmallButton
            onClick={() => {
              onChange({
                ...q,
                options: [...q.options, { value: randomKey('o'), label: { en: '' } }],
              });
            }}
          >
            {t('question.addOption')}
          </SmallButton>
        </fieldset>
      )}

      {q.type === 'yes_no' && (
        <div className="flex flex-col gap-3">
          <Checkbox
            label={t('question.screening')}
            checked={q.allowedAnswer !== undefined}
            onChange={(on) => {
              const { allowedAnswer, blockedMessage, ...rest } = q;
              onChange(on ? { ...rest, allowedAnswer: 'no', blockedMessage: { en: '' } } : rest);
            }}
          />
          {q.allowedAnswer !== undefined && (
            <>
              <ChoiceGroup
                legend={t('question.allowed')}
                layout="row"
                value={q.allowedAnswer}
                onChange={(v) => {
                  onChange({ ...q, allowedAnswer: v as 'yes' | 'no' });
                }}
                options={[
                  { value: 'yes', label: t('questions.yes') },
                  { value: 'no', label: t('questions.no') },
                ]}
              />
              <LocalizedFields
                legend={t('question.blockedMessage')}
                value={q.blockedMessage ?? { en: '' }}
                maxLength={300}
                onChange={(blockedMessage) => {
                  onChange({ ...q, blockedMessage });
                }}
              />
            </>
          )}
        </div>
      )}

      <Checkbox
        label={t('question.required')}
        checked={q.required}
        onChange={(required) => {
          onChange({ ...q, required });
        }}
      />

      {conditions.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${q.key}-condition`} className="text-base font-medium">
            {t('question.condition')}
          </label>
          <select
            id={`${q.key}-condition`}
            value={conditionValue}
            onChange={(e) => {
              const picked = conditions.find((c) => `${c.question}=${c.equals}` === e.target.value);
              const { showIf, ...rest } = q;
              onChange(
                picked
                  ? { ...rest, showIf: { question: picked.question, equals: picked.equals } }
                  : rest,
              );
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 text-base"
          >
            <option value="">{t('question.always')}</option>
            {conditions.map((c) => (
              <option key={`${c.question}=${c.equals}`} value={`${c.question}=${c.equals}`}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </article>
  );
}
