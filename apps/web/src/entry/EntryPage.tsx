// What a visitor sees after scanning a site's QR code: choose who they are,
// give their details, answer the site's questions, read and sign each
// agreement, and get a pass. One step per screen, in their language.
import type {
  SignInRequest,
  DocumentKind,
  BookingPrefill,
  CoveredAgreement,
  EntryAgreement,
  EntryConfig,
  EntryVisitorType,
  Language,
  LocalizedText,
  PreviewSignInRequest,
  PreviewSignInResponse,
  ScreeningRequest,
  ScreeningResponse,
  VisitPass,
} from '@app/shared';
import { localize } from '@app/shared/locale';
import { looksLikeEmail, looksLikePhone, shownQuestions } from '@app/shared/rules';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { useLocation } from 'wouter';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import {
  Button,
  ChoiceGroup,
  Notice,
  EntrisaLinkProvider,
  Screen,
  SiteBrandProvider,
  siteBrandOf,
  TextField,
  useNewScreen,
} from '../ui/ui.tsx';
import { siteLabel } from './site-label.ts';
import type { GivenDocument } from './DocumentStep.tsx';
import { onDemand, whenIdle } from '../ui/on-demand.tsx';
import { retryableImport } from '../ui/retryable-import.ts';
import { CallButton, FallbackSentence, fallbackStore, useTooLong } from './fallback.tsx';
import { kioskKept } from './kiosk-keys.ts';
import type * as KioskModule from './KioskOffline.tsx';
import type { KeptRequest } from './KioskOffline.tsx';

const importDocumentStep = retryableImport(
  () => import('./DocumentStep.tsx'),
  '__chunk:DocumentStep__',
);
const importPassPage = retryableImport(() => import('./PassPage.tsx'), '__chunk:PassPage__');
const importWelcomeBack = retryableImport(
  () => import('./WelcomeBack.tsx'),
  '__chunk:WelcomeBack__',
);
// The site's safety video (decision 0089): only at a site that has one.
const importSafetyVideo = retryableImport(
  () => import('./SafetyVideo.tsx'),
  '__chunk:SafetyVideo__',
);
// A kiosk tablet's sign-in with no signal (decision 0090): only a kiosk fetches it.
type Kiosk = typeof KioskModule;
const importKiosk = retryableImport(() => import('./KioskOffline.tsx'), '__chunk:KioskOffline__');
let kioskLoading: Promise<Kiosk> | null = null;
// Once here it is kept: with no signal it could not be fetched again.
const loadKiosk = () =>
  (kioskLoading ??= importKiosk().catch((e: unknown) => {
    kioskLoading = null;
    throw e;
  }));
import {
  bookedNote,
  demoPass,
  coveredNotes,
  passStore,
  rememberedDocument,
  rememberedPerson,
  rememberedReturning,
  type CoveredNote,
} from './pass-store.ts';
import { SignaturePad } from './SignaturePad.tsx';
import { DemoBanner, useNoIndex } from './Demo.tsx';
import { uploadSlots, useUploadState, type DirectUpload } from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { entrySlot, uploadNotes } from './upload-notes.ts';

/** How long a site that needs the document first waits for its file to arrive (decision 0058). */
const BLOCK_WAIT_MS = 45_000;

interface Person {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  hostName: string;
  /** Chosen from the site's list; the host is emailed. */
  hostId: string;
}

export interface Signature {
  signedName: string;
  drawing: string;
  typedOnly: boolean;
}

// The document step and the pass are fetched when needed, not in the first
// download, and fetched early, as soon as a sign-in starts (below).
const documentStep = onDemand(() => importDocumentStep().then((m) => m.DocumentStep));
const DocumentStep = documentStep.Component;
export const passPage = onDemand(() => importPassPage().then((m) => m.PassPage));
// "Welcome back" (decision 0081): only a returning visitor on their own phone
// needs it, fetched as soon as the page sees one.
const welcomeBack = onDemand(() => importWelcomeBack().then((m) => m.WelcomeBack));
const WelcomeBack = welcomeBack.Component;
const VideoStep = onDemand(() => importSafetyVideo().then((m) => m.SafetyVideoStep)).Component;
const VideoFirst = onDemand(() => importSafetyVideo().then((m) => m.VideoFirst)).Component;

type Step =
  /** A returning visitor on their own phone: last time's details, one Sign in (decision 0081). */
  | { name: 'welcome' }
  | { name: 'type' }
  | { name: 'about' }
  | { name: 'document'; index: number }
  /** `saved`: reached by signing the one before it, just now (not by Back). */
  | { name: 'agreement'; index: number; saved?: true }
  /** The site's safety video (decision 0089); then what comes next. */
  | { name: 'video'; then: () => void }
  /** Not shown at the gate here: a code to watch it on their own phone; then what comes next. */
  | { name: 'videoFirst'; then: () => void }
  // Stopped by the site. `final`: at the questions (decision 0091), the sign-in
  // ends there; else at sign-in (a missing document), where Back stays.
  | { name: 'blocked'; message: LocalizedText; final?: true }
  /** The site said "too many requests" when asked what this phone already signed: waiting to ask again. */
  | { name: 'checking' }
  /** Still too many after waiting: the visitor asks again themselves, never re-signs instead. */
  | { name: 'checkFailed'; type: EntryVisitorType; given: Record<string, GivenDocument> }
  /** Kiosk only: the confirmation before the tablet resets for the next person. */
  | {
      name: 'done';
      firstName: string;
      hostName: string | null;
      /** Kept on the tablet with no signal, to be sent later (decision 0090). */
      kept?: boolean;
      /** Kept at a site whose safety video could not play here (decision 0090). */
      videoMissed?: boolean;
    }
  /** A staff preview's end: the pass the visitor would get (decision 0057). */
  | { name: 'previewPass'; pass: VisitPass };

/** Waits before asking again what this phone signed, after "too many requests". */
const RETURNING_BACKOFF_SECONDS = [1, 2, 4];
/** A longer Retry-After is cut to this: the visitor is looking at the screen. */
const RETURNING_WAIT_MAX_SECONDS = 8;

/**
 * A staff preview of this sign-in (decision 0057): the same screens, loaded and
 * submitted through the staff API instead of the QR link. Nothing is read from
 * or kept on this phone, and the site saves nothing. Its own words come from
 * the staff screens, which only owners and admins download.
 */
export interface EntryPreview {
  load: () => Promise<EntryConfig>;
  signIn: (request: PreviewSignInRequest) => Promise<PreviewSignInResponse>;
  /** The stop at the questions (decision 0091), checked and never recorded. */
  screening: (request: ScreeningRequest) => Promise<ScreeningResponse>;
  /** Above every screen. */
  banner: ReactNode;
  /** Said in place of each document upload: a preview takes no files. */
  documentNote: string;
  /** The last screen: the pass the visitor would get, marked a preview. */
  pass: (pass: VisitPass, again: () => void) => ReactNode;
}

const EMPTY_PERSON: Person = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  hostName: '',
  hostId: '',
};
const EMPTY_SIGNATURE: Signature = { signedName: '', drawing: '', typedOnly: false };

export function EntryPage({
  entryToken,
  preview,
}: {
  entryToken: string;
  preview?: EntryPreview | undefined;
}) {
  if (!preview) return <EntryScreens entryToken={entryToken} />;
  return (
    <>
      {preview.banner}
      <EntryScreens entryToken={entryToken} preview={preview} />
    </>
  );
}

