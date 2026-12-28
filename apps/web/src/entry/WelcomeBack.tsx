// "Welcome back, Jane." A returning visitor on their own phone (decision 0081):
// the details they gave last time, one Sign in, and only what is new since:
// an agreement to sign (new wording, or one the site asks for every visit) and
// a document to give again (expired, or no longer on file). The site's
// questions are asked fresh, never filled in (decision 0021). Never on a kiosk.
//
// Everything only a returning visitor needs lives here, so a first visit never
// downloads it: whether "Welcome back" applies, what this phone keeps of the
// last visit, the checks with the site, and whether a pass kept on the phone
// is still open. Fetched on demand, early: as soon as the page sees a
// remembered visitor or a kept pass.
//
// An invited visitor (decision 0088) arrives here too: the invite page left
// their details, the invite's type and host, and its certificates on the
// phone. The greeting says they are expected; the agreements they signed
// before arriving are covered, as the site confirms; the questions are asked
// fresh, as for everyone.
import type { CoveredAgreement, DocumentKind, EntryConfig, EntryVisitorType } from '@app/shared';
import { localize } from '@app/shared/locale';
import { looksLikeEmail, looksLikePhone, shownQuestions } from '@app/shared/rules';
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { api, ApiError } from '../api.ts';
import type { GivenDocument } from './DocumentStep.tsx';
import { rememberedDocument } from './pass-store.ts';
import { dropPassCopyFor, keptSignIn, keptSignOuts, refreshPassCopy } from './phone-offline.ts';
import { bounded } from '../bounded.ts';
import { heldInvite } from './invite-store.ts';
import { inviteApi } from '../invite-api.ts';
import { useInviteI18n } from '../i18n/invite.tsx';
import { Button, Notice, Screen } from '../ui/ui.tsx';
import { Questions, unanswered } from './EntryPage.tsx';

/** What a visitor chose at a site last time, for "Welcome back". */
export interface LastVisit {
  visitorTypeId: string;
  /** From the site's host list; checked against today's list before use. */
  hostId: string;
  /** Typed, where the site has no list. */
  hostName: string;
}
const visitKey = (entryToken: string) => `last-visit:${entryToken}`;

/**
 * The visitor type and host of this phone's last sign-in at a QR code, so the
 * next visit can ask "Same company and host as last time?". Never the answers
 * to the site's questions (decision 0021): those are asked fresh every visit.
 * Never kept on a kiosk; cleared by "Not you?".
 */
export const lastVisit = {
  get: (entryToken: string): LastVisit | null => {
    try {
      const v = JSON.parse(
        localStorage.getItem(visitKey(entryToken)) ?? 'null',
      ) as Partial<LastVisit> | null;
      if (!v?.visitorTypeId) return null;
      return {
        visitorTypeId: v.visitorTypeId,
        hostId: typeof v.hostId === 'string' ? v.hostId : '',
        hostName: typeof v.hostName === 'string' ? v.hostName : '',
      };
    } catch {
      return null;
    }
  },
  set: (entryToken: string, v: LastVisit) => {
    // Exactly these three fields, whatever else the caller's object holds.
    const { visitorTypeId, hostId, hostName } = v;
    localStorage.setItem(visitKey(entryToken), JSON.stringify({ visitorTypeId, hostId, hostName }));
  },
  clearAll: () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('last-visit:')) localStorage.removeItem(k);
  },
};

/**
 * Whether a pass kept on this phone is closed by now (signed out by staff, or
 * at the end of the day) or gone. Then the page forgets it, and the visitor
 * signs in again without first tapping past "You're signed in here". No
 * answer throws: the pass is offered, as before.
 */
export async function passClosed(entryToken: string, passToken: string): Promise<boolean> {
  // A sign-in this phone kept with no signal (decision 0094): the site does
  // not have it yet, so its answer says nothing. Open until a sign-out is kept.
  if (keptSignIn(entryToken, passToken))
    return keptSignOuts(entryToken).some((s) => s.passToken === passToken);
  try {
    const pass = await api.pass(entryToken, passToken);
    const closed = pass.signedOutAt !== null;
    // Signed out by staff or by the site meanwhile: the phone's copy is kept
    // with that time, and goes 24 hours after it (decision 0130).
    if (closed) refreshPassCopy(entryToken, passToken, pass);
    return closed;
  } catch (e) {
    // Gone, or its link ended (decision 0130): the copy goes now.
    if (e instanceof ApiError && (e.code === 'not_found' || e.code === 'pass_ended')) {
      dropPassCopyFor(entryToken, passToken);
      return true;
    }
    throw e;
  }
}

/**
 * "Welcome back" applies when the remembered details still pass today's rules
 * and the type chosen last time is still offered (or it is the site's only
 * one). A host no longer on the site's list is left out.
 */
