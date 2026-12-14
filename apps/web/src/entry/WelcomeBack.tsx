// "Welcome back, Jane." A returning visitor on their own phone (decision 0075):
// the details they gave last time, one Sign in, and only what is new since:
// an agreement to sign (new wording, or one the site asks for every visit) and
// a document to give again (expired, or no longer on file). The site's
// questions are asked fresh, never filled in (decision 0021). Never on a kiosk.
//
// Fetched on demand, early: as soon as the page sees a remembered visitor.
import type { CoveredAgreement, DocumentKind, EntryVisitorType } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import type { GivenDocument } from './DocumentStep.tsx';
import { rememberedDocument } from './pass-store.ts';
import { Button, Notice, Screen } from '../ui/ui.tsx';
import { Questions, unanswered } from './EntryPage.tsx';
import { shownQuestions } from '@app/shared/rules';

/** What "Welcome back" asks the site as it opens; each answer is used once. */
export interface WelcomeChecks {
  /** Agreements this phone signed and need not sign again; null if the site did not answer. */
  covered: Promise<CoveredAgreement[] | null>;
  /** Documents on file and still current, given as they are. */
  onFile: Promise<Record<string, GivenDocument>>;
}

/** Today where the phone is, as YYYY-MM-DD (a document's expiry is a day). */
const localDay = () => new Intl.DateTimeFormat('en-CA').format(new Date());

/**
 * Asks, as "Welcome back" opens: which agreements are covered (decision 0035,
 * only with a token, an email and an agreement that can be reused), and
 * whether each document this phone gave before is still on file and current.
 * Any failure covers nothing: the visitor is asked, as on any visit.
 */
export function startChecks(
  entryToken: string,
  vt: EntryVisitorType,
  email: string,
  returningToken: string | null,
): WelcomeChecks {
  const covered =
    returningToken && email && vt.agreements.some((a) => a.reusable)
      ? api.returning(entryToken, { token: returningToken, email, visitorTypeId: vt.id }).then(
          (a) => a.covered,
          () => null,
        )
      : Promise.resolve([]);
  const onFile = Promise.all(
    vt.documents.map(async (kind): Promise<[DocumentKind, GivenDocument]> => {
      const token = rememberedDocument.get(entryToken, kind);
      if (!token) return [kind, null];
      try {
        const d = await api.documentOnFile(entryToken, token);
        return [kind, d.expiresOn >= localDay() ? { kind, token } : null];
      } catch (e) {
        if (e instanceof ApiError && e.code === 'not_found')
          rememberedDocument.clear(entryToken, kind);
        return [kind, null];
      }
    }),
  ).then((found) => Object.fromEntries(found.filter(([, d]) => d !== null)));
  return { covered, onFile };
}