function EntryScreens({ entryToken, preview }: { entryToken: string; preview?: EntryPreview }) {
  const { t } = useI18n();
  const load = preview?.load;
  const [config, setConfig] = useState<EntryConfig | null>(null);
  // The demo's pages are never indexed (decision 0049).
  useNoIndex(config?.site.demo === true);
  const [loadError, setLoadError] = useState<'not_found' | 'inactive' | 'failed' | null>(null);
  // A preview starts afresh: it never finds a pass of this phone's own.
  const [existingPass, setExistingPass] = useState(() =>
    preview ? null : passStore.get(entryToken),
  );
  // A pass kept on this phone may be closed by now (signed out by staff, or at
  // the end of the day): then it is forgotten, and the visitor signs in again
  // without first tapping past "You're signed in here" (decision 0081).
  const [passChecked, setPassChecked] = useState(false);
  useEffect(() => {
    if (!existingPass || passChecked) return;
    let current = true;
    // Only a returning phone holds a pass: the check is in its own file.
    importWelcomeBack()
      .then((m) => m.passClosed(entryToken, existingPass))
      .then(
        (closed) => {
          if (!current) return;
          if (closed) {
            passStore.clear(entryToken);
            setExistingPass(null);
          } else setPassChecked(true);
        },
        // No answer: as before, the pass is offered.
        () => {
          if (current) setPassChecked(true);
        },
      );
    return () => {
      current = false;
    };
  }, [entryToken, existingPass, passChecked]);
  // A visitor this phone remembers: "Welcome back" is fetched now, with the form.
  useEffect(() => {
    if (!preview && rememberedPerson.get()) welcomeBack.prefetch();
  }, [preview]);
  const [attempt, setAttempt] = useState(0);
  // A kiosk tablet's offline part (decision 0090), once fetched.
  const [kiosk, setKiosk] = useState<Kiosk | null>(null);
  // This tablet kept a kiosk form for the link: with no answer, it signs people in from that.
  const [kioskFallback] = useState(() => !load && kioskKept(entryToken));
  const [kioskFailed, setKioskFailed] = useState(false);
  // Each new visitor on a kiosk gets a fresh sign-in, with nothing of the last one.
  const [round, setRound] = useState(0);
  // A booking's check-in link (decision 0047): read once, then taken out of the address.
  const [bookingToken] = useState(() =>
    preview ? null : new URLSearchParams(window.location.search).get('booking'),
  );
  useEffect(() => {
    if (bookingToken)
      window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [bookingToken]);

  useEffect(() => {
    let current = true;
    (load ? load() : api.entryConfig(entryToken)).then(
      (c) => {
        // Kept for a later load that fails (decision 0072). Never from a staff preview.
        if (!load)
          fallbackStore.set(entryToken, {
            name: c.site.organizationName,
            sentence: c.site.fallback.sentence,
            phone: c.site.fallback.phone,
          });
        if (current) setConfig(c);
        // A kiosk keeps its form and fetches its offline part while it has signal.
        if (!load && c.site.kiosk)
          loadKiosk().then(
            (k) => {
              k.keepConfig(entryToken, c);
              k.markOnline();
              if (current) setKiosk(k);
            },
            () => undefined,
          );
      },
      (e: unknown) => {
        if (!current) return;
        // Only a real network failure is worth "Try again"; a site whose
        // subscription has not started will not change by retrying.
        setLoadError(
          e instanceof ApiError && e.code === 'not_found'
            ? 'not_found'
            : e instanceof ApiError && e.code === 'site_inactive'
              ? 'inactive'
              : 'failed',
        );
      },
    );
    return () => {
      current = false;
    };
  }, [entryToken, attempt, load]);

  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };
  // Eight seconds from opening the link without the form (decision 0072): the site's sentence and
  // number. The load goes on; if it arrives, the form replaces this screen.
  const slow = useTooLong(config === null && loadError === null, 'opened');
  // A pass check that takes as long, also counted from opening the link: the
  // pass is offered, as before.
  const passSlow = useTooLong(existingPass !== null && !passChecked, 'opened');
  // No form in 8 seconds, or none at all, on a tablet that kept one: it signs
  // people in from that, in place of the paper-sheet screen (decisions 0072, 0090).
  const useKept = kioskFallback && config === null && (loadError === 'failed' || slow);
  useEffect(() => {
    if (!useKept) return;
    let current = true;
    loadKiosk().then(
      (k) => {
        const kept = k.keptConfig(entryToken);
        if (!current) return;
        if (!kept) {
          setKioskFailed(true);
          return;
        }
        k.markOffline();
        setKiosk(k);
        setConfig(kept);
      },
      () => {
        if (current) setKioskFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [useKept, entryToken]);
  useEffect(() => {
    if (!kiosk) return;
    // A kiosk fetches every screen it may need with no signal while it has one.
    documentStep.prefetch();
    return kiosk.startKiosk(entryToken);
  }, [kiosk, entryToken]);

  if (loadError === 'not_found') {
    return (
      <Screen title={t('entry.notFound.title')}>
        <p className="text-lg text-ink-muted">{t('entry.notFound.body')}</p>
      </Screen>
    );
  }
  if (loadError === 'inactive') {
    return <Screen title={t('entry.inactive')} />;
  }
  if (useKept && !kioskFailed) return <Screen title={t('common.loading')} />;
  if ((loadError === 'failed' || slow) && !config) {
    // A staff preview reads nothing kept on this phone: the default sentence.
    const kept = preview ? null : fallbackStore.get(entryToken);
    return (
      <Screen
        eyebrow={kept?.name}
        title={t('entry.loadFailed')}
        footer={
          <>
            {kept?.phone && <CallButton phone={kept.phone} />}
            <Button variant={kept?.phone ? 'secondary' : 'primary'} onClick={retry}>
              {t('common.retry')}
            </Button>
          </>
        }
      >
        <FallbackSentence fallback={kept} />
      </Screen>
    );
  }
  if (!config) {
    return <Screen title={t('common.loading')} />;
  }
  // The site's own brand color, on its check-in screens only.
  const brand = siteBrandOf(config.site.brandColor);
  // "Visitor sign-in by Entrisa" under the screens (decision 0055). The API
  // already leaves it off for a kiosk; the check here keeps it off whatever.
  const linkPlace = config.site.entrisaLink && !config.site.kiosk ? 'check-in' : null;
  // A shared tablet never shows anyone's pass: the next person must not reach it.
  if (existingPass && !config.site.kiosk && !passChecked && !passSlow) {
    return <Screen title={t('common.loading')} />;
  }
  if (existingPass && !config.site.kiosk) {
    return (
      <SiteBrandProvider brand={brand}>
        <EntrisaLinkProvider place={linkPlace}>
          {config.site.demo && <DemoBanner />}
          <AlreadySignedIn
            config={config}
            entryToken={entryToken}
            passToken={existingPass}
            onSomeoneElse={() => {
              // Often the same person, back after leaving without signing out, so
              // the returning token stays: it covers nothing without their own
              // email, and "Not you?" on the details screen clears it (decision 0035).
              setExistingPass(null);
            }}
          />
        </EntrisaLinkProvider>
      </SiteBrandProvider>
    );
  }
  return (
    <SiteBrandProvider brand={brand}>
      <EntrisaLinkProvider place={linkPlace}>
        {config.site.demo && <DemoBanner />}
        {kiosk && config.site.kiosk && <kiosk.QueueStatus token={entryToken} />}
        <SignInFlow
          key={round}
          kiosk={config.site.kiosk ? kiosk : null}
          config={config}
          entryToken={entryToken}
          bookingToken={round === 0 ? bookingToken : null}
          preview={preview}
          onConfigChanged={setConfig}
          onReset={() => {
            setRound((n) => n + 1);
          }}
        />
      </EntrisaLinkProvider>
    </SiteBrandProvider>
  );
}

type SiteLogo = { src: string; alt: string } | undefined;

function siteLogo(config: EntryConfig): SiteLogo {
  return config.site.logoUrl
    ? { src: config.site.logoUrl, alt: config.site.organizationName }
    : undefined;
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
      eyebrow={siteLabel(config.site)}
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
  bookingToken,
  preview,
  kiosk,
  onConfigChanged,
  onReset,
}: {
  config: EntryConfig;
  /** A kiosk tablet's offline part (decision 0090): with it, a sign-in that cannot be sent is kept. */
  kiosk: Kiosk | null;
  entryToken: string;
  /** A booking's details token from its check-in link, to pre-fill from (decision 0047). */
  bookingToken: string | null;
  preview: EntryPreview | undefined;
  onConfigChanged: (config: EntryConfig) => void;
  /** Kiosk: back to the welcome step with everything cleared. */
  onReset: () => void;
}) {
  const { t, language } = useI18n();
  const [, navigate] = useLocation();
  // A sign-in has started: fetch the document step and the pass while the
  // visitor reads, so neither waits on the network when it is reached.
  useEffect(
    () =>
      whenIdle(() => {
        documentStep.prefetch();
        passPage.prefetch();
      }),
    [],
  );
  const onlyType = config.visitorTypes.length === 1 ? config.visitorTypes[0] : undefined;
  // A returning visitor on their own phone starts with their details filled in.
  // Never on a shared kiosk tablet.
  // The demo (decision 0049) never uses or keeps a real visitor's details: it
  // starts with made-up ones instead.
  // A preview (decision 0057) shows the empty form a new visitor sees.
  const [remembered, setRemembered] = useState(() =>
    config.site.kiosk || config.site.demo || preview ? null : rememberedPerson.get(),
  );
  // "Welcome back" (decision 0081) for a visitor this phone remembers; not
  // from a booking's link, which brings its own details. Whether it applies
  // here (details still complete, a type to offer) it works out itself, in its
  // own file: a first visit never downloads it.
  const returning = !!remembered && !bookingToken;
  const [typeId, setTypeId] = useState<string | undefined>(onlyType?.id);
  const [step, setStep] = useState<Step>(
    returning ? { name: 'welcome' } : onlyType ? { name: 'about' } : { name: 'type' },
  );
  /** Where Back from the documents and agreements leads: "Welcome back" or the details. */
  const [origin, setOrigin] = useState<'welcome' | 'about'>(returning ? 'welcome' : 'about');
  const back: Step = origin === 'welcome' ? { name: 'welcome' } : { name: 'about' };
  const [person, setPerson] = useState<Person>(() =>
    config.site.demo
      ? { ...EMPTY_PERSON, firstName: 'Sam', lastName: 'Rivera', phone: '(555) 010-0123' }
      : { ...EMPTY_PERSON, ...remembered },
  );
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [signatures, setSignatures] = useState<Record<string, Signature>>({});
  const [documents, setDocuments] = useState<Record<string, GivenDocument>>({});
  // From "Welcome back": only the documents to give again; null is all of them.
  const [docsToGive, setDocsToGive] = useState<DocumentKind[] | null>(null);
  // Kinds the site would not take today (its daily upload limit, decision 0048).
  const [capKinds, setCapKinds] = useState<DocumentKind[]>([]);
  // False where the site blocks missing documents: the visitor sees staff.
  const [capCanContinue, setCapCanContinue] = useState(true);
  // The limit was met when the file was chosen (direct uploads), not at sign-in:
  // going on without it continues the steps instead of signing in at once.
  const [capAtIssue, setCapAtIssue] = useState(false);
  // A site that needs the document first: its file, still on its way (decision 0058).
  const [waitingFor, setWaitingFor] = useState<
    { kind: DocumentKind; upload: DirectUpload }[] | null
  >(null);
  const waitAbort = useRef<AbortController | null>(null);
  const onCapReached = useCallback(
    (canContinue: boolean) => {
      const kind =
        step.name === 'document'
          ? typeId && config.visitorTypes.find((v) => v.id === typeId)?.documents[step.index]
          : undefined;
      if (!kind) return;
      setCapAtIssue(true);
      setCapKinds((current) => (current.includes(kind) ? current : [...current, kind]));
      setCapCanContinue(canContinue);
    },
    [step, typeId, config.visitorTypes],
  );
  const [submitting, setSubmitting] = useState(false);
  /** The site's video, played to the end on this screen just now (its id). */
  const watchedNow = useRef<string | null>(null);
  /** Or watched on their own phone from this screen's code: the ticket's token. */
  const videoTicket = useRef<string | null>(null);
  const [notice, setNoticeText] = useState<string | null>(null);
  // The sign-in itself on its way, and whether it failed for want of a
  // connection or a working server (decision 0072).
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const setNotice = (text: string | null) => {
    setNoticeText(text);
    setSendFailed(false);
  };
  // Eight seconds, or a failure: the site's sentence and number, above the
  // button that sends again. A sign-in still on its way is never sent twice:
  // its button stays "Signing in…" until it answers.
  // A kiosk with its offline part stops waiting instead, and keeps the
  // sign-in (decision 0090): the queue replaces the paper-sheet notice.
  const keeps = kiosk !== null && !preview;
  const sendSlow = useTooLong(sending && !keeps, 'now');
  const keepNow = useTooLong(sending && keeps, 'now');
  const stopWaiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (keepNow) stopWaiting.current?.();
  }, [keepNow]);
  const trouble =
    sendSlow || sendFailed ? (
      <Notice tone="warning">
        <span className="flex flex-col gap-3" data-testid="send-fallback">
          <span>{t(sendSlow ? 'fallback.slowSend' : 'signIn.failed')}</span>
          <FallbackSentence
            fallback={{ name: config.site.organizationName, ...config.site.fallback }}
          />
          {config.site.fallback.phone && (
            <CallButton phone={config.site.fallback.phone} variant="secondary" />
          )}
        </span>
      </Notice>
    ) : null;
  // Agreements this phone already signed and need not show again (decision
  // 0035), as the site answered. The site decides again at sign-in.
  const [covered, setCovered] = useState<CoveredAgreement[]>([]);
  const returningToken = config.site.kiosk || preview ? null : rememberedReturning.get(entryToken);
  // A booking (decision 0047): pre-filled from its link, or a code the visitor types.
  const [prefill, setPrefill] = useState<BookingPrefill | null>(null);
  const [bookingCode, setBookingCode] = useState('');
  useEffect(() => {
    if (!bookingToken || !config.site.bookings) return;
    api.bookingPrefill(entryToken, bookingToken).then(
      (p) => {
        setPrefill(p);
        // A delivery or pickup is a driver's, where the site has that type.
        const driver = config.visitorTypes.find((v) => v.key === 'driver');
        const chosen = p.kind !== 'visit' && driver ? driver : undefined;
        if (chosen) {
          setTypeId(chosen.id);
          setStep({ name: 'about' });
          // The booking already says delivery or pickup, and may have the trailer.
          const known: Record<string, string> = {};
          const kind = chosen.questions.find(
            (q) => q.type === 'choice' && q.options.some((o) => o.value === p.kind),
          );
          if (kind) known[kind.key] = p.kind;
          const trailer = chosen.questions.find((q) => q.key === 'trailer');
          if (trailer && p.trailer) known[trailer.key] = p.trailer;
          setAnswers(known);
        }
        const name = p.driverName?.trim() ?? '';
        const cut = name.lastIndexOf(' ');
        setPerson((current) => ({
          ...current,
          ...(name
            ? cut > 0
              ? { firstName: name.slice(0, cut), lastName: name.slice(cut + 1) }
              : { firstName: name }
            : {}),
          ...(p.driverPhone ? { phone: p.driverPhone } : {}),
          company: p.company,
        }));
      },
      () => {
        // A link that no longer works, or not for today: check in as usual.
      },
    );
  }, [bookingToken, config, entryToken]);

  // Every step starts at the top, its heading focused: a phone kept scrolled
  // down to the last screen's button would open the next one at its end. A
  // preview's banner makes each screen a little taller than the phone: it
  // starts at the top from the first step, so the banner and the site's name are in view.
  useNewScreen(step, !!preview);

  // The site removed its video meanwhile: nothing to watch, on to what comes next.
  const hasVideo = !!config.site.safetyVideo;
  useEffect(() => {
    if ((step.name === 'video' || step.name === 'videoFirst') && !hasVideo) step.then();
  }, [step, hasVideo]);

  const type = config.visitorTypes.find((v) => v.id === typeId);
  const coveredIds = new Set(covered.map((c) => c.revisionId));
  /** The agreements still to sign: covered ones are not steps at all. */
  const toSign = (vt: EntryVisitorType) =>
    vt.agreements.filter((a) => !coveredIds.has(a.revisionId));
  const eyebrow = siteLabel(config.site);
  const logo = siteLogo(config);
  // The site's own greeting, in the visitor's language; on the first screen only.
  const welcome = config.site.welcome ? localize(config.site.welcome, language) : undefined;
  const fullName = `${person.firstName.trim()} ${person.lastName.trim()}`.trim();
  // Steps: the type (when there is a choice), details, each document, each
  // agreement. Shown only when there is more than one.
  const typeSteps = onlyType ? 0 : 1;
  /** The documents to give, in order: from "Welcome back", only those not on file. */
  const docKinds = (vt: EntryVisitorType) => docsToGive ?? vt.documents;
  // Steps before the documents: the type and the details, or "Welcome back".
  const lead = origin === 'welcome' ? 1 : typeSteps + 1;
  const totalFor = (vt: EntryVisitorType) =>
    typeSteps + 1 + vt.documents.length + toSign(vt).length;
  const progress = (n: number) => {
    const total = type ? lead + docKinds(type).length + toSign(type).length : 0;
    return total > 1 ? t('step.of', { n, total }) : undefined;
  };

  /**
   * Asks the site which agreements this phone already signed, when it could
   * matter: the phone holds a token, an email is given, and some agreement
   * can be reused. Never on a kiosk. A failure covers nothing, except "too many
   * requests": that is no answer at all, so the phone waits as the site asks
   * (else 1, 2, then 4 s) and asks again, up to three more times. Still too
   * many: 'limited', and the visitor is asked to try again, never to re-sign.
   */
  async function lookUpCovered(vt: EntryVisitorType): Promise<CoveredAgreement[] | 'limited'> {
    const email = person.email.trim();
    if (!returningToken || !email || !vt.agreements.some((a) => a.reusable)) return [];
    for (let attempt = 0; ; attempt++) {
      try {
        const answer = await api.returning(entryToken, {
          token: returningToken,
          email,
          visitorTypeId: vt.id,
        });
        return answer.covered;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 429)) return [];
        const backoff = RETURNING_BACKOFF_SECONDS[attempt];
        if (backoff === undefined) return 'limited';
        setStep({ name: 'checking' });
        const seconds = Math.min(e.retryAfter ?? backoff, RETURNING_WAIT_MAX_SECONDS);
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      }
    }
  }

  /** After the details and any documents: the first agreement to sign, or straight to signing in. */
  const toAgreements = async (vt: EntryVisitorType, given: Record<string, GivenDocument>) => {
    // The site's safety video first, unless this phone watched this version
    // already (here before, or through its invite). The site checks again.
    const video = config.site.safetyVideo;
    if (
      video &&
      // A kiosk with no signal cannot play it or check a phone's ticket: the
      // kept sign-in records no video, and staff see it as not watched (decision 0090).
      !kiosk?.isOffline() &&
      !watchedNow.current &&
      !videoTicket.current &&
      !(await importSafetyVideo().then(
        (m) => !preview && m.watchedBefore(entryToken, video.id, returningToken),
        () => false,
      ))
    ) {
      setStep(
        video.atGate || preview
          ? { name: 'video', then: () => void toAgreements(vt, given) }
          : { name: 'videoFirst', then: () => void toAgreements(vt, given) },
      );
      return;
    }
    // What "Welcome back" was already told, once, for this type and email
    // (WelcomeBack.tsx); else the site is asked now.
    const reused = remembered
      ? await importWelcomeBack().then(
          (m) => m.takeCovered(entryToken, vt.id, person.email.trim()),
          () => null,
        )
      : null;
    const found = reused ?? (await lookUpCovered(vt));
    if (found === 'limited') {
      setStep({ name: 'checkFailed', type: vt, given });
      return;
    }
    setCovered(found);
    const ids = new Set(found.map((c) => c.revisionId));
    if (vt.agreements.some((a) => !ids.has(a.revisionId))) setStep({ name: 'agreement', index: 0 });
    else void submit(vt, {}, given);
  };

  /**
   * Keeps a sign-in on a kiosk tablet with no signal (decision 0090), and
   * shows how it ends: screening is decided on the tablet (KioskOffline.tsx).
   */
  async function keepOnTablet(vt: EntryVisitorType, kept: KeptRequest): Promise<void> {
    if (!kiosk) return;
    const stop = await kiosk.keepFrom(entryToken, vt, kept).catch(() => 'failed' as const);
    // The tablet could not keep it either: the paper sheet (decision 0072).
    if (stop === 'failed') setSendFailed(true);
    else if (stop) setStep({ name: 'blocked', message: stop });
    else
      setStep({
        name: 'done',
        firstName: person.firstName.trim(),
        hostName: null,
        kept: true,
        // The site's video could not play here: see the front desk (decision 0090).
        videoMissed: !!config.site.safetyVideo && !kept.videoWatched,
      });
  }

  /** Who is signing in and their answers: the part of a sign-in the screening check needs too. */
  const screeningRequest = (vt: EntryVisitorType): ScreeningRequest => ({
    visitorTypeId: vt.id,
    language,
    person: {
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone,
      company: person.company,
    },
    ...(person.hostId ? { hostId: person.hostId } : { hostName: person.hostName }),
    // Only questions actually asked: an earlier answer may have hidden one.
    answers: Object.fromEntries(
      shownQuestions(vt.questions, answers).map((q) => [q.key, answers[q.key] ?? '']),
    ),
  });

  /**
   * As the visitor continues from the questions, the site checks the answers
   * (decision 0091): one that stops entry ends the sign-in on the stop screen,
   * before any document, agreement, signature or upload. Asked only where a
   * question shown can stop entry; sign-in checks the answers again anyway.
   * True: go on. False: stopped, or no answer (they stay, and may try again).
   */
  async function screened(vt: EntryVisitorType): Promise<boolean> {
    const canStop = shownQuestions(vt.questions, answers).some(
      (q) => q.type === 'yes_no' && q.allowedAnswer !== undefined,
    );
    if (!canStop) return true;
    setSubmitting(true);
    setNotice(null);
    setSending(true);
    try {
      const request = screeningRequest(vt);
      const sent = preview ? preview.screening(request) : api.screening(entryToken, request);
      // A kiosk waits its 8 seconds, then decides on the tablet (decision 0090).
      const result = await (kiosk && !preview
        ? kiosk.answerOrKeep(entryToken, sent, crypto.randomUUID(), stopWaiting)
        : sent);
      kiosk?.markOnline();
      if (result.outcome === 'passed') return true;
      setStep({ name: 'blocked', message: result.message, final: true });
      return false;
    } catch (e) {
      if (
        kiosk &&
        !preview &&
        (e === kiosk.KEEP ||
          !(e instanceof ApiError) ||
          e.code === 'network' ||
          e.code === 'internal')
      ) {
        // No signal: the tablet decides from the questions it loaded. A stop is
        // kept as a refusal, with no answer (decision 0021); a pass goes on.
        if (e !== kiosk.KEEP) kiosk.markOffline();
        const stop = await kiosk
          .keepFrom(entryToken, vt, {
            clientId: crypto.randomUUID(),
            request: { ...screeningRequest(vt), signatures: [] },
            given: {},
            videoWatched: null,
            stopsOnly: true,
          })
          .catch(() => 'failed' as const);
        if (stop === null) return true;
        if (stop === 'failed') setSendFailed(true);
        else setStep({ name: 'blocked', message: stop, final: true });
        return false;
      }
      if (!(e instanceof ApiError) || e.code === 'network' || e.code === 'internal') {
        // No answer: the site's sentence and number, as for a sign-in (decision 0072).
        setNotice(null);
        setSendFailed(true);
      } else setNotice(t(e.code === 'rate_limited' ? 'signIn.rateLimited' : 'signIn.failed'));
      return false;
    } finally {
      setSending(false);
      setSubmitting(false);
    }
  }

  async function submit(
    vt: EntryVisitorType,
    signed: Record<string, Signature>,
    given: Record<string, GivenDocument> = documents,
    refused: DocumentKind[] = capAtIssue ? capKinds.filter((k) => !given[k]) : [],
  ) {
    setSubmitting(true);
    setNotice(null);
    // Where the site stops entry without a current document, its file must be
    // in the file store first: wait for it, at most 45 seconds, with progress
    // and a Cancel (decision 0058). Elsewhere sign-in never waits for it.
    if (config.site.expiredDocuments === 'block') {
      const sending = vt.documents.flatMap((kind) => {
        const d = given[kind];
        const upload =
          d && 'uploadId' in d ? uploadSlots.get(entrySlot(entryToken, kind)) : undefined;
        return upload && upload.state.phase !== 'saved' ? [{ kind, upload }] : [];
      });
      if (sending.length) {
        const abort = new AbortController();
        waitAbort.current = abort;
        setWaitingFor(sending);
        const all = await Promise.all(
          sending.map((s) => s.upload.saved(BLOCK_WAIT_MS, abort.signal)),
        );
        setWaitingFor(null);
        waitAbort.current = null;
        if (abort.signal.aborted || !all.every(Boolean)) {
          setSubmitting(false);
          setNotice(t(abort.signal.aborted ? 'upload.cancelled' : 'upload.storageUnavailable'));
          return;
        }
      }
    }
    setSending(true);
    let kept: KeptRequest | null = null;
    try {
      // An invite opened on this phone (decision 0088): with the covered answer it gave, once.
      const inviteToken = remembered && (await importWelcomeBack().then((m) => m.takeInvite()));
      const request: PreviewSignInRequest = {
        ...screeningRequest(vt),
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
      };
      if (preview) {
        // The site's checks, and nothing saved: no files, no phone to remember.
        const shown = await preview.signIn(request);
        if (shown.outcome === 'blocked') setStep({ name: 'blocked', message: shown.message });
        else if (config.site.kiosk)
          setStep({
            name: 'done',
            firstName: person.firstName.trim(),
            hostName: person.hostId ? shown.pass.hostName : null,
          });
        else setStep({ name: 'previewPass', pass: shown.pass });
        return;
      }
      // A kiosk's own id for this sign-in (decision 0090): sent now, and kept
      // with it if the answer does not come, so the two are one visit.
      const clientId = keeps ? crypto.randomUUID() : null;
      kept = clientId ? { clientId, request, given, videoWatched: watchedNow.current } : null;
      const sent = api.signIn(entryToken, {
        ...(clientId ? { clientId } : {}),
        ...request,
        documents: vt.documents.flatMap((kind): SignInRequest['documents'] & object => {
          const d = given[kind];
          if (!d) return [];
          // A file in the file store is named by its upload; its expiry went with it.
          return 'uploadId' in d ? [{ kind: d.kind, uploadId: d.uploadId }] : [d];
        }),
        // Ones the site would not store today, which the visitor went on without.
        ...(refused.length ? { uploadsRefused: refused } : {}),
        // Only the token: what it covers, the site works out itself.
        ...(returningToken ? { returningToken } : {}),
        ...(inviteToken && { inviteToken }),
        ...(watchedNow.current && { safetyVideoWatched: watchedNow.current }),
        ...(videoTicket.current && { safetyVideoTicket: videoTicket.current }),
        // The booking: the link's token, else a typed code; the site may also match the company.
        ...(prefill && bookingToken
          ? { booking: { token: bookingToken } }
          : bookingCode.trim()
            ? { booking: { code: bookingCode } }
            : {}),
      });
      const result =
        clientId && kiosk
          ? await kiosk.answerOrKeep(entryToken, sent, clientId, stopWaiting)
          : await sent;
      kiosk?.markOnline();
      if (result.outcome === 'blocked') {
        setStep({ name: 'blocked', message: result.message });
        return;
      }
      if (config.site.kiosk) {
        // A shared tablet keeps nothing: no pass, no details, no documents. The
        // visit is closed by staff from On site, or automatically.
        setStep({
          name: 'done',
          firstName: person.firstName.trim(),
          hostName: person.hostId ? result.pass.hostName : null,
        });
        return;
      }
      if (config.site.demo) demoPass.set(result.passToken);
      else {
        rememberedPerson.set(person);
        // The type and host, for "Welcome back" next time. Never the answers.
        const last = { visitorTypeId: vt.id, hostId: person.hostId, hostName: person.hostName };
        importWelcomeBack().then(
          (m) => {
            m.signedIn(entryToken, last);
          },
          () => undefined,
        );
        for (const d of result.documents) rememberedDocument.set(entryToken, d.kind, d.token);
        const video = config.site.safetyVideo;
        if (video && result.returningToken)
          importSafetyVideo().then(
            (m) => {
              m.rememberWatch(entryToken, video.id);
            },
            () => undefined,
          );
        if (result.returningToken) rememberedReturning.set(entryToken, result.returningToken);
      }
      // From here a retry for a file still waiting comes from this visit's
      // pass, and gets a new key each time (decision 0058).
      for (const u of result.uploads) {
        const passToken = result.passToken;
        uploadSlots
          .get(entrySlot(entryToken, u.kind))
          ?.useReissue((uploadId) => api.passUploadRetry(entryToken, passToken, uploadId));
      }
      // The pass shows where each file sent to the file store stands.
      uploadNotes.set(
        result.passToken,
        result.uploads.map((u) => ({ ...u, slot: entrySlot(entryToken, u.kind) })),
      );
      // The pass says what was already signed, as the site recorded it.
      coveredNotes.set(result.passToken, coveredNotesFor(vt, result.covered, language));
      bookedNote.set(result.passToken, result.booking);
      passStore.set(entryToken, result.passToken);
      navigate(`/e/${entryToken}/pass/${result.passToken}`);
    } catch (e) {
      if (
        kept &&
        (e === kiosk?.KEEP ||
          !(e instanceof ApiError) ||
          e.code === 'network' ||
          e.code === 'internal')
      ) {
        // No answer in 8 seconds, or none at all: kept on the tablet (decision 0090).
        if (e !== kiosk?.KEEP) kiosk?.markOffline();
        await keepOnTablet(vt, kept);
      } else if (kept && e instanceof ApiError && e.code === 'already_received') {
        setStep({ name: 'done', firstName: person.firstName.trim(), hostName: null });
        // An invite that ended meanwhile (decision 0088) is handled as changed wording: ask again.
      } else if (
        e instanceof ApiError &&
        (e.code === 'agreement_changed' || e.code === 'invite_ended')
      ) {
        // Show the current wording, ask again what is covered, and ask for
        // the signatures still needed.
        const fresh = await (preview ? preview.load() : api.entryConfig(entryToken));
        onConfigChanged(fresh);
        const freshType = fresh.visitorTypes.find((v) => v.id === vt.id) ?? vt;
        setSignatures({});
        setNotice(t('agreement.changed'));
        const found = await lookUpCovered(freshType);
        if (found === 'limited') setStep({ name: 'checkFailed', type: freshType, given });
        else {
          setCovered(found);
          setStep({ name: 'agreement', index: 0 });
        }
      } else if (
        e instanceof ApiError &&
        (e.code === 'video_needed' || e.code === 'video_before_arrival')
      ) {
        // The site's video was not covered after all, or was replaced (decision 0089).
        watchedNow.current = null;
        videoTicket.current = null;
        onConfigChanged(await api.entryConfig(entryToken));
        const then = () => void submit(vt, signed, given, refused);
        setStep(e.code === 'video_needed' ? { name: 'video', then } : { name: 'videoFirst', then });
      } else if (e instanceof ApiError && e.code === 'storage_unavailable') {
        // The file store did not confirm the document in time (decision 0058).
        setNotice(t('upload.storageUnavailable'));
      } else if (e instanceof ApiError && e.code === 'too_many_uploads') {
        // The site is at its daily limit: back to the first new file, to go on without it.
        const kinds = docKinds(vt).filter((k) => {
          const d = given[k];
          return d !== null && d !== undefined && 'data' in d;
        });
        const first = docKinds(vt).findIndex((k) => kinds.includes(k));
        if (first >= 0) {
          setCapKinds(kinds);
          setCapCanContinue(e.canContinue !== false);
          setStep({ name: 'document', index: first });
        } else setNotice(t('signIn.tooManyUploads'));
      } else if (!(e instanceof ApiError) || e.code === 'network' || e.code === 'internal') {
        // No answer, or a server error: the site's sentence and number (decision 0072).
        setNotice(null);
        setSendFailed(true);
      } else {
        setNotice(
          t(
            e instanceof ApiError && e.code === 'demo_busy'
              ? 'demo.busy'
              : e instanceof ApiError && e.code === 'rate_limited'
                ? 'signIn.rateLimited'
                : e instanceof ApiError && e.code === 'too_many_uploads'
                  ? 'signIn.tooManyUploads'
                  : 'signIn.failed',
          ),
        );
      }
    } finally {
      setSending(false);
      setSubmitting(false);
    }
  }

  if (waitingFor) {
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        title={t('upload.waitTitle')}
        footer={
          <Button
            variant="secondary"
            testId="upload-cancel"
            onClick={() => {
              waitAbort.current?.abort();
            }}
          >
            {t('upload.cancel')}
          </Button>
        }
      >
        <p>{t('upload.waitBody')}</p>
        {waitingFor.map((w) => (
          <WaitingUpload key={w.kind} upload={w.upload} />
        ))}
      </Screen>
    );
  }

  if (step.name === 'previewPass') return preview ? preview.pass(step.pass, onReset) : null;

  if (step.name === 'video') {
    const then = step.then;
    // Removed by the site meanwhile: the effect above goes on.
    if (!config.site.safetyVideo) return null;
    return (
      <VideoStep
        eyebrow={eyebrow}
        logo={logo}
        video={config.site.safetyVideo}
        source={preview ? { kind: 'staff' } : { kind: 'entry', token: entryToken }}
        busy={submitting}
        notice={notice}
        onBack={() => {
          setStep(back);
        }}
        onWatched={(id) => {
          watchedNow.current = id;
          then();
        }}
      />
    );
  }
  if (step.name === 'videoFirst') {
    const then = step.then;
    return (
      <VideoFirst
        eyebrow={eyebrow}
        logo={logo}
        entryToken={entryToken}
        kiosk={config.site.kiosk}
        busy={submitting}
        notice={notice}
        onBack={() => {
          setStep(back);
        }}
        onWatched={(ticket) => {
          videoTicket.current = ticket;
          then();
        }}
      />
    );
  }

  if (step.name === 'checking') {
    return (
      <Screen eyebrow={eyebrow} logo={logo} title={t('returning.checking')}>
        <p role="status" className="sr-only">
          {t('returning.checking')}
        </p>
      </Screen>
    );
  }

  if (step.name === 'checkFailed') {
    const { type: failedType, given } = step;
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        title={t('returning.failedTitle')}
        footer={
          <>
            <Button onClick={() => void toAgreements(failedType, given)}>
              {t('common.retry')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setStep(back);
              }}
            >
              {t('common.back')}
            </Button>
          </>
        }
      >
        <Notice tone="warning">{t('returning.failed')}</Notice>
      </Screen>
    );
  }

  if (step.name === 'done') {
    if (step.videoMissed && kiosk)
      return <kiosk.VideoMissed eyebrow={eyebrow} logo={logo} onDone={onReset} />;
    return (
      <KioskDone
        eyebrow={eyebrow}
        logo={logo}
        step={step}
        onDone={onReset}
        saved={step.kept && kiosk ? <kiosk.SavedNote /> : null}
      />
    );
  }

  if (step.name === 'blocked') {
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        title={t('blocked.title')}
        footer={
          <>
            {(config.site.demo || preview) && (
              // On the demo, or an owner's preview, both outcomes are to be seen: start again.
              <Button onClick={onReset}>{t('demo.tryAgain')}</Button>
            )}
            {step.final
              ? // A stop at the questions ends the sign-in (decision 0091): no way
                // back to change the answer. A kiosk starts afresh for the next person.
                config.site.kiosk &&
                !config.site.demo &&
                !preview && <Button onClick={onReset}>{t('kiosk.done.button')}</Button>
              : // Stopped at sign-in (a missing document): back to the details,
                // answers kept. The site's rules still apply when they continue.
                !config.site.kiosk && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setStep(back);
                    }}
                  >
                    {t('blocked.back')}
                  </Button>
                )}
          </>
        }
      >
        <Notice tone="warning">
          <p className="text-lg">{localize(step.message, language)}</p>
        </Notice>
        <p className="text-lg" data-testid="blocked-contact">
          {t('blocked.contact')}
        </p>
      </Screen>
    );
  }

  /** Everything this phone keeps about the visitor goes, and the form starts empty. */
  const forget = () => {
    rememberedPerson.clear();
    rememberedDocument.clearAll();
    rememberedReturning.clearAll();
    // Without the details above, what it keeps is never used again.
    importWelcomeBack().then(
      (m) => {
        m.lastVisit.clearAll();
      },
      () => undefined,
    );
    setRemembered(null);
    setPerson(EMPTY_PERSON);
  };
  /** From "Welcome back" to the full form: the type choice where there is one. */
  const leaveWelcome = () => {
    setOrigin('about');
    setDocsToGive(null);
    setStep(onlyType ? { name: 'about' } : { name: 'type' });
  };

  if (step.name === 'welcome') {
    return (
      <WelcomeBack
        eyebrow={eyebrow}
        logo={logo}
        welcome={welcome}
        config={config}
        entryToken={entryToken}
        person={person}
        returningToken={returningToken}
        answers={answers}
        onAnswersChange={setAnswers}
        onReady={(w) => {
          setTypeId(w.visitorTypeId);
          setPerson((p) => ({ ...p, hostId: w.hostId, hostName: w.hostName }));
        }}
        onSignIn={(vt, onFile) => {
          // A stop answer ends the sign-in here (decision 0091).
          void screened(vt).then((go) => {
            if (!go) return;
            // Documents still current are given as they are; the others are asked for.
            const given = { ...documents, ...onFile };
            const needed = vt.documents.filter((k) => !onFile[k]);
            setDocuments(given);
            setDocsToGive(needed);
            if (needed.length) setStep({ name: 'document', index: 0 });
            else void toAgreements(vt, given);
          });
        }}
        onChange={leaveWelcome}
        onForget={() => {
          forget();
          leaveWelcome();
        }}
        submitting={submitting}
        notice={notice}
        trouble={trouble}
      />
    );
  }

  if (step.name === 'type' || !type) {
    return (
      <TypeStep
        eyebrow={eyebrow}
        logo={logo}
        welcome={welcome}
        progress={(() => {
          // Before a type is chosen the total is known only if every type agrees.
          const totals = new Set(config.visitorTypes.map(totalFor));
          const [total = 1] = totals;
          return totals.size === 1 ? t('step.of', { n: 1, total }) : t('step.first');
        })()}
        config={config}
        selected={typeId}
        onChoose={(id) => {
          setTypeId(id);
          setAnswers({});
          setSignatures({});
          setDocuments({});
          setStep({ name: 'about' });
        }}
      />
    );
  }

  if (step.name === 'about') {
    return (
      <AboutStep
        eyebrow={eyebrow}
        logo={logo}
        // With one visitor type the flow starts here: this is the first screen.
        welcome={onlyType ? welcome : undefined}
        progress={progress(lead)}
        type={type}
        person={person}
        onPersonChange={setPerson}
        answers={answers}
        onAnswersChange={setAnswers}
        rememberedName={remembered ? `${remembered.firstName} ${remembered.lastName}` : null}
        hosts={config.site.hosts}
        fieldLabels={config.site.fieldLabels}
        booking={prefill}
        bookingCode={config.site.bookings && !prefill ? bookingCode : null}
        onBookingCode={setBookingCode}
        onForget={forget}
        onBack={
          onlyType
            ? undefined
            : () => {
                setStep({ name: 'type' });
              }
        }
        onNext={() => {
          // A stop answer ends the sign-in here (decision 0091).
          void screened(type).then((go) => {
            if (!go) return;
            if (docKinds(type).length) setStep({ name: 'document', index: 0 });
            else void toAgreements(type, documents);
          });
        }}
        submitting={submitting}
        notice={notice}
        trouble={trouble}
      />
    );
  }

  const kinds = docKinds(type);
  if (step.name === 'document') {
    const kind = kinds[step.index];
    if (!kind) return null;
    return (
      <DocumentStep
        key={kind}
        eyebrow={eyebrow}
        logo={logo}
        progress={progress(lead + 1 + step.index)}
        kind={kind}
        entryToken={entryToken}
        remember={!config.site.kiosk && !preview}
        policy={config.site.expiredDocuments}
        initial={documents[kind] ?? null}
        capReached={capKinds.includes(kind)}
        canContinue={capCanContinue}
        // With no signal a kiosk keeps the file itself, until it can send it (decision 0090).
        uploads={kiosk?.isOffline() ? 'inline' : config.site.uploads}
        notice={trouble ?? notice}
        onCapReached={onCapReached}
        onNoConnection={
          kiosk && !preview
            ? () => {
                kiosk.markOffline();
              }
            : undefined
        }
        noUpload={config.site.demo ? t('demo.documentStep') : preview?.documentNote}
        onBack={() => {
          setStep(step.index > 0 ? { name: 'document', index: step.index - 1 } : back);
        }}
        onNext={(given) => {
          const next = { ...documents, [kind]: given };
          setDocuments(next);
          if (capKinds.includes(kind) && !capAtIssue) {
            // Going on without a file the site would not take: the next such
            // file, else straight back to signing in, signatures kept.
            const after = kinds.findIndex((k, i) => i > step.index && capKinds.includes(k));
            if (after >= 0) setStep({ name: 'document', index: after });
            else void submit(type, signatures, next, capKinds);
            return;
          }
          if (step.index + 1 < kinds.length) setStep({ name: 'document', index: step.index + 1 });
          else void toAgreements(type, next);
        }}
      />
    );
  }

  const pending = toSign(type);
  const agreement = pending[step.index];
  if (!agreement) return null;
  const lastDocument = kinds.length - 1;
  const before = step.saved && pending[step.index - 1];
  return (
    <AgreementStep
      key={agreement.revisionId}
      eyebrow={eyebrow}
      logo={logo}
      progress={progress(lead + 1 + kinds.length + step.index)}
      agreement={agreement}
      // What this phone already signed, said once, above the first agreement left.
      alreadySigned={step.index === 0 ? coveredNotesFor(type, covered, language) : []}
      formOf={
        pending.length > 1
          ? t('agreement.formOf', { n: step.index + 1, total: pending.length })
          : undefined
      }
      saved={
        before
          ? t('agreement.previousSaved', {
              title: localize(before.title, shownLanguage(before, language)),
            })
          : undefined
      }
      // The name just given is the name to sign with; the visitor can change it.
      initial={signatures[agreement.revisionId] ?? { ...EMPTY_SIGNATURE, signedName: fullName }}
      submitting={submitting}
      notice={notice}
      trouble={trouble}
      onBack={() => {
        setNotice(null);
        setStep(
          step.index > 0
            ? { name: 'agreement', index: step.index - 1 }
            : lastDocument >= 0
              ? { name: 'document', index: lastDocument }
              : back,
        );
      }}
      onSign={(signature) => {
        const signed = { ...signatures, [agreement.revisionId]: signature };
        setSignatures(signed);
        setNotice(null);
        if (step.index + 1 < pending.length)
          setStep({ name: 'agreement', index: step.index + 1, saved: true });
        else void submit(type, signed);
      }}
    />
  );
}