function welcomeFor(
  config: EntryConfig,
  entryToken: string,
  person: { firstName: string; lastName: string; email: string; phone: string },
): (LastVisit & { type: EntryVisitorType; invited: boolean }) | null {
  const email = person.email.trim();
  const phone = person.phone.trim();
  if (!person.firstName.trim() || !person.lastName.trim() || (!email && !phone)) return null;
  if ((email && !looksLikeEmail(email)) || (phone && !looksLikePhone(phone))) return null;
  // An invite this phone holds (decision 0088) names the type and host; the
  // site says at the check whether it is this site's.
  const invite = heldInvite.get();
  const invitedType = config.visitorTypes.find((v) => v.id === invite?.visitorTypeId);
  const last = invite && invitedType ? invite : lastVisit.get(entryToken);
  const type =
    config.visitorTypes.find((v) => v.id === last?.visitorTypeId) ??
    (config.visitorTypes.length === 1 ? config.visitorTypes[0] : undefined);
  if (!type) return null;
  const hosts = config.site.hosts;
  const hostId = last && hosts.some((h) => h.id === last.hostId) ? last.hostId : '';
  return {
    type,
    invited: !!invitedType,
    visitorTypeId: type.id,
    hostId,
    // The invite's host by name when not on the site's list: the person who invited them.
    hostName: hosts.length === 0 || (invitedType && !hostId) ? (last?.hostName ?? '') : '',
  };
}

/** Today where the phone is, as YYYY-MM-DD (a document's expiry is a day). */
const localDay = () => new Intl.DateTimeFormat('en-CA').format(new Date());

/**
 * What "Welcome back" asked the site as it opened: which agreements are
 * covered (decision 0035, only with a token, an email and an agreement that
 * can be reused), and whether each document this phone gave before is still
 * on file and current. Any failure covers nothing: the visitor is asked, as on
 * any visit. Asked once per type and email, even if the screen is shown again.
 * Sign in waits on these: none is waited for longer than 8 seconds, and no
 * answer in that time is a failure (decision 0124).
 */
let checks: {
  key: string;
  covered: Promise<CoveredAgreement[] | null>;
  onFile: Promise<Record<string, GivenDocument>>;
  /** The invite's token, when the site said it is open here for this type (decision 0088). */
  invite: Promise<string | null>;
  /** The covered answer has been used for a sign-in. */
  used: boolean;
  /** The invite has been given to a sign-in. */
  inviteUsed: boolean;
} | null = null;

function checksFor(
  entryToken: string,
  vt: EntryVisitorType,
  email: string,
  returningToken: string | null,
) {
  const key = `${entryToken} ${vt.id} ${email}`;
  if (checks?.key === key) return checks;
  const returned =
    returningToken && email && vt.agreements.some((a) => a.reusable)
      ? bounded(
          () => api.returning(entryToken, { token: returningToken, email, visitorTypeId: vt.id }),
          { visitor: true },
        ).then(
          (a) => a.covered,
          // No answer (none in 8 seconds, or no connection): nothing is covered,
          // and Sign in does not wait 8 seconds more to ask again. Any other
          // failure (too many requests) is asked again at Sign in.
          (e: unknown) => (e instanceof ApiError && e.status === 0 ? [] : null),
        )
      : Promise.resolve([]);
  // An invite for this type (decision 0088): is it this site's and still
  // open, and what was signed through it? Ended: the phone forgets it.
  const held = heldInvite.get();
  const invited =
    held && held.visitorTypeId === vt.id && email
      ? bounded(() => inviteApi.check(entryToken, { token: held.token, visitorTypeId: vt.id }), {
          visitor: true,
        }).then(
          (r) => {
            if (r.state === 'ended') heldInvite.clear();
            return r.state === 'open' ? r.covered : null;
          },
          () => null,
        )
      : Promise.resolve(null);
  const covered = Promise.all([invited, returned]).then(([fromInvite, fromPhone]) =>
    fromInvite
      ? [
          ...fromInvite,
          ...(fromPhone ?? []).filter(
            (c) => !fromInvite.some((i) => i.revisionId === c.revisionId),
          ),
        ]
      : fromPhone,
  );
  const onFile = Promise.all(
    vt.documents.map(async (kind): Promise<[DocumentKind, GivenDocument]> => {
      // One given at this QR code before, or added on the invite page.
      const token = rememberedDocument.get(entryToken, kind) ?? held?.documents[kind];
      if (!token) return [kind, null];
      try {
        const d = await bounded(() => api.documentOnFile(entryToken, token), { visitor: true });
        return [kind, d.expiresOn >= localDay() ? { kind, token } : null];
      } catch (e) {
        if (e instanceof ApiError && e.code === 'not_found')
          rememberedDocument.clear(entryToken, kind);
        return [kind, null];
      }
    }),
  ).then((found) => Object.fromEntries(found.filter(([, d]) => d !== null)));
  const invite = invited.then((r) => (r && held ? held.token : null));
  checks = { key, covered, onFile, invite, used: false, inviteUsed: false };
  return checks;
}

