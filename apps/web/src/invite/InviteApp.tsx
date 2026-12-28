// The visitor's invite page (decision 0088), opened from the emailed link
// before they arrive: their details, each document the site asks for, and each
// agreement, signed. Never the screening questions: those are asked at the
// gate, fresh, and never kept (decision 0021). At the end the phone keeps what
// "Welcome back" needs to recognise them at the poster (invite-store.ts).
//
// Its own download, like the booking pages: the visitor check-in's first
// download does not carry it.
import type { DocumentKind, InvitePage as InvitePageData, InviteSubmitRequest } from '@app/shared';
import { localize } from '@app/shared/locale';
import { looksLikePhone } from '@app/shared/rules';
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from 'react';
import { ApiError } from '../api.ts';
import { useInviteI18n } from '../i18n/invite.tsx';
import { inviteApi } from '../invite-api.ts';
import { AgreementStep } from '../entry/AgreementStep.tsx';
import type { Signature } from '../entry/EntryPage.tsx';
import { DocumentStep, type GivenDocument } from '../entry/DocumentStep.tsx';
import { heldInvite } from '../entry/invite-store.ts';
import { retryableImport } from '../ui/retryable-import.ts';
import { onDemand } from '../ui/on-demand.tsx';
import { rememberedPerson } from '../entry/pass-store.ts';
import { siteLabel } from '../entry/site-label.ts';
import { LinkScreen } from '../links/LinkScreen.tsx';
import { Button, Notice, Screen, SiteBrandProvider, siteBrandOf, TextField } from '../ui/ui.tsx';

type Open = Extract<InvitePageData, { state: 'open' }>;
type Step =
  | { name: 'details' }
  | { name: 'document'; index: number }
  | { name: 'agreement'; index: number }
  | { name: 'done' }
  /** The site's safety video (decision 0089), offered once everything is saved. */
  | { name: 'video' };

// The player is its own file, fetched only when the video step opens.
const VideoStep = onDemand(() =>
  retryableImport(() => import('../entry/SafetyVideo.tsx'), '__chunk:SafetyVideo__')().then(
    (m) => m.SafetyVideoStep,
  ),
).Component;

const TOKEN_KEY = 'invite-link';

/**
 * The link's token leaves the address bar once read. This tab keeps it, so a
 * reload (or a phone reloading the tab after the camera opened) still works.
 */
function useLinkToken(fromUrl: string | undefined): string | null {
  const [token] = useState(() => {
    try {
      if (fromUrl) sessionStorage.setItem(TOKEN_KEY, fromUrl);
      return fromUrl ?? sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return fromUrl ?? null;
    }
  });
  useEffect(() => {
    if (fromUrl) window.history.replaceState(null, '', '/i');
  }, [fromUrl]);
  return token;
}

/** Moves focus to each new screen's heading, so a screen reader hears it. */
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

const showDay = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

export function InvitePage({ token: fromUrl }: { token?: string | undefined }) {
  const { t } = useInviteI18n();
  const token = useLinkToken(fromUrl);
  const [page, setPage] = useState<InvitePageData | 'gone' | null>(null);
  useEffect(() => {
    if (!token) return;
    inviteApi.page(token).then(setPage, () => {
      setPage('gone');
    });
  }, [token]);
  // No site to show: Entrisa's own frame.
  if (!token || page === 'gone') return <LinkScreen title={t('invite.notFound')} />;
  if (!page) return <Screen title={t('common.loading')} />;
  if (page.state !== 'open') {
    const brand = siteBrandOf(page.site.brandColor);
    return (
      <SiteBrandProvider brand={brand}>
        <Screen eyebrow={siteLabel(page.site)} title={t(`invite.${page.state}.title`)}>
          <p className="text-lg">{t(`invite.${page.state}.body`)}</p>
        </Screen>
      </SiteBrandProvider>
    );
  }
  return <InviteFlow token={token} page={page} />;
}