/** How long the kiosk confirmation stays before the tablet resets on its own. */
const KIOSK_RESET_MS = 10_000;

function KioskDone({
  eyebrow,
  logo,
  step,
  onDone,
  saved,
}: {
  eyebrow: string;
  logo: SiteLogo;
  step: { firstName: string; hostName: string | null };
  onDone: () => void;
  /** Kept on the tablet with no signal (decision 0090): said in place of "host told". */
  saved: ReactNode;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const timer = setTimeout(onDone, KIOSK_RESET_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [onDone]);
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('kiosk.done.title', { name: step.firstName })}
      footer={<Button onClick={onDone}>{t('kiosk.done.button')}</Button>}
    >
      {saved ??
        (step.hostName && (
          <p className="text-lg">{t('kiosk.done.hostTold', { host: step.hostName })}</p>
        ))}
    </Screen>
  );
}

function TypeStep({
  eyebrow,
  logo,
  welcome,
  progress,
  config,
  selected,
  onChoose,
}: {
  eyebrow: string;
  logo: SiteLogo;
  welcome: string | undefined;
  progress: string;
  config: EntryConfig;
  selected: string | undefined;
  onChoose: (id: string) => void;
}) {
  const { t, language } = useI18n();
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      welcome={welcome}
      progress={progress}
      title={t('entry.chooseType')}
    >
      <div className="flex flex-col gap-3">
        {config.visitorTypes.map((vt) => (
          <button
            key={vt.id}
            type="button"
            aria-pressed={selected === vt.id}
            onClick={() => {
              onChoose(vt.id);
            }}
            className="min-h-16 rounded-(--radius-control) border border-field px-5 text-left text-lg font-semibold hover:border-accent hover:bg-accent/5"
          >
            {localize(vt.name, language)}
          </button>
        ))}
      </div>
    </Screen>
  );
}

