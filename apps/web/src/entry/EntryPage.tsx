// What a visitor sees after scanning a site's QR code: choose who they are,
// give their details, answer the site's questions, read and sign each
// agreement, and get a pass. One step per screen, in their language.
import type { EntryAgreement, EntryConfig, EntryVisitorType, LocalizedText } from '@app/shared';
import { localize } from '@app/shared/locale';
import { shownQuestions } from '@app/shared/rules';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { useLocation } from 'wouter';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, ChoiceGroup, Notice, Screen, TextField } from '../ui/ui.tsx';
import { passStore } from './pass-store.ts';
import { SignaturePad } from './SignaturePad.tsx';

interface Person {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  hostName: string;
}

interface Signature {
  signedName: string;
  drawing: string;
  typedOnly: boolean;
}

type Step =
  | { name: 'type' }
  | { name: 'details' }
  | { name: 'questions' }
  | { name: 'agreement'; index: number }
  | { name: 'blocked'; message: LocalizedText };

const EMPTY_PERSON: Person = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  hostName: '',
};
const EMPTY_SIGNATURE: Signature = { signedName: '', drawing: '', typedOnly: false };
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export function EntryPage({ entryToken }: { entryToken: string }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<EntryConfig | null>(null);
  const [loadError, setLoadError] = useState<'not_found' | 'failed' | null>(null);
  const [existingPass, setExistingPass] = useState(() => passStore.get(entryToken));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    api.entryConfig(entryToken).then(
      (c) => {
        if (current) setConfig(c);
      },
      (e: unknown) => {
        if (current)
          setLoadError(e instanceof ApiError && e.code === 'not_found' ? 'not_found' : 'failed');
      },
    );
    return () => {
      current = false;
    };
  }, [entryToken, attempt]);

  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };

  if (loadError === 'not_found') {
    return (
      <Screen title={t('entry.notFound.title')}>
        <p className="text-lg text-ink-muted">{t('entry.notFound.body')}</p>
      </Screen>
    );
  }
  if (loadError === 'failed') {
    return (
      <Screen
        title={t('entry.loadFailed')}
        footer={<Button onClick={retry}>{t('common.retry')}</Button>}
      />
    );
  }
  if (!config) {
    return <Screen title={t('common.loading')} />;
  }
  if (existingPass) {
    return (
      <AlreadySignedIn
        config={config}
        entryToken={entryToken}
        passToken={existingPass}
        onSomeoneElse={() => {
          setExistingPass(null);
        }}
      />
    );
  }
  return <SignInFlow config={config} entryToken={entryToken} onConfigChanged={setConfig} />;
}

type SiteLogo = { src: string; alt: string } | undefined;

function siteLogo(config: EntryConfig): SiteLogo {
  return config.site.logoUrl
    ? { src: config.site.logoUrl, alt: config.site.organizationName }
    : undefined;
}

function siteLabel(config: EntryConfig) {
  return `${config.site.organizationName} · ${config.site.locationName}`;
}

function AlreadySignedIn({
  config,
  entryToken,
  passToken,
  onSomeoneElse,
}: {
  config: EntryConfig;
  entryToken: string;
  passToken: string;
  onSomeoneElse: () => void;
}) {
  const { t } = useI18n();
  const [, navigate] = useLocation();
  return (
    <Screen
      eyebrow={siteLabel(config)}
      title={t('entry.alreadySignedIn')}
      footer={
        <>
          <Button
            onClick={() => {
              navigate(`/e/${entryToken}/pass/${passToken}`);
            }}
          >
            {t('entry.viewPass')}
          </Button>
          <Button variant="secondary" onClick={onSomeoneElse}>
            {t('entry.someoneElse')}
          </Button>
        </>
      }
    />
  );
}