/**
 * The covered answer, once, for a sign-in with this type and email: at Sign
 * in here, or at the details' Continue after Edit. Asking the site again would
 * count twice against a crew on one Wi-Fi (decision 0065). Null: ask it.
 */
export function takeCovered(entryToken: string, typeId: string, email: string) {
  const c = checks;
  if (!c || c.used || c.key !== `${entryToken} ${typeId} ${email}`) return null;
  c.used = true;
  return c.covered;
}

/**
 * The invite's token for the sign-in that used the covered answer above, once
 * (decision 0088): only when the site said the invite is open here, for this
 * type and email. A sign-in sent again (after "ended", or changed wording)
 * goes without it, so the phone never repeats a refused invite.
 */
export async function takeInvite(): Promise<string | null> {
  const c = checks;
  if (!c?.used || c.inviteUsed) return null;
  c.inviteUsed = true;
  return c.invite;
}

/**
 * After a sign-in at this QR code: what the phone keeps for next time (the
 * type and host, never the answers), and, when the sign-in used the invite,
 * its certificates kept for this QR code and the invite forgotten.
 */
export function signedIn(entryToken: string, last: LastVisit) {
  lastVisit.set(entryToken, last);
  const held = heldInvite.get();
  if (held && checks?.inviteUsed && checks.key.startsWith(`${entryToken} `)) {
    for (const [kind, token] of Object.entries(held.documents))
      if (!rememberedDocument.get(entryToken, kind))
        rememberedDocument.set(entryToken, kind, token);
    heldInvite.clear();
  }
}

export function WelcomeBack({
  eyebrow,
  logo,
  welcome,
  config,
  entryToken,
  person,
  returningToken,
  answers,
  onAnswersChange,
  onReady,
  onSignIn,
  onChange,
  onForget,
  submitting,
  notice,
  trouble,
}: {
  eyebrow: string;
  logo: { src: string; alt: string } | undefined;
  /** The site's own greeting, as on the first screen of any sign-in. */
  welcome: string | undefined;
  config: EntryConfig;
  entryToken: string;
  person: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    company: string;
    hostId: string;
    hostName: string;
  };
  returningToken: string | null;
  answers: Record<string, string>;
  onAnswersChange: (a: Record<string, string>) => void;
  /** It applies: the type and host from last time, for the page to use. */
  onReady: (last: LastVisit) => void;
  /** With the documents on file and current; what is covered, takeCovered gives. */
  onSignIn: (vt: EntryVisitorType, onFile: Record<string, GivenDocument>) => void;
  /** Back to the full form (or the type choice), everything filled in. Also when it does not apply. */
  onChange: () => void;
  onForget: () => void;
  submitting: boolean;
  notice: string | null;
  trouble?: ReactNode;
}) {
  const { t, language } = useInviteI18n();
  // Worked out once, from the details as they were when it opened.
  const [found] = useState(() => welcomeFor(config, entryToken, person));
  // Expected today (decision 0088): until the site says the invite is not open here.
  const [invited, setInvited] = useState(found?.invited === true);
  const [showErrors, setShowErrors] = useState(false);
  // What is new: null until the site has answered.
  const [covered, setCovered] = useState<CoveredAgreement[] | null>(null);
  const [onFile, setOnFile] = useState<Record<string, GivenDocument> | null>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!found) {
      onChange();
      return;
    }
    onReady(found);
    const c = checksFor(entryToken, found.type, person.email.trim(), returningToken);
    let current = true;
    void Promise.all([c.covered, c.onFile, c.invite]).then(([cv, f, invite]) => {
      if (!current) return;
      setCovered(cv);
      setOnFile(f);
      setInvited(invite !== null);
    });
    return () => {
      current = false;
    };
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
  if (!found) return null;
  const type = found.type;
  const asked = shownQuestions(type.questions, answers);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (unanswered(asked, answers)) {
      setShowErrors(true);
      setAttempts((n) => n + 1);
      return;
    }
    // Sign in waits for the document check (most often already answered).
    setWaiting(true);
    void checksFor(entryToken, type, person.email.trim(), returningToken).onFile.then((f) => {
      setWaiting(false);
      onSignIn(type, f);
    });
  };
  const host = person.hostId
    ? (config.site.hosts.find((h) => h.id === person.hostId)?.name ?? '')
    : person.hostName.trim();
  const company = person.company.trim();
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
      title={t(invited ? 'invite.welcome.title' : 'welcome.title', {
        name: person.firstName.trim(),
      })}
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
      <p className="text-lg">
        {t(
          invited
            ? 'invite.welcome.ready'
            : company || host
              ? 'welcome.same'
              : 'welcome.sameDetails',
        )}
      </p>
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
        {config.visitorTypes.length > 1 && (
          <div>
            <dt className="text-sm text-ink-muted">{t('welcome.as')}</dt>
            <dd className="text-lg font-semibold break-words">{localize(type.name, language)}</dd>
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
        {t('details.notYou', {
          name: `${person.firstName.trim()} ${person.lastName.trim()}`,
        })}
      </Button>
    </Screen>
  );
}