/** Who the visitor is, and the site's questions, on one screen with one Continue. */
function AboutStep({
  eyebrow,
  logo,
  welcome,
  progress,
  type,
  person,
  onPersonChange,
  answers,
  onAnswersChange,
  rememberedName,
  onForget,
  onBack,
  onNext,
  submitting,
  notice,
  trouble,
  hosts,
  fieldLabels,
  booking,
  bookingCode,
  onBookingCode,
}: {
  /** The booking this check-in is for, from its link (decision 0047). */
  booking: BookingPrefill | null;
  /** The optional "Booking code" field's value; null when the site takes no bookings. */
  bookingCode: string | null;
  onBookingCode: (code: string) => void;
  eyebrow: string;
  logo: SiteLogo;
  welcome: string | undefined;
  progress: string | undefined;
  hosts: EntryConfig['site']['hosts'];
  /** The site's own words for these fields (decision 0078); a field left out keeps ours. */
  fieldLabels: EntryConfig['site']['fieldLabels'];
  type: EntryVisitorType;
  person: Person;
  onPersonChange: (p: Person) => void;
  answers: Record<string, string>;
  onAnswersChange: (a: Record<string, string>) => void;
  rememberedName: string | null;
  onForget: () => void;
  onBack: (() => void) | undefined;
  onNext: () => void;
  submitting: boolean;
  notice: string | null;
  /** The sign-in is slow or failed: the site's sentence and number (decision 0072). */
  trouble?: ReactNode;
}) {
  const { t, language } = useI18n();
  // A site's own name for a field, in the visitor's language; with no Spanish
  // name, a Spanish visitor sees ours in Spanish rather than the English one.
  const hostLabel = fieldLabels.host?.[language] ?? t('details.host');
  const companyLabel = fieldLabels.company?.[language] ?? t('details.company');
  const [showErrors, setShowErrors] = useState(false);
  // Each failed Continue moves focus to the first field to fix.
  const [attempts, setAttempts] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const contactErrorId = useId();
  useEffect(() => {
    if (attempts === 0) return;
    const first = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    // A question's group is marked as a whole: its first option takes focus.
    const target =
      first instanceof HTMLFieldSetElement ? first.querySelector<HTMLElement>('input') : first;
    target?.focus();
  }, [attempts]);
  const setPerson = (field: keyof Person) => (value: string) => {
    onPersonChange({ ...person, [field]: value });
  };
  const asked = shownQuestions(type.questions, answers);
  // At least one way to reach them, and each one typed must look right
  // (decision 0044): the same rules the API applies.
  const email = person.email.trim();
  const phone = person.phone.trim();
  const errors = {
    firstName: person.firstName.trim() ? undefined : t('common.required'),
    lastName: person.lastName.trim() ? undefined : t('common.required'),
    contact: email || phone ? undefined : t('details.contactRequired'),
    email: !email || looksLikeEmail(email) ? undefined : t('details.emailInvalid'),
    phone: !phone || looksLikePhone(phone) ? undefined : t('details.phoneInvalid'),
  };
  const shown = (e: string | undefined) => (showErrors ? e : undefined);

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (
      errors.firstName ||
      errors.lastName ||
      errors.contact ||
      errors.email ||
      errors.phone ||
      unanswered(asked, answers)
    ) {
      setShowErrors(true);
      setAttempts((n) => n + 1);
      return;
    }
    onNext();
  };

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      welcome={welcome}
      progress={progress}
      title={t('details.title')}
      footer={
        <>
          {trouble}
          <Button type="submit" form="about" disabled={submitting}>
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
      {booking && (
        <p className="self-start rounded-full border border-line bg-surface px-3 py-1 text-sm font-medium">
          {t('entry.booking', {
            code: booking.code,
            time: new Intl.DateTimeFormat(language, {
              timeStyle: 'short',
              timeZone: booking.timezone,
            }).format(new Date(booking.startsAt)),
            kind: t(`entry.bookingKind.${booking.kind}`),
          })}
        </p>
      )}
      {rememberedName && (
        // Plain to see on a shared phone: the next person starts over in one tap.
        <Button variant="secondary" onClick={onForget}>
          {t('details.notYou', { name: rememberedName })}
        </Button>
      )}
      <form id="about" ref={formRef} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('details.firstName')}
          value={person.firstName}
          onChange={setPerson('firstName')}
          autoComplete="given-name"
          maxLength={80}
          enterKeyHint="next"
          error={shown(errors.firstName)}
        />
        <TextField
          label={t('details.lastName')}
          value={person.lastName}
          onChange={setPerson('lastName')}
          autoComplete="family-name"
          maxLength={80}
          enterKeyHint="next"
          error={shown(errors.lastName)}
        />
        {/* One way to reach them is required, either one (decision 0044). */}
        <fieldset className="flex min-w-0 flex-col gap-4">
          <legend className="mb-1 text-base font-medium">{t('details.contactLegend')}</legend>
          <p className="text-sm text-ink-muted">{t('details.contactHint')}</p>
          {shown(errors.contact) && (
            <p id={contactErrorId} role="alert" className="text-sm font-medium text-danger">
              {errors.contact}
            </p>
          )}
          <TextField
            label={t('details.phone')}
            type="tel"
            value={person.phone}
            onChange={setPerson('phone')}
            autoComplete="tel"
            inputMode="tel"
            maxLength={40}
            enterKeyHint="next"
            error={shown(errors.phone)}
            invalid={!!shown(errors.contact)}
            describedBy={shown(errors.contact) ? contactErrorId : undefined}
          />
          <TextField
            label={t('details.email')}
            type="email"
            value={person.email}
            onChange={setPerson('email')}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
            enterKeyHint="next"
            hint={t('details.emailHint')}
            error={shown(errors.email)}
            invalid={!!shown(errors.contact)}
            describedBy={shown(errors.contact) ? contactErrorId : undefined}
          />
        </fieldset>
        <Questions
          type={type}
          answers={answers}
          onAnswersChange={onAnswersChange}
          showErrors={showErrors}
        />
        {/* Required first: name, a way to reach them, the site's questions. Optional last. */}
        {hosts.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="host" className="text-sm font-medium">
              {hostLabel}
              <span className="font-normal text-ink-muted"> ({t('common.optional')})</span>
            </label>
            <select
              id="host"
              value={person.hostId}
              onChange={(e) => {
                onPersonChange({ ...person, hostId: e.target.value, hostName: '' });
              }}
              className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            >
              <option value="">{t('details.hostNotListed')}</option>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <TextField
            label={hostLabel}
            value={person.hostName}
            onChange={setPerson('hostName')}
            maxLength={120}
            enterKeyHint="next"
            optional
          />
        )}
        <TextField
          label={companyLabel}
          value={person.company}
          onChange={setPerson('company')}
          autoComplete="organization"
          maxLength={160}
          optional
        />
        {bookingCode !== null && (
          <TextField
            label={t('entry.bookingCode')}
            optional
            value={bookingCode}
            onChange={onBookingCode}
            autoCapitalize="characters"
            inputMode="text"
            spellCheck={false}
            maxLength={20}
          />
        )}
      </form>
    </Screen>
  );
}

