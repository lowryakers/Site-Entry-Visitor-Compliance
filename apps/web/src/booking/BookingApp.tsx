// The booking pages (decision 0047): a site's public booking page, the
// booker's manage page and the carrier's details page. A separate download, so
// a visitor checking in at a QR code never fetches it.
import type {
  BookingKind,
  BookingPage as BookingPageData,
  BookResult,
  DetailsView,
  ErrorCode,
  LocalizedText,
  ManageView,
  SlotDays,
} from '@app/shared';
import { hasWebAddress, looksLikeEmail, looksLikePhone } from '@app/shared/rules';
import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { ApiError } from '../api.ts';
import { schedulingApi } from '../scheduling-api.ts';
import { useBookingI18n, type BookingTranslate } from '../i18n/booking.tsx';
import type { BookingMessageKey } from '../i18n/booking-en.ts';
import { prepareDocument } from '../ui/document-file.ts';
import {
  startUpload,
  useUploadState,
  type DirectUpload,
  type UploadSource,
} from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { QrCode } from '../ui/QrCode.tsx';
import { LinkScreen } from '../links/LinkScreen.tsx';
import {
  Button,
  FieldError,
  Notice,
  Screen,
  SiteBrandProvider,
  siteBrandOf,
  TextField,
} from '../ui/ui.tsx';

// ── Times, always in the site's zone ────────────────────────────────────────

const timeIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );
const whenIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, {
    timeZone: tz,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
const dateIn = (tz: string, at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(at);
const zoneName = (language: string, tz: string) =>
  new Intl.DateTimeFormat(language, { timeZone: tz, timeZoneName: 'longGeneric' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')?.value ?? tz;

function dayLabel(t: BookingTranslate, language: string, tz: string, date: string) {
  const today = dateIn(tz, new Date());
  const tomorrow = dateIn(tz, new Date(Date.now() + 86_400_000));
  if (date === today) return t('booking.time.today');
  if (date === tomorrow) return t('booking.time.tomorrow');
  return new Intl.DateTimeFormat(language, {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(new Date(`${date}T12:00:00Z`));
}

const local = (text: LocalizedText | null, language: string) =>
  text ? ((language === 'es' ? text.es : undefined) ?? text.en) : null;

/** Each new step's heading takes focus, so a screen reader hears where it is. */
function useFocusHeading(key: unknown) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const h = document.querySelector<HTMLElement>('main h1');
    if (!h) return;
    h.tabIndex = -1;
    h.focus();
  }, [key]);
}

/**
 * Tokens leave the address bar once read. The page keeps them in memory and in
 * this tab's sessionStorage, so a reload (or a phone reloading the tab after the
 * camera opened for a photo) still works; a 404 forgets them.
 */
type HeldKind = 'manage' | 'details';
const held: { manage?: string; details?: string } = {};
const heldKey = (kind: HeldKind) => `booking-token:${kind}`;
function stored(kind: HeldKind): string | undefined {
  try {
    return sessionStorage.getItem(heldKey(kind)) ?? undefined;
  } catch {
    return undefined;
  }
}
function forgetHeldToken(kind: HeldKind) {
  if (kind === 'manage') delete held.manage;
  else delete held.details;
  try {
    sessionStorage.removeItem(heldKey(kind));
  } catch {
    // Storage off: memory alone was holding it.
  }
}
/** A link that no longer works: forget it when the API says so (404), and show that. */
function linkGone(kind: HeldKind, err: unknown, show: () => void) {
  if (err instanceof ApiError && err.status === 404) forgetHeldToken(kind);
  show();
}
function useHeldToken(kind: HeldKind, fromUrl: string | undefined): string | undefined {
  const [token] = useState(() => {
    if (fromUrl) {
      held[kind] = fromUrl;
      try {
        sessionStorage.setItem(heldKey(kind), fromUrl);
      } catch {
        // Private mode with storage off: memory still holds it for this visit.
      }
    }
    return held[kind] ?? stored(kind);
  });
  useEffect(() => {
    if (fromUrl) window.history.replaceState(window.history.state, '', `/bookings/${kind}`);
  }, [fromUrl, kind]);
  return token;
}

// A link that looks like the shared Button (app.css, decision 0129).
const linkButton = (variant: 'primary' | 'secondary') =>
  `btn w-full text-base ${variant === 'primary' ? 'btn-primary' : 'btn-secondary'}`;

// The bordered choices (a kind, a time): the shared field edge, and chosen as
// ChoiceGroup marks it (ui.tsx): the accent edge, a tint, and a second line
// inside so the size never moves. The focus ring is the shared one.
const CHOICE =
  'rounded-(--radius-control) border border-field bg-paper text-base hover:bg-surface active:bg-line aria-pressed:border-accent aria-pressed:bg-accent/5 aria-pressed:shadow-[inset_0_0_0_1px_var(--color-accent)]';

// ── Pieces ──────────────────────────────────────────────────────────────────

function KindIcon({ kind }: { kind: BookingKind }) {
  const paths: Record<BookingKind, string> = {
    delivery:
      'M3 7h11v9H3zM14 10h4l3 3v3h-7zM6.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    pickup: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
    visit: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-7 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    >
      <path d={paths[kind]} />
    </svg>
  );
}

/** A big choice: a real button, pressed when chosen; the mark is not color alone. */
function ChoiceButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`flex min-h-14 min-w-(--spacing-touch) items-center gap-3 px-4 py-3 text-left font-medium aria-pressed:font-semibold ${CHOICE}`}
    >
      {children}
      {pressed && (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="ml-auto size-5 text-accent"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
        >
          <path d="M5 12l5 5L20 7" />
        </svg>
      )}
    </button>
  );
}

