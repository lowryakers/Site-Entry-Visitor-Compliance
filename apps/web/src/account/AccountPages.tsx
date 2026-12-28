// Sign-up, sign-in and the emailed link. No passwords: an email link is the
// credential, so there is nothing to forget, reset or leak.
import { COMPANY, LEGAL_VERSIONS } from '@app/shared/legal';
import { SMS_CONSENT, toNanpE164 } from '@app/shared/leads';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { hasWebAddress } from '@app/shared/rules';
import { normalizeReferralCode } from '@app/shared/referrals';
import type { PackChoice } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { ApiError } from '../api.ts';
import { staffApi } from '../staff-api.ts';
import { unsentRollCallFor } from '../staff/offline.ts';
import type { MessageKey } from '../i18n/en.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, ChoiceGroup, FieldError, Notice, Screen, TextField } from '../ui/ui.tsx';
import { useScrollRestore } from '../ui/useScrollRestore.ts';

const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** Where a free webmail address reads its mail; none for a work domain (decision 0056). */
const WEBMAIL: Record<string, 'gmail' | 'outlook'> = {
  'gmail.com': 'gmail',
  'googlemail.com': 'gmail',
  'outlook.com': 'outlook',
  'hotmail.com': 'outlook',
  'live.com': 'outlook',
};

function webmailFor(email: string): { kind: 'gmail' | 'outlook'; href: string } | null {
  const kind = WEBMAIL[email.trim().split('@').pop()?.toLowerCase() ?? ''];
  if (kind === 'gmail')
    return {
      kind,
      href: `https://mail.google.com/mail/u/0/#search/from%3A${encodeURIComponent(COMPANY.email)}`,
    };
  if (kind === 'outlook') return { kind, href: 'https://outlook.live.com/mail/0/' };
  return null;
}

/**
 * After sign-up the account certainly exists, so say so. After a sign-in
 * request it stays vague on purpose: the screen must not reveal which emails
 * have accounts. Either way it says who the email is from and its subject, so
 * it can be searched for, and opens Gmail or Outlook for their own addresses.
 */
function CheckEmail({
  email,
  after,
  company,
  onStartAgain,
}: {
  email: string;
  after: 'signup' | 'login';
  /** The site's name, after sign-up: it is in the subject. */
  company?: string;
  onStartAgain: () => void;
}) {
  const { t, language } = useStaffI18n();
  const [status, setStatus] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  // Sending again sends a sign-in link, whose subject differs from the welcome's.
  const [resent, setResent] = useState(false);

  // Sending again asks for a sign-in link to the same address: after sign-up
  // too, since re-sending the sign-up itself would create a second site.
  const resend = async () => {
    setWaiting(true);
    try {
      await staffApi.requestLogin({ email, language });
      setStatus(t('checkEmail.sentAgain'));
      setResent(true);
    } catch {
      setStatus(t('checkEmail.resendFailed'));
    }
    setTimeout(() => {
      setWaiting(false);
    }, RESEND_WAIT_MS);
  };

  // The same words as the email's subject (the browser suite compares them).
  const subject = t(
    after === 'signup' && !resent ? 'checkEmail.subject.signup' : 'checkEmail.subject.login',
    { company: company ?? '…' },
  );
  const webmail = webmailFor(email);

  return (
    <Screen title={t('checkEmail.title')}>
      {/* A long work address wraps rather than pushing the page sideways. */}
      <p className="text-lg break-words">
        {t(after === 'signup' ? 'checkEmail.confirm' : 'checkEmail.body', { email })}
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-(--radius-card) border border-line bg-paper p-4">
        <dt className="text-ink-muted">{t('checkEmail.from')}</dt>
        <dd className="font-medium break-words">{COMPANY.email}</dd>
        <dt className="text-ink-muted">{t('checkEmail.subject')}</dt>
        <dd className="font-medium break-words">{subject}</dd>
      </dl>
      {webmail && (
        <a
          href={webmail.href}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-(--spacing-touch) items-center justify-center self-start rounded-(--radius-control) bg-accent px-5 font-semibold text-accent-ink hover:bg-accent-strong"
        >
          {t(webmail.kind === 'gmail' ? 'checkEmail.openGmail' : 'checkEmail.openOutlook')}
          <span className="sr-only"> {t('checkEmail.newTab')}</span>
        </a>
      )}
      <Button variant="secondary" disabled={waiting} onClick={() => void resend()}>
        {t('checkEmail.resend')}
      </Button>
      <p role="status" className="text-sm text-ink-muted">
        {status}
      </p>
      <button
        type="button"
        onClick={onStartAgain}
        className="self-start font-medium text-accent underline"
      >
        {t('checkEmail.startAgain')}
      </button>
    </Screen>
  );
}

