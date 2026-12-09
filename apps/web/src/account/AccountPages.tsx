// Sign-up, sign-in and the emailed link. No passwords: an email link is the
// credential, so there is nothing to forget, reset or leak.
import { COMPANY, LEGAL_VERSIONS } from '@app/shared/legal';
import { SMS_CONSENT, toNanpE164 } from '@app/shared/leads';
import { TRIAL_DAYS } from '@app/shared/plans';
import type { PackChoice } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { api, ApiError } from '../api.ts';
import type { MessageKey } from '../i18n/en.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, ChoiceGroup, Notice, Screen, TextField } from '../ui/ui.tsx';

const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/**
 * After sign-up the account certainly exists, so say so. After a sign-in
 * request it stays vague on purpose: the screen must not reveal which emails
 * have accounts.
 */
function CheckEmail({
  email,
  after,
  onStartAgain,
}: {
  email: string;
  after: 'signup' | 'login';
  onStartAgain: () => void;
}) {
  const { t, language } = useStaffI18n();
  const [status, setStatus] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);

  // Sending again asks for a sign-in link to the same address: after sign-up
  // too, since re-sending the sign-up itself would create a second site.
  const resend = async () => {
    setWaiting(true);
    try {
      await api.requestLogin({ email, language });
      setStatus(t('checkEmail.sentAgain'));
    } catch {
      setStatus(t('checkEmail.resendFailed'));
    }
    setTimeout(() => {
      setWaiting(false);
    }, RESEND_WAIT_MS);
  };

  return (
    <Screen title={t('checkEmail.title')}>
      <p className="text-lg">
        {t(after === 'signup' ? 'checkEmail.confirm' : 'checkEmail.body', { email })}
      </p>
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

export function SignUpPage() {
  const { t, language } = useStaffI18n();
  const [packs, setPacks] = useState<PackChoice[] | null>(null);
  // Nothing to offer (none configured, or the list would not load): sign-up
  // says so plainly instead of asking a required question with no answers.
  const [packsFailed, setPacksFailed] = useState(false);
  const [form, setForm] = useState({
    organizationName: '',
    // Pre-filled: most sites have one location, and it can be renamed later.
    locationName: t('signup.defaultLocation'),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    packId: '',
    setup: '',
    name: '',
    email: '',
  });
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

  useEffect(() => {
    api.packs().then(
      (offered) => {
        setPacks(offered);
        // One industry offered: it is the answer, so it is chosen for them.
        const only = offered.length === 1 ? offered[0] : undefined;
        if (only)
          setForm((f) => ({ ...f, packId: only.id, setup: only.hasLean ? 'lean' : 'full' }));
      },
      () => {
        setPacksFailed(true);
      },
    );
    api.leadsConfig().then(
      (c) => {
        setPhoneCapture(c.phoneCapture);
      },
      () => undefined,
    );
  }, []);

  const unavailable = packsFailed || packs?.length === 0;
  const onlyPack = packs?.length === 1 ? packs[0] : undefined;

  const set = (key: keyof typeof form) => (value: string) => {
    setForm({ ...form, [key]: value });
  };
  const required = (v: string) => (showErrors && !v.trim() ? t('common.required') : undefined);
  // Lean is offered only for an industry pack that defines its essentials.
  const offersLean = packs?.find((p) => p.id === form.packId)?.hasLean === true;
  const errors = {
    organizationName: required(form.organizationName),
    locationName: required(form.locationName),
    timezone: required(form.timezone),
    packId: required(form.packId),
    setup: required(form.setup),
    name: required(form.name),
    email: showErrors && !looksLikeEmail(form.email) ? t('details.emailInvalid') : undefined,
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    const complete =
      form.organizationName.trim() &&
      form.locationName.trim() &&
      form.timezone.trim() &&
      form.packId &&
      (form.setup || !offersLean) &&
      form.name.trim();
    if (!complete || !looksLikeEmail(form.email)) return;
    const texting = phoneCapture && smsConsent && phone.trim() !== '';
    if (texting && !textable) return;
    setBusy(true);
    setError(null);
    try {
      await api.signUp({
        ...form,
        setup: offersLean && form.setup === 'lean' ? 'lean' : 'full',
        language,
        // The versions this page links to, accepted by submitting it (decision 0020).
        acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
        // A number without the ticked box is not sent at all.
        ...(texting
          ? { phone, smsConsent: { granted: true as const, textVersion: SMS_CONSENT.version } }
          : {}),
      });
      setSentTo(form.email.trim());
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
        after="signup"
        onStartAgain={() => {
          setSentTo(null);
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
          <Button type="submit" form="signup" disabled={busy || unavailable}>
            {t('signup.submit')}
          </Button>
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
          <Link href="/login" className="py-2 text-center font-medium text-accent">
            {t('signup.haveAccount')}
          </Link>
        </>
      }
    >
      <p className="font-medium">{t('signup.trial', { days: TRIAL_DAYS })}</p>
      <p className="text-ink-muted">{t('signup.intro')}</p>
      {unavailable && (
        <Notice tone="warning">
          {t('signup.unavailable.before')}{' '}
          <a href={`mailto:${COMPANY.email}`} className="font-medium underline">
            {COMPANY.email}
          </a>
          .
        </Notice>
      )}
      {error && <Notice tone="warning">{t(error)}</Notice>}
      <form id="signup" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('signup.company')}
          value={form.organizationName}
          onChange={set('organizationName')}
          autoComplete="organization"
          maxLength={200}
          error={errors.organizationName}
        />
        <TextField
          label={t('signup.location')}
          hint={t('signup.locationHint')}
          value={form.locationName}
          onChange={set('locationName')}
          maxLength={200}
          error={errors.locationName}
        />
        <TextField
          label={t('signup.timezone')}
          value={form.timezone}
          onChange={set('timezone')}
          maxLength={64}
          error={errors.timezone}
        />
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
              setForm({ ...form, packId, setup: lean ? 'lean' : 'full' });
            }}
            error={errors.packId}
            options={packs.map((p) => ({ value: p.id, label: localize(p.name, language) }))}
          />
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
          autoComplete="name"
          maxLength={120}
          error={errors.name}
        />
        <TextField
          label={t('signup.email')}
          type="email"
          value={form.email}
          onChange={set('email')}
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
      await api.requestLogin({ email, language });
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
          <Link href="/signup" className="py-2 text-center font-medium text-accent">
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
    api.useLink(token).then(
      () => {
        navigate('/app', { replace: true });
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