/** A question the visitor must still answer. */
export const unanswered = (asked: EntryVisitorType['questions'], answers: Record<string, string>) =>
  asked.some((q) => q.required && !answers[q.key]?.trim());

/**
 * The site's questions for a visitor type, asked fresh every visit: answers
 * are never kept on the phone (decision 0021).
 */
export function Questions({
  type,
  answers,
  onAnswersChange,
  showErrors,
}: {
  type: EntryVisitorType;
  answers: Record<string, string>;
  onAnswersChange: (a: Record<string, string>) => void;
  showErrors: boolean;
}) {
  const { t, language } = useI18n();
  const setAnswer = (key: string) => (value: string) => {
    onAnswersChange({ ...answers, [key]: value });
  };
  const asked = shownQuestions(type.questions, answers);
  return (
    <>
      {asked.length > 0 && <h2 className="pt-2 text-lg font-semibold">{t('questions.title')}</h2>}
      {asked.map((q) => {
        const label = localize(q.label, language);
        const error =
          showErrors && q.required && !answers[q.key]?.trim()
            ? t('questions.answerThis')
            : undefined;
        switch (q.type) {
          case 'text':
            return (
              <TextField
                key={q.key}
                label={label}
                value={answers[q.key] ?? ''}
                onChange={setAnswer(q.key)}
                maxLength={q.maxLength}
                optional={!q.required}
                enterKeyHint="next"
                error={error}
              />
            );
          case 'yes_no':
            return (
              <ChoiceGroup
                key={q.key}
                legend={label}
                layout="row"
                value={answers[q.key]}
                onChange={setAnswer(q.key)}
                error={error}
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
                onChange={setAnswer(q.key)}
                error={error}
                options={q.options.map((o) => ({
                  value: o.value,
                  label: localize(o.label, language),
                }))}
              />
            );
        }
      })}
    </>
  );
}