/** The site's time zone: a list, so it is always one the server knows. */
function TimeZoneField({
  label,
  zones,
  value,
  onChange,
  error,
}: {
  label: string;
  zones: string[];
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 aria-invalid:border-danger"
      >
        {zones.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll('_', ' ')}
          </option>
        ))}
      </select>
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** How long "Send the link again" waits before it can be pressed again. */
const RESEND_WAIT_MS = 30_000;

/** A failure to show, as a message key so it follows the language switch. */
function useSubmitError() {
  const [error, setError] = useState<MessageKey | null>(null);
  const fail = useCallback((e: unknown) => {
    setError(
      e instanceof ApiError && e.code === 'rate_limited' ? 'signIn.rateLimited' : 'signIn.failed',
    );
  }, []);
  return { error, setError, fail };
}

/** The browser's own time zone, and every zone it knows, for the time zone list. */
function timeZones(): { current: string; all: string[] } {
  const current = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const known = Intl.supportedValuesOf('timeZone');
  // Some browsers report a zone ("UTC") that is not in their own list.
  return { current, all: known.includes(current) ? known : [current, ...known] };
}

/**
 * The fields a person types into. Their inputs keep what is in them, and the
 * form is read on submit: a redraw (the industries or settings arriving late,
 * while the person is typing) never writes into them. A controlled input is
 * written back to the last value React saw, so a value that reached the field
 * without React counting the change (autofill can do this) would be erased by
 * the next redraw: on iPhone, the company name was, once in hundreds of runs.
 */
const TYPED = ['organizationName', 'locationName', 'name', 'email'] as const;