function TimePicker({
  slots,
  chosen,
  onPick,
}: {
  slots: SlotDays;
  chosen: string | undefined;
  onPick: (startsAt: string) => void;
}) {
  const { t, language } = useBookingI18n();
  const [shown, setShown] = useState(3);
  if (slots.days.length === 0) return <Notice>{t('booking.time.none')}</Notice>;
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-ink-muted">
        {t('booking.time.zone', { zone: zoneName(language, slots.timezone) })}
      </p>
      {slots.days.slice(0, shown).map((day) => (
        <section key={day.date} aria-labelledby={`day-${day.date}`} className="flex flex-col gap-2">
          <h2 id={`day-${day.date}`} className="text-lg font-semibold">
            {dayLabel(t, language, slots.timezone, day.date)}
          </h2>
          {/* As many columns as fit, each wide enough for "10:30 a. m." on one line: in
              em, so a column grows with the text (18px on a tablet or desktop, 200% text),
              and never wider than the screen. */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,6.5em),1fr))] gap-2">
            {day.slots.map((s) => (
              <button
                key={s.startsAt}
                type="button"
                aria-pressed={chosen === s.startsAt}
                onClick={() => {
                  onPick(s.startsAt);
                }}
                className={`min-h-(--spacing-touch) w-full px-2 py-2 font-medium whitespace-nowrap tabular-nums aria-pressed:font-bold aria-pressed:underline ${CHOICE}`}
              >
                {timeIn(language, slots.timezone, s.startsAt)}
              </button>
            ))}
          </div>
        </section>
      ))}
      {shown < slots.days.length && (
        <Button
          variant="secondary"
          onClick={() => {
            setShown(shown + 4);
          }}
        >
          {t('booking.time.more')}
        </Button>
      )}
    </div>
  );
}

/**
 * Who holds the booker's details and where Entrisa's policy is, under the
 * button that sends them. The site's name is text, never markup.
 */
function PrivacyNotice({ site }: { site: string }) {
  const { t } = useBookingI18n();
  return (
    <p className="text-sm text-ink-muted">
      {t('booking.notice', { site })}{' '}
      <a href="https://entrisa.com/privacy" className="link">
        {t('booking.noticeLink')}
      </a>
    </p>
  );
}