function InviteFlow({ token, page }: { token: string; page: Open }) {
  const { t, language } = useInviteI18n();
  const type = page.visitorType;
  const signedBefore = useMemo(() => new Set(page.signed), [page.signed]);
  const toSign = type.agreements.filter((a) => !signedBefore.has(a.revisionId));
  const [step, setStep] = useState<Step>(page.ready ? { name: 'done' } : { name: 'details' });
  useFocusHeading(step);
  const [person, setPerson] = useState({
    firstName: page.person.firstName,
    lastName: page.person.lastName,
    phone: page.person.phone,
    company: page.person.company,
  });
  const [showErrors, setShowErrors] = useState(false);
  const [documents, setDocuments] = useState<Record<string, GivenDocument>>({});
  const [signatures, setSignatures] = useState<Record<string, Signature>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const video = page.safetyVideo;
  const [videoWatched, setVideoWatched] = useState(page.videoWatched);

  const eyebrow = siteLabel(page.site);
  const logo = page.site.logoUrl
    ? { src: page.site.logoUrl, alt: page.site.organizationName }
    : undefined;
  const total = 1 + type.documents.length + toSign.length;
  const progress = (n: number) => (total > 1 ? t('step.of', { n, total }) : undefined);
  const files = useMemo(
    () =>
      Object.fromEntries(
        type.documents.map((kind) => [
          kind,
          {
            slot: `invite:${token}:${kind}`,
            issue: (r: Parameters<typeof inviteApi.upload>[1]) => inviteApi.upload(token, r),
            reissue: (uploadId: string) => inviteApi.uploadRetry(token, uploadId),
          },
        ]),
      ),
    [token, type.documents],
  );

  const errors = {
    firstName: person.firstName.trim() ? undefined : t('common.required'),
    lastName: person.lastName.trim() ? undefined : t('common.required'),
    phone:
      !person.phone.trim() || looksLikePhone(person.phone.trim())
        ? undefined
        : t('details.phoneInvalid'),
  };

  const afterDocuments = (given: Record<string, GivenDocument>) => {
    if (toSign.length) setStep({ name: 'agreement', index: 0 });
    else void save({}, given);
  };

  async function save(signed: Record<string, Signature>, given = documents) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await inviteApi.submit(token, {
        language,
        person,
        signatures: toSign
          .filter((a) => signed[a.revisionId])
          .map((a) => {
            const s = signed[a.revisionId] as Signature;
            return {
              revisionId: a.revisionId,
              contentHash:
                (language === 'es' ? a.contentHash.es : undefined) ?? a.contentHash.en ?? '',
              signedName: s.signedName,
              ...(s.typedOnly ? {} : { drawing: s.drawing }),
            };
          }),
        documents: type.documents.flatMap(
          (kind: DocumentKind): InviteSubmitRequest['documents'] & object => {
            const d = given[kind];
            if (!d || 'token' in d) return [];
            return 'uploadId' in d ? [{ kind, uploadId: d.uploadId }] : [d];
          },
        ),
      });
      // What the gate needs to recognise this phone: the details, as after a
      // sign-in, and the invite. Never a screening answer: none was asked.
      rememberedPerson.set({
        firstName: person.firstName.trim(),
        lastName: person.lastName.trim(),
        email: result.email,
        phone: person.phone.trim(),
        company: person.company.trim(),
      });
      const kept = heldInvite.get();
      heldInvite.set({
        token,
        visitorTypeId: result.visitorTypeId,
        hostId: result.hostId ?? '',
        hostName: result.hostName ?? '',
        visitOn: page.visitOn,
        documents: {
          ...(kept?.token === token ? kept.documents : {}),
          ...Object.fromEntries(result.documents.map((d) => [d.kind, d.token])),
        },
        ...(kept?.token === token && kept.videoWatched ? { videoWatched: kept.videoWatched } : {}),
      });
      // Then the site's safety video, if it has one not yet watched here.
      setStep(video && !videoWatched ? { name: 'video' } : { name: 'done' });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'agreement_changed') {
        // Reload: the page shows the current wording to sign.
        window.location.reload();
        return;
      }
      setNotice(
        t(
          e instanceof ApiError && e.code === 'storage_unavailable'
            ? 'invite.storage'
            : 'invite.failed',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const brand = siteBrandOf(page.site.brandColor);
  let screen;
  if (step.name === 'video' && video) {
    const toDone = () => {
      setStep({ name: 'done' });
    };
    screen = (
      <VideoStep
        eyebrow={eyebrow}
        logo={logo}
        video={video}
        source={{ kind: 'invite', token }}
        onWatched={async (videoId) => {
          await inviteApi.videoWatched(token, videoId);
          const kept = heldInvite.get();
          if (kept?.token === token) heldInvite.set({ ...kept, videoWatched: videoId });
          setVideoWatched(true);
          toDone();
        }}
        onLater={video.atGate ? toDone : undefined}
        onBack={video.atGate ? undefined : toDone}
      />
    );
  } else if (step.name === 'done') {
    screen = (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        title={t('invite.done.title')}
        footer={
          <Button
            variant="secondary"
            onClick={() => {
              setStep({ name: 'details' });
            }}
          >
            {t('invite.done.change')}
          </Button>
        }
      >
        <p className="rounded-(--radius-control) border border-line bg-surface px-4 py-3 text-lg font-semibold break-words">
          {t('invite.intro.day', { day: showDay(language, page.visitOn) })}
        </p>
        <p className="text-lg">{t('invite.done.body')}</p>
        {video &&
          (videoWatched ? (
            <p>{t('invite.video.watched')}</p>
          ) : (
            <div className="flex flex-col gap-3 pt-1">
              <p>{t(video.atGate ? 'invite.video.atGate' : 'invite.video.required')}</p>
              <Button
                onClick={() => {
                  setStep({ name: 'video' });
                }}
              >
                {t('invite.video.watch')}
              </Button>
            </div>
          ))}
        <p className="text-ink-muted">{t('invite.done.otherPhone')}</p>
      </Screen>
    );
  } else if (step.name === 'document') {
    const kind = type.documents[step.index] as DocumentKind;
    screen = (
      <DocumentStep
        key={kind}
        eyebrow={eyebrow}
        logo={logo}
        progress={progress(2 + step.index)}
        kind={kind}
        entryToken=""
        remember={false}
        policy="warn"
        initial={documents[kind] ?? null}
        uploads={page.site.uploads}
        {...(files[kind] ? { files: files[kind] } : {})}
        notice={notice && <Notice tone="warning">{notice}</Notice>}
        onBack={() => {
          setStep(
            step.index === 0 ? { name: 'details' } : { name: 'document', index: step.index - 1 },
          );
        }}
        onNext={(given) => {
          const next = { ...documents, [kind]: given };
          setDocuments(next);
          if (step.index + 1 < type.documents.length)
            setStep({ name: 'document', index: step.index + 1 });
          else afterDocuments(next);
        }}
      />
    );
  } else if (step.name === 'agreement') {
    const agreement = toSign[step.index];
    if (!agreement) return null;
    const last = step.index + 1 === toSign.length;
    screen = (
      <AgreementStep
        key={agreement.revisionId}
        eyebrow={eyebrow}
        logo={logo}
        progress={progress(2 + type.documents.length + step.index)}
        agreement={agreement}
        alreadySigned={[]}
        initial={
          signatures[agreement.revisionId] ?? {
            signedName: `${person.firstName.trim()} ${person.lastName.trim()}`,
            drawing: '',
            typedOnly: false,
          }
        }
        submitting={busy}
        notice={notice}
        onBack={() => {
          setStep(
            step.index > 0
              ? { name: 'agreement', index: step.index - 1 }
              : type.documents.length
                ? { name: 'document', index: type.documents.length - 1 }
                : { name: 'details' },
          );
        }}
        onSign={(s) => {
          const next = { ...signatures, [agreement.revisionId]: s };
          setSignatures(next);
          if (last) void save(next);
          else setStep({ name: 'agreement', index: step.index + 1 });
        }}
      />
    );
  } else {
    const submit = (e: SyntheticEvent) => {
      e.preventDefault();
      if (errors.firstName || errors.lastName || errors.phone) {
        setShowErrors(true);
        return;
      }
      if (type.documents.length) setStep({ name: 'document', index: 0 });
      else afterDocuments(documents);
    };
    screen = (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        progress={progress(1)}
        title={t('invite.intro.title')}
        footer={
          <Button type="submit" form="invite-details" disabled={busy}>
            {t(busy ? 'invite.saving' : total > 1 ? 'common.continue' : 'invite.save')}
          </Button>
        }
      >
        {notice && <Notice tone="warning">{notice}</Notice>}
        <div className="flex min-w-0 flex-col gap-1 rounded-(--radius-control) border border-line bg-surface px-4 py-3 text-lg">
          <p className="font-semibold break-words">
            {t('invite.intro.day', { day: showDay(language, page.visitOn) })}
          </p>
          {page.hostName && (
            <p className="break-words">{t('invite.intro.host', { host: page.hostName })}</p>
          )}
          <p className="break-words">{localize(type.name, language)}</p>
        </div>
        <p>{t('invite.intro.body')}</p>
        <h2 className="pt-2 text-lg font-semibold">{t('invite.details.title')}</h2>
        <form id="invite-details" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <TextField
            label={t('details.firstName')}
            value={person.firstName}
            onChange={(firstName) => {
              setPerson({ ...person, firstName });
            }}
            autoComplete="given-name"
            maxLength={80}
            error={showErrors ? errors.firstName : undefined}
          />
          <TextField
            label={t('details.lastName')}
            value={person.lastName}
            onChange={(lastName) => {
              setPerson({ ...person, lastName });
            }}
            autoComplete="family-name"
            maxLength={80}
            error={showErrors ? errors.lastName : undefined}
          />
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-sm font-semibold">{t('invite.details.email')}</p>
            <p className="text-lg [overflow-wrap:anywhere]">{page.person.email}</p>
            <p className="text-sm text-ink-muted">{t('invite.details.emailNote')}</p>
          </div>
          <TextField
            label={t('details.company')}
            value={person.company}
            onChange={(company) => {
              setPerson({ ...person, company });
            }}
            autoComplete="organization"
            maxLength={160}
            optional
          />
          <TextField
            label={t('details.phone')}
            value={person.phone}
            onChange={(phone) => {
              setPerson({ ...person, phone });
            }}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={40}
            optional
            error={showErrors ? errors.phone : undefined}
          />
        </form>
      </Screen>
    );
  }
  return <SiteBrandProvider brand={brand}>{screen}</SiteBrandProvider>;
}