function SignInFlow({
  config,
  entryToken,
  onConfigChanged,
}: {
  config: EntryConfig;
  entryToken: string;
  onConfigChanged: (config: EntryConfig) => void;
}) {
  const { t, language } = useI18n();
  const [, navigate] = useLocation();
  const onlyType = config.visitorTypes.length === 1 ? config.visitorTypes[0] : undefined;
  const [typeId, setTypeId] = useState<string | undefined>(onlyType?.id);
  const [step, setStep] = useState<Step>(onlyType ? { name: 'details' } : { name: 'type' });
  const [person, setPerson] = useState<Person>(EMPTY_PERSON);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [signatures, setSignatures] = useState<Record<string, Signature>>({});
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const type = config.visitorTypes.find((v) => v.id === typeId);
  const eyebrow = siteLabel(config);
  const logo = siteLogo(config);

  /** The step after the details screen, or null when there is nothing left but to sign in. */
  const stepAfterDetails = (vt: EntryVisitorType): Step | null =>
    vt.questions.length
      ? { name: 'questions' }
      : vt.agreements.length
        ? { name: 'agreement', index: 0 }
        : null;

  async function submit(vt: EntryVisitorType, signed: Record<string, Signature>) {
    setSubmitting(true);
    setNotice(null);
    try {
      const result = await api.signIn(entryToken, {
        visitorTypeId: vt.id,
        language,
        person: {
          firstName: person.firstName,
          lastName: person.lastName,
          email: person.email,
          phone: person.phone,
          company: person.company,
        },
        hostName: person.hostName,
        // Only questions actually asked: an earlier answer may have hidden one.
        answers: Object.fromEntries(
          shownQuestions(vt.questions, answers).map((q) => [q.key, answers[q.key] ?? '']),
        ),
        signatures: vt.agreements
          .filter((a) => signed[a.revisionId])
          .map((a) => {
            const s = signed[a.revisionId] ?? EMPTY_SIGNATURE;
            return {
              revisionId: a.revisionId,
              contentHash:
                (language === 'es' ? a.contentHash.es : undefined) ?? a.contentHash.en ?? '',
              signedName: s.signedName,
              ...(s.typedOnly ? {} : { drawing: s.drawing }),
            };
          }),
      });
      if (result.outcome === 'blocked') {
        setStep({ name: 'blocked', message: result.message });
        return;
      }
      passStore.set(entryToken, result.passToken);
      navigate(`/e/${entryToken}/pass/${result.passToken}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'agreement_changed') {
        // Show the current wording and ask for signatures again.
        onConfigChanged(await api.entryConfig(entryToken));
        setSignatures({});
        setStep({ name: 'agreement', index: 0 });
        setNotice(t('agreement.changed'));
      } else {
        setNotice(
          t(
            e instanceof ApiError && e.code === 'rate_limited'
              ? 'signIn.rateLimited'
              : 'signIn.failed',
          ),
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (step.name === 'blocked') {
    return (
      <Screen eyebrow={eyebrow} logo={logo} title={t('blocked.title')}>
        <Notice tone="warning">
          <p className="text-lg">{localize(step.message, language)}</p>
        </Notice>
      </Screen>
    );
  }

  if (step.name === 'type' || !type) {
    return (
      <TypeStep
        eyebrow={eyebrow}
        logo={logo}
        config={config}
        selected={typeId}
        onChoose={(id) => {
          setTypeId(id);
          setAnswers({});
          setSignatures({});
          setStep({ name: 'details' });
        }}
      />
    );
  }

  if (step.name === 'details') {
    return (
      <DetailsStep
        eyebrow={eyebrow}
        logo={logo}
        person={person}
        onChange={setPerson}
        onBack={
          onlyType
            ? undefined
            : () => {
                setStep({ name: 'type' });
              }
        }
        onNext={() => {
          const next = stepAfterDetails(type);
          if (next) setStep(next);
          else void submit(type, {});
        }}
        submitting={submitting}
        notice={notice}
      />
    );
  }

  if (step.name === 'questions') {
    return (
      <QuestionsStep
        eyebrow={eyebrow}
        logo={logo}
        type={type}
        answers={answers}
        onChange={setAnswers}
        onBack={() => {
          setStep({ name: 'details' });
        }}
        onNext={() => {
          if (type.agreements.length) setStep({ name: 'agreement', index: 0 });
          else void submit(type, {});
        }}
        submitting={submitting}
        notice={notice}
      />
    );
  }

  const agreement = type.agreements[step.index];
  if (!agreement) return null;
  return (
    <AgreementStep
      key={agreement.revisionId}
      eyebrow={eyebrow}
      logo={logo}
      agreement={agreement}
      index={step.index}
      total={type.agreements.length}
      initial={signatures[agreement.revisionId] ?? EMPTY_SIGNATURE}
      submitting={submitting}
      notice={notice}
      onBack={() => {
        setNotice(null);
        setStep(
          step.index > 0
            ? { name: 'agreement', index: step.index - 1 }
            : type.questions.length
              ? { name: 'questions' }
              : { name: 'details' },
        );
      }}
      onSign={(signature) => {
        const signed = { ...signatures, [agreement.revisionId]: signature };
        setSignatures(signed);
        setNotice(null);
        if (step.index + 1 < type.agreements.length)
          setStep({ name: 'agreement', index: step.index + 1 });
        else void submit(type, signed);
      }}
    />
  );
}

function TypeStep({
  eyebrow,
  logo,
  config,
  selected,
  onChoose,
}: {
  eyebrow: string;
  logo: SiteLogo;
  config: EntryConfig;
  selected: string | undefined;
  onChoose: (id: string) => void;
}) {
  const { t, language } = useI18n();
  return (
    <Screen eyebrow={eyebrow} logo={logo} title={t('entry.chooseType')}>
      <div className="flex flex-col gap-3">
        {config.visitorTypes.map((vt) => (
          <button
            key={vt.id}
            type="button"
            aria-pressed={selected === vt.id}
            onClick={() => {
              onChoose(vt.id);
            }}
            className="min-h-16 rounded-(--radius-control) border border-line px-5 text-left text-lg font-semibold hover:border-accent hover:bg-accent/5"
          >
            {localize(vt.name, language)}
          </button>
        ))}
      </div>
    </Screen>
  );
}

function DetailsStep({
  eyebrow,
  logo,
  person,
  onChange,
  onBack,
  onNext,
  submitting,
  notice,
}: {
  eyebrow: string;
  logo: SiteLogo;
  person: Person;
  onChange: (p: Person) => void;
  onBack: (() => void) | undefined;
  onNext: () => void;
  submitting: boolean;
  notice: string | null;
}) {
  const { t } = useI18n();
  const [showErrors, setShowErrors] = useState(false);
  const set = (field: keyof Person) => (value: string) => {
    onChange({ ...person, [field]: value });
  };
  const errors = {
    firstName: person.firstName.trim() ? undefined : t('common.required'),
    lastName: person.lastName.trim() ? undefined : t('common.required'),
    email:
      !person.email.trim() || looksLikeEmail(person.email.trim())
        ? undefined
        : t('details.emailInvalid'),
  };
  const shown = (e: string | undefined) => (showErrors ? e : undefined);

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (errors.firstName || errors.lastName || errors.email) {
      setShowErrors(true);
      return;
    }
    onNext();
  };

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('details.title')}
      footer={
        <>
          <Button type="submit" form="details" disabled={submitting}>
            {t(submitting ? 'signIn.submitting' : 'common.continue')}
          </Button>
          {onBack && (
            <Button variant="secondary" onClick={onBack}>
              {t('common.back')}
            </Button>
          )}
        </>
      }
    >
      {notice && <Notice tone="warning">{notice}</Notice>}
      <form id="details" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('details.firstName')}
          value={person.firstName}
          onChange={set('firstName')}
          autoComplete="given-name"
          maxLength={80}
          error={shown(errors.firstName)}
        />
        <TextField
          label={t('details.lastName')}
          value={person.lastName}
          onChange={set('lastName')}
          autoComplete="family-name"
          maxLength={80}
          error={shown(errors.lastName)}
        />
        <TextField
          label={t('details.email')}
          type="email"
          value={person.email}
          onChange={set('email')}
          autoComplete="email"
          maxLength={254}
          optional
          hint={t('details.emailHint')}
          error={shown(errors.email)}
        />
        <TextField
          label={t('details.phone')}
          type="tel"
          value={person.phone}
          onChange={set('phone')}
          autoComplete="tel"
          maxLength={40}
          optional
        />
        <TextField
          label={t('details.company')}
          value={person.company}
          onChange={set('company')}
          autoComplete="organization"
          maxLength={160}
          optional
        />
        <TextField
          label={t('details.host')}
          value={person.hostName}
          onChange={set('hostName')}
          maxLength={120}
          optional
        />
      </form>
    </Screen>
  );
}

function QuestionsStep({
  eyebrow,
  logo,
  type,
  answers,
  onChange,
  onBack,
  onNext,
  submitting,
  notice,
}: {
  eyebrow: string;
  logo: SiteLogo;
  type: EntryVisitorType;
  answers: Record<string, string>;
  onChange: (a: Record<string, string>) => void;
  onBack: () => void;
  onNext: () => void;
  submitting: boolean;
  notice: string | null;
}) {
  const { t, language } = useI18n();
  const [showErrors, setShowErrors] = useState(false);
  const set = (key: string) => (value: string) => {
    onChange({ ...answers, [key]: value });
  };
  const missing = (key: string, required: boolean) =>
    showErrors && required && !answers[key]?.trim() ? t('questions.answerThis') : undefined;

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (
      shownQuestions(type.questions, answers).some((q) => q.required && !answers[q.key]?.trim())
    ) {
      setShowErrors(true);
      return;
    }
    onNext();
  };

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('questions.title')}
      footer={
        <>
          <Button type="submit" form="questions" disabled={submitting}>
            {t(submitting ? 'signIn.submitting' : 'common.continue')}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      {notice && <Notice tone="warning">{notice}</Notice>}
      <form id="questions" onSubmit={submit} noValidate className="flex flex-col gap-6">
        {shownQuestions(type.questions, answers).map((q) => {
          const label = localize(q.label, language);
          switch (q.type) {
            case 'text':
              return (
                <TextField
                  key={q.key}
                  label={label}
                  value={answers[q.key] ?? ''}
                  onChange={set(q.key)}
                  maxLength={q.maxLength}
                  optional={!q.required}
                  error={missing(q.key, q.required)}
                />
              );
            case 'yes_no':
              return (
                <ChoiceGroup
                  key={q.key}
                  legend={label}
                  layout="row"
                  value={answers[q.key]}
                  onChange={set(q.key)}
                  error={missing(q.key, q.required)}
                  options={[
                    { value: 'yes', label: t('questions.yes') },
                    { value: 'no', label: t('questions.no') },
                  ]}
                />
              );
            case 'choice':
              return (
                <ChoiceGroup
                  key={q.key}
                  legend={label}
                  value={answers[q.key]}
                  onChange={set(q.key)}
                  error={missing(q.key, q.required)}
                  options={q.options.map((o) => ({
                    value: o.value,
                    label: localize(o.label, language),
                  }))}
                />
              );
          }
        })}
      </form>
    </Screen>
  );
}

function AgreementStep({
  eyebrow,
  logo,
  agreement,
  index,
  total,
  initial,
  submitting,
  notice,
  onBack,
  onSign,
}: {
  eyebrow: string;
  logo: SiteLogo;
  agreement: EntryAgreement;
  index: number;
  total: number;
  initial: Signature;
  submitting: boolean;
  notice: string | null;
  onBack: () => void;
  onSign: (s: Signature) => void;
}) {
  const { t, language } = useI18n();
  const [signature, setSignature] = useState<Signature>(initial);
  const [showErrors, setShowErrors] = useState(false);
  // An agreement with no Spanish wording is shown, and signed, in English.
  const shownIn = language === 'es' && agreement.body.es !== undefined ? 'es' : 'en';
  const hasStroke = /L/.test(signature.drawing);
  const errors = {
    name: signature.signedName.trim() ? undefined : t('agreement.nameRequired'),
    drawing: signature.typedOnly || hasStroke ? undefined : t('agreement.drawingRequired'),
  };

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (errors.name || errors.drawing) {
      setShowErrors(true);
      return;
    }
    onSign(signature);
  };

  return (
    <Screen
      eyebrow={t('agreement.progress', { n: index + 1, total })}
      logo={logo}
      title={localize(agreement.title, shownIn)}
      footer={
        <>
          <Button type="submit" form="agreement" disabled={submitting}>
            {t(submitting ? 'signIn.submitting' : 'agreement.sign')}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      <p className="sr-only">{eyebrow}</p>
      {notice && <Notice tone="warning">{notice}</Notice>}
      <div
        lang={shownIn}
        className="max-h-[45dvh] overflow-y-auto rounded-(--radius-control) border border-line bg-surface p-4 text-base leading-relaxed whitespace-pre-line"
        tabIndex={0}
      >
        {localize(agreement.body, shownIn)}
      </div>
      <form id="agreement" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('agreement.typeName')}
          value={signature.signedName}
          onChange={(signedName) => {
            setSignature({ ...signature, signedName });
          }}
          autoComplete="name"
          maxLength={160}
          error={showErrors ? errors.name : undefined}
        />
        {!signature.typedOnly && (
          <SignaturePad
            label={t('agreement.draw')}
            hint={t('agreement.drawHint')}
            clearLabel={t('agreement.clear')}
            value={signature.drawing}
            invalid={showErrors && !!errors.drawing}
            onChange={(drawing) => {
              setSignature((s) => ({ ...s, drawing }));
            }}
          />
        )}
        <label className="flex min-h-(--spacing-touch) items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={signature.typedOnly}
            onChange={(e) => {
              setSignature({ ...signature, typedOnly: e.target.checked });
            }}
            className="size-5 shrink-0 accent-(--color-accent)"
          />
          {t('agreement.typedOnly')}
        </label>
        {showErrors && errors.drawing && (
          <p className="text-sm font-medium text-danger">{errors.drawing}</p>
        )}
      </form>
    </Screen>
  );
}