/** What a booking is, where and when: on every page after booking. */
function Summary({ view }: { view: ManageView | DetailsView | BookResult }) {
  const { t, language } = useBookingI18n();
  const rows: [string, string | null][] = [
    [t('booking.summary.when'), whenIn(language, view.timezone, view.startsAt)],
    [t('booking.summary.where'), `${view.organizationName}, ${view.locationName}`],
    [t('booking.summary.address'), view.address],
    [t('booking.summary.instructions'), local(view.instructions, language)],
    [t('booking.summary.company'), view.company],
    [t('booking.summary.reference'), view.reference],
    [t('booking.summary.code'), view.code],
  ];
  // Each row stacked, its label over its value: nothing squeezed on a phone.
  return (
    <dl className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line bg-surface">
      {rows
        .filter((r): r is [string, string] => r[1] !== null)
        .map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
            <dt className="text-sm text-ink-muted">{label}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** A link that no longer works: no site to show, so Entrisa's own frame. */
function Gone() {
  const { t } = useBookingI18n();
  return (
    <LinkScreen title={t('booking.manage.title')}>
      <Notice>{t('booking.gone')}</Notice>
    </LinkScreen>
  );
}

// ── The booking page ────────────────────────────────────────────────────────

type Step = 'kind' | 'time' | 'details' | 'done';

/**
 * A time the site would not book, and why, as the server decided it in the
 * site's time zone: begun, no longer within its rules, or taken by another
 * booking. Each says so; the times are then shown again.
 */
const REFUSED: Partial<Record<ErrorCode, BookingMessageKey>> = {
  slot_started: 'booking.time.started',
  slot_unavailable: 'booking.time.unavailable',
  slot_taken: 'booking.time.taken',
};
const refusedTime = (err: unknown): BookingMessageKey | undefined =>
  err instanceof ApiError && err.code !== 'network' ? REFUSED[err.code] : undefined;

export function BookPage({ pageToken }: { pageToken: string }) {
  const { t, language } = useBookingI18n();
  const [page, setPage] = useState<BookingPageData | 'gone' | null>(null);
  const [step, setStep] = useState<Step>('kind');
  const [kind, setKind] = useState<BookingKind | undefined>();
  const [slots, setSlots] = useState<SlotDays | null>(null);
  const [startsAt, setStartsAt] = useState<string | undefined>();
  const [form, setForm] = useState({ name: '', company: '', email: '', reference: '' });
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BookResult | null>(null);
  // This booking's resend key (decision 0126), with the details it was made
  // for: kept while they stay the same, until it is booked, so a send whose
  // answer was lost, sent again, gets the booking already made back instead of
  // making a second one. Other details are another booking, with a new key.
  const resend = useRef<{ key: string; details: string } | null>(null);
  useFocusHeading(step);

  useEffect(() => {
    schedulingApi.bookingPage(pageToken).then(
      (p) => {
        setPage(p);
        const [only] = p.kinds;
        if (p.kinds.length === 1 && only) {
          setKind(only);
          setStep('time');
        }
      },
      () => {
        setPage('gone');
      },
    );
  }, [pageToken]);

  // Times reload on entering the step, or choosing another kind.
  useEffect(() => {
    if (step !== 'time' || !kind) return;
    schedulingApi.bookingSlots(pageToken, kind).then(setSlots, () => {
      setNotice(t('booking.failed'));
    });
  }, [step, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (page === 'gone') return <Gone />;
  if (!page) return <Screen title={t('common.loading')} />;
  const brand = siteBrandOf(page.brandColor);
  const steps = page.kinds.length > 1 ? 3 : 2;
  const n = { kind: 1, time: steps - 1, details: steps, done: steps }[step];
  const progress = step === 'done' ? undefined : t('step.of', { n, total: steps });
  const eyebrow = `${page.organizationName} · ${page.locationName}`;
  const logo = page.logoUrl ? { src: page.logoUrl, alt: page.organizationName } : undefined;
  const chosen =
    kind && startsAt
      ? t('booking.chosen', {
          kind: t(`booking.kind.${kind}`),
          when: whenIn(language, page.timezone, startsAt),
        })
      : undefined;

  const set = (key: keyof typeof form) => (value: string) => {
    setForm({ ...form, [key]: value });
  };
  const named = (v: string) =>
    showErrors
      ? !v.trim()
        ? t('common.required')
        : hasWebAddress(v)
          ? t('names.noLinks')
          : undefined
      : undefined;
  const errors = {
    name: named(form.name),
    company: named(form.company),
    email: showErrors && !looksLikeEmail(form.email.trim()) ? t('details.emailInvalid') : undefined,
    reference:
      showErrors && form.reference.trim() && hasWebAddress(form.reference)
        ? t('names.noLinks')
        : undefined,
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    setNotice(null);
    const bad =
      !form.name.trim() ||
      !form.company.trim() ||
      hasWebAddress(form.name) ||
      hasWebAddress(form.company) ||
      hasWebAddress(form.reference) ||
      !looksLikeEmail(form.email.trim());
    if (bad || !kind || !startsAt) return;
    setBusy(true);
    const request = {
      kind,
      startsAt,
      name: form.name.trim(),
      company: form.company.trim(),
      email: form.email.trim(),
      ...(form.reference.trim() ? { reference: form.reference.trim() } : {}),
    };
    const details = JSON.stringify(request);
    if (resend.current?.details !== details) resend.current = { key: crypto.randomUUID(), details };
    try {
      const done = await schedulingApi.book(pageToken, {
        ...request,
        language,
        resendKey: resend.current.key,
      });
      resend.current = null;
      setResult(done);
      setStep('done');
    } catch (err) {
      const refused = refusedTime(err);
      if (refused) {
        setStartsAt(undefined);
        setSlots(null);
        setStep('time');
        setNotice(t(refused));
      } else if (err instanceof ApiError && err.code === 'rate_limited') {
        setNotice(t('booking.tooMany'));
      } else if (err instanceof ApiError && err.code === 'resend_conflict') {
        // The key is spent (more than 24 hours old): the next try is a new booking.
        resend.current = null;
        setNotice(t('booking.failed'));
      } else {
        setNotice(t('booking.failed'));
      }
    } finally {
      setBusy(false);
    }
  };

  const back = (to: Step) => (
    <Button
      variant="secondary"
      onClick={() => {
        setNotice(null);
        setStep(to);
      }}
    >
      {t('common.back')}
    </Button>
  );

  return (
    <SiteBrandProvider brand={brand}>
      {step === 'kind' && (
        <Screen eyebrow={eyebrow} logo={logo} progress={progress} title={t('booking.kind.title')}>
          <div className="flex flex-col gap-3">
            {page.kinds.map((k) => (
              <ChoiceButton
                key={k}
                pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  setStartsAt(undefined);
                  setSlots(null);
                  setStep('time');
                }}
              >
                <KindIcon kind={k} />
                {t(`booking.kind.${k}`)}
              </ChoiceButton>
            ))}
          </div>
          {local(page.instructions, language) && (
            <p className="text-ink-muted">{local(page.instructions, language)}</p>
          )}
        </Screen>
      )}
      {step === 'time' && (
        <Screen
          eyebrow={eyebrow}
          logo={logo}
          progress={progress}
          title={t('booking.time.title')}
          footer={page.kinds.length > 1 ? back('kind') : undefined}
        >
          {kind && <p className="font-medium">{t(`booking.kind.${kind}`)}</p>}
          {notice && <Notice tone="warning">{notice}</Notice>}
          {slots ? (
            <TimePicker
              slots={slots}
              chosen={startsAt}
              onPick={(s) => {
                setStartsAt(s);
                setNotice(null);
                setStep('details');
              }}
            />
          ) : (
            <p>{t('common.loading')}</p>
          )}
        </Screen>
      )}
      {step === 'details' && (
        <Screen
          eyebrow={eyebrow}
          logo={logo}
          progress={progress}
          title={t('booking.details.title')}
          footer={
            <>
              <Button type="submit" form="book" disabled={busy}>
                {page.requireApproval ? t('booking.request') : t('booking.book')}
              </Button>
              <PrivacyNotice site={page.organizationName} />
              {back('time')}
            </>
          }
        >
          {chosen && <p className="font-medium">{chosen}</p>}
          <form
            id="book"
            noValidate
            onSubmit={(e) => {
              void submit(e);
            }}
            className="flex flex-col gap-4"
          >
            <TextField
              label={t('booking.details.name')}
              value={form.name}
              onChange={set('name')}
              autoComplete="name"
              maxLength={120}
              error={errors.name}
            />
            <TextField
              label={t('booking.details.company')}
              value={form.company}
              onChange={set('company')}
              autoComplete="organization"
              maxLength={160}
              error={errors.company}
            />
            <TextField
              label={t('booking.details.email')}
              type="email"
              value={form.email}
              onChange={set('email')}
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              error={errors.email}
            />
            <TextField
              label={t('booking.details.reference')}
              optional
              value={form.reference}
              onChange={set('reference')}
              maxLength={80}
              error={errors.reference}
            />
          </form>
          <div aria-live="polite" className="empty:absolute">
            {notice && <Notice tone="warning">{notice}</Notice>}
          </div>
        </Screen>
      )}
      {step === 'done' && result && (
        <Screen
          eyebrow={eyebrow}
          logo={logo}
          title={
            result.status === 'requested' ? t('booking.done.requested') : t('booking.done.booked')
          }
        >
          <div className="flex items-start gap-3">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-8 shrink-0 text-accent"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M7 12.5l3.5 3.5L17 9" />
            </svg>
            <p className="min-w-0 pt-0.5 text-lg font-medium break-words">
              {t(`booking.kind.${result.kind}`)} ·{' '}
              {whenIn(language, result.timezone, result.startsAt)}
            </p>
          </div>
          {result.status === 'requested' && <p>{t('booking.done.requestedNote')}</p>}
          <div className="flex flex-col gap-1 rounded-(--radius-control) border border-line bg-surface px-4 py-3">
            <p className="text-sm text-ink-muted">{t('booking.done.code')}</p>
            <p className="font-mono text-4xl font-bold tracking-[0.3em] [overflow-wrap:anywhere]">
              {result.code}
            </p>
          </div>
          <p className="break-words">{t('booking.done.emailed', { email: result.email })}</p>
          <div className="flex flex-col gap-2">
            <a className={linkButton('primary')} href={`/bookings/details/${result.detailsToken}`}>
              {t('booking.done.addDetails')}
            </a>
            <p className="text-sm text-ink-muted">{t('booking.done.optional')}</p>
          </div>
          <a className={linkButton('secondary')} href={`/bookings/manage/${result.manageToken}`}>
            {t('booking.done.manage')}
          </a>
          {result.checkInUrl && (
            <figure className="flex flex-col items-center gap-2">
              <QrCode
                text={result.checkInUrl}
                label={t('booking.qr', { code: result.code })}
                className="w-full max-w-56"
              />
              <figcaption className="text-sm text-ink-muted">{t('booking.done.showQr')}</figcaption>
            </figure>
          )}
        </Screen>
      )}
    </SiteBrandProvider>
  );
}

// ── The booker's manage page ────────────────────────────────────────────────

export function ManagePage({ token: fromUrl }: { token?: string | undefined }) {
  const { t, language } = useBookingI18n();
  const token = useHeldToken('manage', fromUrl);
  const [view, setView] = useState<ManageView | 'gone' | null>(null);
  const [mode, setMode] = useState<'view' | 'change' | 'confirmCancel'>('view');
  const [slots, setSlots] = useState<SlotDays | null>(null);
  const [startsAt, setStartsAt] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useFocusHeading(mode);

  useEffect(() => {
    if (!token) return;
    schedulingApi.manageBooking(token).then(setView, (err: unknown) => {
      linkGone('manage', err, () => {
        setView('gone');
      });
    });
  }, [token]);

  if (view === 'gone' || !token) return <Gone />;
  if (!view) return <Screen title={t('common.loading')} />;

  const run = async (work: () => Promise<ManageView>, done: string) => {
    setBusy(true);
    setNotice(null);
    try {
      setView(await work());
      setMode('view');
      setStartsAt(undefined);
      setNotice(done);
    } catch (err) {
      const refused = refusedTime(err);
      if (refused) {
        setNotice(t(refused));
        setSlots(await schedulingApi.manageSlots(token));
      } else if (err instanceof ApiError && err.status === 404)
        linkGone('manage', err, () => {
          setView('gone');
        });
      else setNotice(t('booking.failed'));
    } finally {
      setBusy(false);
    }
  };
  const open = view.status === 'booked' || view.status === 'requested';

  return (
    <Screen
      eyebrow={`${view.organizationName} · ${view.locationName}`}
      title={mode === 'change' ? t('booking.manage.change') : t('booking.manage.title')}
    >
      <p className="font-medium">
        {t(`booking.kind.${view.kind}`)} ·{' '}
        {t(
          `booking.status.${view.status === 'requested' ? 'requested' : view.status === 'canceled' ? 'canceled' : 'booked'}`,
        )}
      </p>
      <div aria-live="polite" className="empty:absolute">
        {notice && <Notice>{notice}</Notice>}
      </div>
      <Summary view={view} />
      {open && mode === 'view' && (
        <div className="flex flex-col gap-3">
          <Button
            onClick={() => {
              setMode('change');
              setSlots(null);
              void schedulingApi.manageSlots(token).then(setSlots);
            }}
          >
            {t('booking.manage.change')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setMode('confirmCancel');
            }}
          >
            {t('booking.manage.cancel')}
          </Button>
        </div>
      )}
      {open && mode === 'change' && (
        <>
          {slots ? (
            <TimePicker slots={slots} chosen={startsAt} onPick={setStartsAt} />
          ) : (
            <p>{t('common.loading')}</p>
          )}
          {startsAt && (
            <Button
              disabled={busy}
              onClick={() => {
                void run(
                  () => schedulingApi.rescheduleBooking(token, startsAt),
                  t('booking.manage.changed'),
                );
              }}
            >
              {t('booking.manage.confirmChange', {
                when: whenIn(language, view.timezone, startsAt),
              })}
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => {
              setMode('view');
            }}
          >
            {t('common.back')}
          </Button>
        </>
      )}
      {open && mode === 'confirmCancel' && (
        <div
          role="alertdialog"
          aria-labelledby="cancel-q"
          className="flex flex-col gap-3 rounded-(--radius-control) border border-danger/40 bg-danger/5 p-4"
        >
          <p id="cancel-q" className="font-medium">
            {t('booking.manage.cancelConfirm')}
          </p>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              void run(() => schedulingApi.cancelBooking(token), t('booking.manage.canceled'));
            }}
          >
            {t('booking.manage.cancelYes')}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              setMode('view');
            }}
          >
            {t('booking.manage.keep')}
          </Button>
        </div>
      )}
    </Screen>
  );
}