export function AgreementStep({
  eyebrow,
  logo,
  progress,
  agreement,
  alreadySigned,
  formOf,
  saved,
  initial,
  submitting,
  notice,
  trouble,
  onBack,
  onSign,
}: {
  eyebrow: string;
  logo: SiteLogo;
  progress: string | undefined;
  agreement: EntryAgreement;
  alreadySigned: CoveredNote[];
  /** "Form 2 of 3", while more than one agreement is left to sign. */
  formOf?: string | undefined;
  /** The agreement before this one was just signed: said so, by its title. */
  saved?: string | undefined;
  initial: Signature;
  submitting: boolean;
  notice: string | null;
  /** The sign-in is slow or failed: the site's sentence and number (decision 0072). */
  trouble?: ReactNode;
  onBack: () => void;
  onSign: (s: Signature) => void;
}) {
  const { t, language } = useI18n();
  const [signature, setSignature] = useState<Signature>(initial);
  const [showErrors, setShowErrors] = useState(false);
  const shownIn = shownLanguage(agreement, language);
  const hasStroke = /L/.test(signature.drawing);
  // Wording taller than its box says so, until the visitor reaches the end.
  // Signing never waits for scrolling.
  const box = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => {
      setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    };
    check();
    el.addEventListener('scroll', check, { passive: true });
    const resized = new ResizeObserver(check);
    resized.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      resized.disconnect();
    };
  }, []);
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
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={localize(agreement.title, shownIn)}
      footer={
        <>
          {trouble}
          <Button type="submit" form="agreement" disabled={submitting}>
            {t(submitting ? 'signIn.submitting' : 'agreement.sign')}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      {formOf && <p className="-mt-3 text-sm font-medium text-ink-muted">{formOf}</p>}
      {saved && <Notice>{saved}</Notice>}
      {notice && <Notice tone="warning">{notice}</Notice>}
      <AlreadySignedNotes notes={alreadySigned} />
      <div className="flex flex-col gap-1">
        <div className="relative">
          <div
            ref={box}
            lang={shownIn}
            className="max-h-[45dvh] overflow-y-auto rounded-(--radius-control) border border-line bg-surface p-4 text-base leading-relaxed whitespace-pre-line"
            tabIndex={0}
          >
            {localize(agreement.body, shownIn)}
          </div>
          {moreBelow && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-px bottom-px h-12 rounded-b-(--radius-control) bg-linear-to-t from-surface to-transparent"
            />
          )}
        </div>
        {moreBelow && (
          <p className="text-sm font-medium text-ink-muted">↓ {t('agreement.scrollHint')}</p>
        )}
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