export function SignUpPage() {
  const { t, language } = useStaffI18n();
  const [packs, setPacks] = useState<PackChoice[] | null>(null);
  // Nothing to offer (none configured, or the list would not load): sign-up
  // says so plainly instead of asking a required question with no answers.
  const [packsFailed, setPacksFailed] = useState(false);
  const [zones] = useState(timeZones);
  const blankForm = () => ({
    organizationName: '',
    // Pre-filled: most sites have one location, and it can be renamed later.
    locationName: t('signup.defaultLocation'),
    timezone: zones.current,
    // One industry offered is the answer, also after "Start again".
    packId: packs?.length === 1 ? (packs[0]?.id ?? '') : '',
    setup: packs?.length === 1 ? (packs[0]?.hasLean ? 'lean' : 'full') : '',
    name: '',
    email: '',
  });
  const [form, setForm] = useState(blankForm);
  const formRef = useRef<HTMLFormElement>(null);
  // The server's word on the time zone, shown on the field itself.
  const [timezoneRefused, setTimezoneRefused] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { error, setError, fail } = useSubmitError();
  // Optional and last (decision 0012): a mobile number, offered only while
  // phone capture is switched on, kept only with the ticked box (decision 0023).
  const [phoneCapture, setPhoneCapture] = useState(false);
  const [phone, setPhone] = useState('');
  const [smsConsent, setSmsConsent] = useState(false);
  const textable = phone.trim() !== '' && toNanpE164(phone) !== null;
  // A referral link (?ref=, decision 0098): read from this page's address, never
  // kept in a cookie. A code that is not a site's changes nothing, silently.
  const [ref] = useState(() =>
    normalizeReferralCode(new URLSearchParams(window.location.search).get('ref')),
  );
  const [referred, setReferred] = useState(false);

  // A reload puts the person back where they were, once the industries are in.
  useScrollRestore(packs !== null || packsFailed);

  useEffect(() => {
    staffApi.packs().then(
      (offered) => {
        setPacks(offered);
        // One industry offered: it is the answer, so it is chosen for them.
        // Only that field changes, and never over a choice already made: this
        // can land after the person has started typing.
        const only = offered.length === 1 ? offered[0] : undefined;
        if (only)
          setForm((f) =>
            f.packId ? f : { ...f, packId: only.id, setup: only.hasLean ? 'lean' : 'full' },
          );
      },
      () => {
        setPacksFailed(true);
      },
    );
    if (ref)
      staffApi.referralCheck(ref).then(
        (r) => {
          setReferred(r.valid);
        },
        () => undefined,
      );
    staffApi.leadsConfig().then(
      (c) => {
        setPhoneCapture(c.phoneCapture);
      },
      () => undefined,
    );
  }, [ref]);

  const unavailable = packsFailed || packs?.length === 0;
  // Ready once the industries are in: until then the form cannot be complete,
  // and "Create my site" waits rather than answering with an error.
  const loading = packs === null && !packsFailed;
  const onlyPack = packs?.length === 1 ? packs[0] : undefined;

  // Every change updates its own field on the latest form, never a copy taken
  // when the screen last drew: a copy from before the last keystroke, or from
  // before data that arrived late, would put back what was there then and
  // erase what the person had just typed.
  const set = (key: keyof typeof form) => (value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
  };
  const required = (v: string) => (showErrors && !v.trim() ? t('common.required') : undefined);
  // Names go into emails: never with a web address in them (the server says the same).
  const named = (v: string) =>
    required(v) ?? (showErrors && hasWebAddress(v) ? t('names.noLinks') : undefined);
  // Lean is offered only for an industry pack that defines its essentials.
  const offersLean = packs?.find((p) => p.id === form.packId)?.hasLean === true;
  const errors = {
    organizationName: named(form.organizationName),
    locationName: named(form.locationName),
    timezone:
      required(form.timezone) ?? (timezoneRefused ? t('signup.timezoneUnknown') : undefined),
    packId: required(form.packId),
    setup: required(form.setup),
    name: named(form.name),
    email: showErrors && !looksLikeEmail(form.email) ? t('details.emailInvalid') : undefined,
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    // Enter in a field submits too: not before the form is ready, nor twice.
    if (loading || busy) return;
    // What is in the typed fields is the answer, read from the form itself
    // (see TYPED): the state follows it for the error messages.
    const entered = formRef.current ? new FormData(formRef.current) : null;
    const sent = { ...form };
    for (const key of TYPED) {
      const value = entered?.get(key);
      if (typeof value === 'string') sent[key] = value;
    }
    setForm(sent);
    setShowErrors(true);
    const complete =
      sent.organizationName.trim() &&
      sent.locationName.trim() &&
      sent.timezone.trim() &&
      sent.packId &&
      (sent.setup || !offersLean) &&
      sent.name.trim();
    if (!complete || !looksLikeEmail(sent.email)) return;
    if ([sent.organizationName, sent.locationName, sent.name].some(hasWebAddress)) return;
    const texting = phoneCapture && smsConsent && phone.trim() !== '';
    if (texting && !textable) return;
    setBusy(true);
    setError(null);
    try {
      await staffApi.signUp({
        ...sent,
        setup: offersLean && sent.setup === 'lean' ? 'lean' : 'full',
        language,
        // The versions this page links to, accepted by submitting it (decision 0020).
        acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
        // The server looks the code up again and ignores one that is not a site’s.
        ...(ref ? { ref } : {}),
        // A number without the ticked box is not sent at all.
        ...(texting
          ? { phone, smsConsent: { granted: true as const, textVersion: SMS_CONSENT.version } }
          : {}),
      });
      setSentTo(sent.email.trim());
    } catch (err) {
      // A zone this server does not know is the field's problem, said on the field.
      if (err instanceof ApiError && err.status === 400 && /time zone/i.test(err.message)) {
        setTimezoneRefused(true);
      } else {
        fail(err);
      }
    } finally {
      setBusy(false);
    }
  };

  if (sentTo)
    return (
      <CheckEmail
        email={sentTo}
        after="signup"
        company={form.organizationName.trim()}
        onStartAgain={() => {
          // Starting again is a clean form, not the last one sent.
          setForm(blankForm());
          setPhone('');
          setSmsConsent(false);
          setShowErrors(false);
          setTimezoneRefused(false);
          setError(null);
          setSentTo(null);
          window.scrollTo(0, 0);
        }}
      />
    );
  return (
    <Screen
      eyebrow={COMPANY.product}
      eyebrowHref={COMPANY.website}
      title={t('signup.title')}
      footer={
        <>
          <Button type="submit" form="signup" disabled={busy || unavailable || loading}>
            {t('signup.submit')}
          </Button>
          {/* Under the button, so the form stays right above it on a wide screen. */}
          <p className="text-center text-sm text-ink-muted">
            {t('signup.charge', {
              days: TRIAL_DAYS,
              monthly: PRICES.monthly,
              yearly: PRICES.yearly,
            })}
          </p>
          {/* Next to the button, so starting is plainly agreeing; no extra click (decision 0012). */}
          <p className="text-center text-sm text-ink-muted">
            {t('signup.legal.before')}{' '}
            <a
              href="/terms"
              target="_blank"
              rel="noopener"
              className="font-medium text-accent underline"
            >
              {t('signup.legal.terms')}
            </a>{' '}
            {t('signup.legal.and')}{' '}
            <a
              href="/privacy"
              target="_blank"
              rel="noopener"
              className="font-medium text-accent underline"
            >
              {t('signup.legal.privacy')}
            </a>
            .
          </p>
          <Link
            href="/login"
            className="py-2 text-center font-medium text-accent underline underline-offset-4"
          >
            {t('signup.haveAccount')}
          </Link>
        </>
      }
    >
      <p className="font-medium">{t('signup.trial', { days: TRIAL_DAYS })}</p>
      <p className="text-ink-muted">{t('signup.intro')}</p>
      {referred && (
        <p className="text-sm text-ink-muted" data-testid="signup-referred">
          {t('signup.referred')}
        </p>
      )}
      {error && <Notice tone="warning">{t(error)}</Notice>}
      <form
        id="signup"
        ref={formRef}
        onSubmit={(e) => void submit(e)}
        noValidate
        className="flex flex-col gap-4"
      >
        <TextField
          label={t('signup.company')}
          value={form.organizationName}
          onChange={set('organizationName')}
          name="organizationName"
          uncontrolled
          autoComplete="organization"
          maxLength={200}
          error={errors.organizationName}
        />
        <TextField
          label={t('signup.location')}
          hint={t('signup.locationHint')}
          value={form.locationName}
          onChange={set('locationName')}
          name="locationName"
          uncontrolled
          maxLength={200}
          error={errors.locationName}
        />
        <TimeZoneField
          label={t('signup.timezone')}
          zones={zones.all}
          value={form.timezone}
          onChange={(timezone) => {
            setTimezoneRefused(false);
            setForm((f) => ({ ...f, timezone }));
          }}
          error={errors.timezone}
        />
        {(packs === null || unavailable) && (
          // Holds the industry question's place while it loads, so the form
          // does not grow under the person (or under a reload's scroll
          // position). When nothing is offered, the notice takes that same
          // place: one cell holds both, as tall as the taller, so nothing
          // moves and no gap is left.
          <div className="grid">
            <div
              aria-busy={unavailable ? undefined : true}
              aria-hidden={unavailable ? true : undefined}
              className={`flex flex-col gap-2 [grid-area:1/1] ${unavailable ? 'invisible' : ''}`}
            >
              <p className="pb-2 text-base font-medium">{t('signup.industry')}</p>
              <div className="flex flex-col gap-2" aria-hidden="true">
                {/* One row per industry offered today: food plant, warehouse, other site.
                    On a phone the two industry names wrap onto a second line (the
                    warehouse one in every font, the food plant one in wider fonts), so
                    their rows are as tall as a two-line option; the general one fits on
                    one line. */}
                <div className="min-h-[4.625rem] rounded-(--radius-control) border border-line" />
                <div className="min-h-[4.625rem] rounded-(--radius-control) border border-line" />
                <div className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line" />
              </div>
            </div>
            {unavailable && (
              // The notice fills the whole cell, so it reads as one block with no
              // empty band under it before the next field.
              <div className="[grid-area:1/1]">
                <Notice tone="warning" fill>
                  <p>
                    {t('signup.unavailable.before')}{' '}
                    <a href={`mailto:${COMPANY.email}`} className="font-medium underline">
                      {COMPANY.email}
                    </a>
                    .
                  </p>
                </Notice>
              </div>
            )}
          </div>
        )}
        {onlyPack && (
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t('signup.industry')}</p>
            <p>{localize(onlyPack.name, language)}</p>
          </div>
        )}
        {packs && packs.length > 1 && (
          <ChoiceGroup
            legend={t('signup.industry')}
            value={form.packId}
            onChange={(packId) => {
              // Lean is chosen for them where it exists: the fewest decisions to get going.
              const lean = packs.find((p) => p.id === packId)?.hasLean === true;
              setForm((f) => ({ ...f, packId, setup: lean ? 'lean' : 'full' }));
            }}
            error={errors.packId}
            options={packs.map((p) => ({ value: p.id, label: localize(p.name, language) }))}
          />
        )}
        {form.packId && (
          // Optional, beside the choice and not a step (decision 0012): a new
          // tab, so the form keeps what has been typed (decision 0078).
          <a
            href={`/packs/${encodeURIComponent(form.packId)}/preview?setup=${form.setup === 'lean' ? 'lean' : 'full'}`}
            target="_blank"
            rel="noopener"
            className="-mt-2 flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
          >
            {t('signup.packPreview')}
            <span className="sr-only"> {t('signup.packPreviewNewTab')}</span>
          </a>
        )}
        {offersLean && (
          <div className="flex flex-col gap-2">
            <ChoiceGroup
              legend={t('signup.setup')}
              value={form.setup}
              onChange={set('setup')}
              error={errors.setup}
              options={[
                { value: 'lean', label: t('signup.setup.lean') },
                { value: 'full', label: t('signup.setup.full') },
              ]}
            />
            <p className="text-sm text-ink-muted">{t('signup.setup.hint')}</p>
          </div>
        )}
        <TextField
          label={t('signup.name')}
          value={form.name}
          onChange={set('name')}
          name="name"
          uncontrolled
          autoComplete="name"
          maxLength={120}
          error={errors.name}
        />
        <TextField
          label={t('signup.email')}
          type="email"
          value={form.email}
          onChange={set('email')}
          name="email"
          uncontrolled
          autoComplete="email"
          maxLength={254}
          error={errors.email}
        />
        {phoneCapture && (
          <TextField
            label={t('signup.phone')}
            type="tel"
            value={phone}
            onChange={setPhone}
            autoComplete="tel"
            maxLength={32}
            optional
            hint={t('signup.phoneHint')}
            error={
              showErrors && smsConsent && phone.trim() && !textable
                ? t('signup.phoneInvalid')
                : undefined
            }
          />
        )}
        {phoneCapture && phone.trim() && (
          <label className="flex min-h-(--spacing-touch) items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={smsConsent}
              onChange={(e) => {
                setSmsConsent(e.target.checked);
              }}
              className="mt-0.5 size-5 shrink-0 accent-(--color-accent)"
            />
            {SMS_CONSENT.text[language]}
          </label>
        )}
      </form>
    </Screen>
  );
}