export function WelcomeBack({
  eyebrow,
  logo,
  welcome,
  firstName,
  company,
  host,
  typeName,
  type,
  answers,
  onAnswersChange,
  checks,
  onSignIn,
  onChange,
  forgetLabel,
  onForget,
  submitting,
  notice,
  trouble,
}: {
  eyebrow: string;
  logo: { src: string; alt: string } | undefined;
  /** The site's own greeting, as on the first screen of any sign-in. */
  welcome: string | undefined;
  firstName: string;
  company: string;
  host: string;
  /** Shown only where the site has more than one visitor type. */
  typeName: string | null;
  type: EntryVisitorType;
  answers: Record<string, string>;
  onAnswersChange: (a: Record<string, string>) => void;
  /** Started as the page opened (startChecks). */
  checks: Promise<WelcomeChecks> | null;
  /** With the documents on file and current; what is covered, the page already holds. */
  onSignIn: (onFile: Record<string, GivenDocument>) => void;
  /** Back to the full form (or the type choice), everything filled in. */
  onChange: () => void;
  forgetLabel: string;
  onForget: () => void;
  submitting: boolean;
  notice: string | null;
  trouble?: ReactNode;
}) {
  const { t, language } = useI18n();
  const [showErrors, setShowErrors] = useState(false);
  // What is new: null until the site has answered.
  const [covered, setCovered] = useState<CoveredAgreement[] | null>(null);
  const [onFile, setOnFile] = useState<Record<string, GivenDocument> | null>(null);
  const [waiting, setWaiting] = useState(false);
  const answered =
    useRef<Promise<[CoveredAgreement[] | null, Record<string, GivenDocument>]>>(null);
  useEffect(() => {
    let current = true;
    const none: [null, Record<string, GivenDocument>] = [null, {}];
    const all = checks
      ? checks.then((c) => Promise.all([c.covered, c.onFile])).catch(() => none)
      : Promise.resolve(none);
    answered.current = all;
    void all.then(([c, f]) => {
      if (!current) return;
      setCovered(c);
      setOnFile(f);
    });
    return () => {
      current = false;
    };
  }, [checks, type]);
  // Each failed Sign in moves focus to the first question still to answer.
  const [attempts, setAttempts] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (attempts === 0) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const target =
      first instanceof HTMLFieldSetElement ? first.querySelector<HTMLElement>('input') : first;
    target?.focus();
  }, [attempts]);
  const asked = shownQuestions(type.questions, answers);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (unanswered(asked, answers)) {
      setShowErrors(true);
      setAttempts((n) => n + 1);
      return;
    }
    // Sign in waits for the checks (most often already answered).
    setWaiting(true);
    void answered.current?.then(([, f]) => {
      setWaiting(false);
      onSignIn(f);
    });
  };
  const items = [
    ...(covered
      ? type.agreements
          .filter((a) => !covered.some((c) => c.revisionId === a.revisionId))
          .map((a) =>
            t('welcome.sign', {
              title: localize(a.title, language === 'es' && a.body.es !== undefined ? 'es' : 'en'),
            }),
          )
      : []),
    ...(onFile
      ? type.documents
          .filter((kind) => !onFile[kind])
          .map((kind) => t('welcome.document', { document: t(`upload.kind.${kind}`) }))
      : []),
  ];
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      welcome={welcome}
      title={t('welcome.title', { name: firstName })}
      footer={
        <>
          {trouble}
          <Button type="submit" form="welcome" disabled={submitting || waiting}>
            {t(submitting || waiting ? 'signIn.submitting' : 'welcome.signIn')}
          </Button>
        </>
      }
    >
      {notice && <Notice tone="warning">{notice}</Notice>}
      <p className="text-lg">{t(company || host ? 'welcome.same' : 'welcome.sameDetails')}</p>
      <dl className="flex min-w-0 flex-col gap-2 rounded-(--radius-control) border border-line bg-surface px-4 py-3">
        {company && (
          <div>
            <dt className="text-sm text-ink-muted">{t('details.company')}</dt>
            <dd className="text-lg font-semibold break-words">{company}</dd>
          </div>
        )}
        {host && (
          <div>
            <dt className="text-sm text-ink-muted">{t('pass.visiting')}</dt>
            <dd className="text-lg font-semibold break-words">{host}</dd>
          </div>
        )}
        {typeName && (
          <div>
            <dt className="text-sm text-ink-muted">{t('welcome.as')}</dt>
            <dd className="text-lg font-semibold break-words">{typeName}</dd>
          </div>
        )}
      </dl>
      <Button variant="secondary" onClick={onChange}>
        {t('welcome.change')}
      </Button>
      {items.length > 0 && (
        <section aria-labelledby="welcome-new" className="flex flex-col gap-2">
          <h2 id="welcome-new" className="text-lg font-semibold">
            {t('welcome.newTitle')}
          </h2>
          <ul className="flex list-disc flex-col gap-1 pl-6">
            {items.map((item) => (
              <li key={item} className="break-words">
                {item}
              </li>
            ))}
          </ul>
        </section>
      )}
      <form id="welcome" ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Questions
          type={type}
          answers={answers}
          onAnswersChange={onAnswersChange}
          showErrors={showErrors}
        />
      </form>
      {/* Plain to see on a shared phone: the next person starts over in one tap. */}
      <Button variant="secondary" onClick={onForget}>
        {forgetLabel}
      </Button>
    </Screen>
  );
}