/** An agreement with no Spanish wording is shown, and signed, in English. */
const shownLanguage = (agreement: EntryAgreement, language: Language): Language =>
  language === 'es' && agreement.body.es !== undefined ? 'es' : 'en';

/** The day an agreement was signed, as the visitor reads dates. */
function signedOnText(day: string, language: Language): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${day}T12:00:00Z`),
  );
}

/** The covered agreements of a type, in the visitor's language, for the notes. */
function coveredNotesFor(
  vt: EntryVisitorType,
  covered: CoveredAgreement[],
  language: Language,
): CoveredNote[] {
  return covered.flatMap((c) => {
    const a = vt.agreements.find((x) => x.revisionId === c.revisionId);
    if (!a) return [];
    const lang = language === 'es' && a.body.es !== undefined ? 'es' : 'en';
    return [
      {
        title: localize(a.title, lang),
        body: localize(a.body, lang),
        lang,
        signedOn: signedOnText(c.signedOn, language),
      },
    ];
  });
}

/**
 * "You've already signed the site rules (on Jan 5, 2026)", with the wording
 * one tap away. Nothing to do: the visitor continues as they were.
 */
export function AlreadySignedNotes({ notes }: { notes: CoveredNote[] }) {
  const { t } = useI18n();
  if (!notes.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {notes.map((n) => (
        <details
          key={n.title}
          className="rounded-(--radius-control) border border-line bg-surface p-3"
        >
          <summary className="cursor-pointer">
            {t('agreement.alreadySigned', { title: n.title, date: n.signedOn })}{' '}
            <span className="font-medium text-accent underline">{t('agreement.view')}</span>
          </summary>
          {/* Focusable, like the agreement's own wording: it can scroll. */}
          <div
            lang={n.lang}
            tabIndex={0}
            className="mt-2 max-h-[40dvh] overflow-y-auto whitespace-pre-line"
          >
            {n.body}
          </div>
        </details>
      ))}
    </div>
  );
}

/** One file a block site waits on, with its progress (decision 0058). */
function WaitingUpload({ upload }: { upload: DirectUpload }) {
  const { t } = useI18n();
  const state = useUploadState(upload);
  if (!state) return null;
  return (
    <UploadStatus
      state={state}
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
      }}
    />
  );
}