export function LoginPage() {
  const { t, language } = useStaffI18n();
  const [email, setEmail] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const { error, setError, fail } = useSubmitError();

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    if (!looksLikeEmail(email)) return;
    setBusy(true);
    setError(null);
    try {
      await staffApi.requestLogin({ email, language });
      setSentTo(email.trim());
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  if (sentTo)
    return (
      <CheckEmail
        email={sentTo}
        after="login"
        onStartAgain={() => {
          setSentTo(null);
        }}
      />
    );
  return (
    <Screen
      eyebrow={COMPANY.product}
      eyebrowHref={COMPANY.website}
      title={t('login.title')}
      footer={
        <>
          <Button type="submit" form="login" disabled={busy}>
            {t('login.submit')}
          </Button>
          <Link
            href="/signup"
            className="py-2 text-center font-medium text-accent underline underline-offset-4"
          >
            {t('login.noAccount')}
          </Link>
        </>
      }
    >
      <p className="text-ink-muted">{t('login.intro')}</p>
      {error && <Notice tone="warning">{t(error)}</Notice>}
      <form id="login" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('login.email')}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="email"
          maxLength={254}
          error={showErrors && !looksLikeEmail(email) ? t('details.emailInvalid') : undefined}
        />
      </form>
    </Screen>
  );
}

/**
 * The emailed link lands here. The page, not the link itself, uses the token
 * (a POST from this page's script), so mail scanners that open links to check
 * them cannot use it up before the person clicks.
 */
export function AuthPage({ token }: { token: string }) {
  const { t } = useStaffI18n();
  const [, navigate] = useLocation();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    staffApi.useLink(token).then(
      (session) => {
        // Taps this person made that the server does not have yet (a sign-in
        // that ended with no signal): straight to Roll call, which sends them.
        navigate(unsentRollCallFor(session.user.id) ? '/app/roll-call' : '/app', {
          replace: true,
        });
      },
      () => {
        setFailed(true);
      },
    );
  }, [token, navigate]);

  if (!failed) return <Screen title={t('auth.signingIn')} />;
  return (
    <Screen
      title={t('auth.invalid.title')}
      footer={
        <Link
          href="/login"
          className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) bg-accent px-5 font-semibold text-accent-ink"
        >
          {t('auth.requestNew')}
        </Link>
      }
    >
      <p className="text-lg text-ink-muted">{t('auth.invalid.body')}</p>
    </Screen>
  );
}