// ── The carrier's details page ──────────────────────────────────────────────

export function DetailsPage({ token: fromUrl }: { token?: string | undefined }) {
  const { t, language } = useBookingI18n();
  const token = useHeldToken('details', fromUrl);
  const fileId = useId();
  const [view, setView] = useState<DetailsView | 'gone' | null>(null);
  const [form, setForm] = useState({ driverName: '', driverPhone: '', trailer: '' });
  const [showErrors, setShowErrors] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Direct (decision 0058): the bill of lading being sent to the file store.
  const [upload, setUpload] = useState<DirectUpload | null>(null);
  const uploadState = useUploadState(upload);

  useEffect(() => {
    if (!token) return;
    schedulingApi.bookingDetails(token).then(
      (v) => {
        setView(v);
        setForm({
          driverName: v.driverName ?? '',
          driverPhone: v.driverPhone ?? '',
          trailer: v.trailer ?? '',
        });
      },
      (err: unknown) => {
        linkGone('details', err, () => {
          setView('gone');
        });
      },
    );
  }, [token]);

  if (view === 'gone' || !token) return <Gone />;
  if (!view) return <Screen title={t('common.loading')} />;

  const set = (key: keyof typeof form) => (value: string) => {
    setForm({ ...form, [key]: value });
    setNotice(null);
  };
  const errors = {
    driverName: showErrors && hasWebAddress(form.driverName) ? t('names.noLinks') : undefined,
    driverPhone:
      showErrors && form.driverPhone.trim() && !looksLikePhone(form.driverPhone)
        ? t('details.phoneInvalid')
        : undefined,
    trailer: showErrors && hasWebAddress(form.trailer) ? t('names.noLinks') : undefined,
  };

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setShowErrors(true);
    if (errors.driverName || errors.trailer) return;
    if (hasWebAddress(form.driverName) || hasWebAddress(form.trailer)) return;
    if (form.driverPhone.trim() && !looksLikePhone(form.driverPhone)) return;
    setBusy(true);
    try {
      setView(
        await schedulingApi.saveBookingDetails(token, {
          driverName: form.driverName,
          driverPhone: form.driverPhone,
          trailer: form.trailer,
        }),
      );
      setNotice(t('booking.details.saved'));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404)
        linkGone('details', err, () => {
          setView('gone');
        });
      else setNotice(t('booking.failed'));
    } finally {
      setBusy(false);
    }
  };

  /** Waits for the file to reach the file store, then adds it to the booking. */
  const finish = async (sending: DirectUpload) => {
    const saved = await sending.saved(5 * 60_000);
    if (!saved || !sending.state.uploadId) {
      if (sending.state.error === 'cap') setFileError(t('signIn.tooManyUploads'));
      return;
    }
    try {
      setView(await schedulingApi.attachBillOfLading(token, sending.state.uploadId));
      setUpload(null);
      setNotice(t('booking.details.saved'));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404)
        linkGone('details', err, () => {
          setView('gone');
        });
      else setFileError(t('booking.failed'));
    }
  };

  const send = async (picked: File | undefined) => {
    setFileError(null);
    if (!picked) return;
    if (view.uploads === 'direct') {
      upload?.cancel();
      const sending = await startUpload(picked);
      const ready = await sending.ready();
      if (ready.error === 'tooLarge' || ready.error === 'unreadable') {
        setFileError(
          t(ready.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
        );
        return;
      }
      const source: UploadSource = {
        issue: (f) => schedulingApi.bolUpload(token, f),
        reissue: (uploadId) => schedulingApi.bolUploadRetry(token, uploadId),
      };
      setUpload(sending);
      sending.ensure('bill_of_lading', source);
      await finish(sending);
      return;
    }
    const prepared = await prepareDocument(picked);
    if ('error' in prepared) {
      setFileError(
        t(prepared.error === 'tooLarge' ? 'document.fileTooLarge' : 'document.fileUnreadable'),
      );
      return;
    }
    try {
      setView(await schedulingApi.uploadBillOfLading(token, prepared.blob));
      setNotice(t('booking.details.saved'));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404)
        linkGone('details', err, () => {
          setView('gone');
        });
      else setFileError(t('booking.failed'));
    }
  };
  const waitingFiles = view.pendingFiles.filter((f) => f.status === 'waiting');
  const full = view.files.length + waitingFiles.length >= 3;

  return (
    <Screen
      eyebrow={`${view.organizationName} · ${view.locationName}`}
      title={t('booking.details.pageTitle')}
      footer={
        <>
          <Button type="submit" form="details" disabled={busy}>
            {t('booking.details.save')}
          </Button>
          <PrivacyNotice site={view.organizationName} />
        </>
      }
    >
      <Summary view={view} />
      {view.checkInUrl && (
        <figure className="flex flex-col items-center gap-2">
          <QrCode
            text={view.checkInUrl}
            label={t('booking.qr', { code: view.code })}
            className="w-full max-w-56"
          />
          <figcaption className="text-sm text-ink-muted">{t('booking.done.showQr')}</figcaption>
        </figure>
      )}
      <p>{t('booking.details.reassure')}</p>
      <form
        id="details"
        noValidate
        onSubmit={(e) => {
          void save(e);
        }}
        className="flex flex-col gap-4"
      >
        <TextField
          label={t('booking.details.driverName')}
          value={form.driverName}
          onChange={set('driverName')}
          autoComplete="name"
          maxLength={120}
          error={errors.driverName}
        />
        <TextField
          label={t('booking.details.driverPhone')}
          type="tel"
          inputMode="tel"
          value={form.driverPhone}
          onChange={set('driverPhone')}
          autoComplete="tel"
          maxLength={40}
          error={errors.driverPhone}
        />
        <TextField
          label={t('booking.details.trailer')}
          value={form.trailer}
          onChange={set('trailer')}
          maxLength={40}
          error={errors.trailer}
        />
      </form>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fileId} className="text-sm font-semibold">
          {t('booking.details.bol')}
        </label>
        <input
          id={fileId}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          disabled={full}
          onChange={(e) => {
            void send(e.target.files?.[0]);
            e.target.value = '';
          }}
          aria-describedby={`${fileId}-error`}
          className="field w-full min-w-0 py-1.5 pl-1.5 file:mr-3 file:min-h-9 file:rounded-full file:border file:border-field file:bg-paper file:px-4 file:font-semibold file:text-ink disabled:cursor-not-allowed disabled:bg-surface"
        />
        {view.files.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm" aria-label={t('booking.details.bolAdded')}>
            {view.files.map((f) => {
              const at = timeIn(language, view.timezone, f.uploadedAt);
              return (
                <li key={f.id}>
                  {f.contentType === 'application/pdf'
                    ? t('booking.details.addedPdf', { time: at })
                    : t('booking.details.addedPhoto', { time: at })}
                </li>
              );
            })}
          </ul>
        )}
        {view.pendingFiles.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {view.pendingFiles.map((f, i) => (
              <li
                key={f.uploadId}
                data-testid="doc-upload-status"
                data-status={f.status}
                className={f.status === 'not_received' ? 'font-semibold text-danger' : undefined}
              >
                {t(
                  f.status === 'waiting'
                    ? 'booking.details.bolWaiting'
                    : 'booking.details.bolNotReceived',
                  { n: view.files.length + i + 1 },
                )}
              </li>
            ))}
          </ul>
        )}
        {upload && uploadState && (
          <UploadStatus
            state={uploadState}
            labels={{
              preparing: t('upload.preparing'),
              uploading: (percent) => t('upload.uploading', { percent }),
              saved: t('upload.saved'),
              failed: t('upload.failed'),
              retry: t('upload.retry'),
            }}
            failedMessage={t('upload.failedNetwork')}
            onRetry={() => {
              upload.retry();
              void finish(upload);
            }}
          />
        )}
        {full && <p className="text-sm text-ink-muted">{t('booking.details.bolFull')}</p>}
        <FieldError id={`${fileId}-error`} message={fileError ?? undefined} />
      </div>
      <div aria-live="polite" className="empty:absolute">
        {notice && <Notice>{notice}</Notice>}
      </div>
    </Screen>
  );
}
