// The visitor's pass, in place of a printed badge: who they are, who they are
// seeing, when they arrived, the color of the day, and a live clock so a
// screenshot cannot pass for it.
import { siteLabel } from './site-label.ts';
import type { VisitPass } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, EntrisaLinkProvider, Notice, Screen, useNewScreen } from '../ui/ui.tsx';
import { AlreadySignedNotes } from './EntryPage.tsx';
import { bookedNote, coveredNotes, demoPass, passStore } from './pass-store.ts';
import { DemoBanner, DemoPassEnd, useNoIndex } from './Demo.tsx';
import { uploadNotes, type UploadNote } from './upload-notes.ts';
import type * as KeptUi from './KeptFile.tsx';
import { useUploadSlot, useUploadState } from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { dayColor } from './day-badge.ts';
import { useLocation } from 'wouter';
import { usePhoneI18n } from '../i18n/phone.tsx';
import {
  askToKeep,
  dismissUnsent,
  dropPassCopyFor,
  keepPassCopy,
  keepSending,
  keepSignOut,
  keptPass,
  passCopy,
  passCopyEnded,
  unsent,
  videoMissed,
} from './phone-offline.ts';
import {
  NotSentNote,
  PhoneStatus,
  SignInAgain,
  UnsentList,
  useKeptOnPhone,
  VideoMissedNote,
} from './PhoneOffline.tsx';
import { bounded } from '../bounded.ts';

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

export function PassPage({ entryToken, passToken }: { entryToken: string; passToken: string }) {
  const { t, language } = useI18n();
  const [, navigate] = useLocation();
  const now = useNow();
  const [fromSite, setFromSite] = useState<VisitPass | null>(null);
  const tp = usePhoneI18n();
  // Agreements this visit was covered for, said here when nothing was left to sign.
  const [notes] = useState(() => coveredNotes.get(passToken));
  // The booking this visit came from, if any (decision 0047).
  const [booked] = useState(() => bookedNote.get(passToken));
  // A pass from the live demo (decision 0049).
  const [demo] = useState(() => demoPass.get(passToken));
  // Files sent to the file store with this sign-in (decision 0058), while this page is open.
  const [sent] = useState(() => uploadNotes.get(passToken));
  useNoIndex(demo);
  // A file this sign-in kept on the phone for another site (decision 0096),
  // said here with "Forget my files". Its code is fetched only here.
  const [kept, setKept] = useState<typeof KeptUi | null>(null);
  useEffect(() => {
    if (demo) return;
    let current = true;
    import('./KeptFile.tsx').then(
      (m) => {
        if (current) setKept(m);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [demo]);
  const [invalid, setInvalid] = useState(false);
  // Past 24 hours after sign-out, or never a pass here: the site gives one
  // answer for both (decision 0130), and the page shows nothing of the visit.
  const [ended, setEnded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);
  // What this phone kept with no signal (decision 0094), re-read when it changes.
  // Read when it changes, never on the clock's every second (decision 0094).
  const keptState = useKeptOnPhone(entryToken);
  const queued = keptState.signIns.find((k) => k.request.passToken === passToken);
  const keptOut = keptState.signOuts.find((o) => o.passToken === passToken);
  const [fromSiteSeen, setFromSiteSeen] = useState(0);
  // The pass as the phone kept it, read again only when what is kept changes.
  const local = useMemo(
    () => ({
      pass: keptPass(entryToken, passToken),
      copy: passCopy(entryToken, passToken),
      video: videoMissed(entryToken, passToken),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keptState and fromSiteSeen mark a change in what is kept
    [entryToken, passToken, keptState, fromSiteSeen],
  );
  // The address says something was kept here: if the phone no longer has it,
  // that is said, never passed over (Safari may clear a site's data).
  const [marker, setMarker] = useState(() =>
    new URLSearchParams(window.location.search).get('kept'),
  );
  // 'given': the phone gave it up unsent (7 days, or refused), said by the status line.
  const [notSent, setNotSent] = useState<
    'signIn.cleared' | 'signOut.cleared' | 'unknown' | 'given' | null
  >(null);
  const [offline, setOffline] = useState(false);
  useEffect(() => keepSending(entryToken), [entryToken]);
  const forgetMarker = () => {
    setMarker(null);
    window.history.replaceState(window.history.state, '', window.location.pathname);
  };

  // The site's own pass, once it can have it: not while the sign-in waits on
  // this phone, and again once a kept sign-out has been sent. No answer in 8
  // seconds is no connection (decision 0124): the pass this phone kept, if any.
  const waitingIn = queued !== undefined && !queued.refused;
  const waitingOut = keptOut !== undefined;
  useEffect(() => {
    if (waitingIn) return;
    let current = true;
    bounded(() => api.pass(entryToken, passToken), { visitor: true }).then(
      (p) => {
        if (!current) return;
        setFromSite(p);
        setOffline(false);
        keepPassCopy(entryToken, passToken, p);
        setFromSiteSeen((n) => n + 1);
        if (marker === 'out' && p.signedOutAt === null && !waitingOut)
          setNotSent('signOut.cleared');
        else if (marker && !waitingOut) forgetMarker();
      },
      (e: unknown) => {
        if (!current) return;
        if (e instanceof ApiError && (e.code === 'not_found' || e.code === 'pass_ended')) {
          // The copy kept for no signal goes too: it never shows against this answer.
          dropPassCopyFor(entryToken, passToken);
          // A sign-in the site would not take is said by the status line above.
          if (queued) return;
          // Given up at 7 days, or refused: the line above says what and when.
          if (marker && unsent(entryToken).length) setNotSent('given');
          else if (marker) setNotSent('signIn.cleared');
          else {
            passStore.clear(entryToken);
            if (e.code === 'pass_ended') setEnded(true);
            else setInvalid(true);
          }
        }
        // No signal, and the phone knows this pass's link has ended (decision 0130).
        else if (passCopyEnded(entryToken, passToken)) setEnded(true);
        else if (passCopy(entryToken, passToken)) setOffline(true);
        // Given up at 7 days, or refused: the phone knows that much with no signal.
        else if (marker && unsent(entryToken).length) setNotSent('given');
        else if (marker) setNotSent('unknown');
        else setFailed(true);
      },
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetched when what waits changes
  }, [entryToken, passToken, waitingIn, waitingOut, queued !== undefined]);

  // The booking's time as the site keeps it, whatever zone the phone is in.
  const siteTime = (b: { startsAt: string; timezone: string }) =>
    new Intl.DateTimeFormat(language, { timeStyle: 'short', timeZone: b.timezone }).format(
      new Date(b.startsAt),
    );

  // The pass as this phone has it, with no signal: kept with the sign-in, or as the site last showed it.
  const shown =
    (waitingIn ? local.pass : null) ??
    fromSite ??
    (offline || queued ? local.copy : null) ??
    (queued ? local.pass : null);
  // Signed out from this page (or kept here to send, with no signal): the
  // "Signed out" screen starts at the top, its heading focused, never under
  // the demo's banner. A pass already signed out when the page opens is left as it opens.
  const outNow = shown !== null && (shown.signedOutAt !== null || keptOut !== undefined);
  const [wasLive, setWasLive] = useState(false);
  if (!wasLive && shown !== null && !outNow) setWasLive(true);
  useNewScreen(wasLive && outNow);

  if (invalid) return <Screen title={t('pass.invalid')} />;
  if (ended)
    return (
      <Screen title={t('pass.ended')}>
        <p className="text-lg">{t('pass.endedBody')}</p>
      </Screen>
    );
  // One heading ("Not sent"), the message itself on the page, and Sign in again.
  if (notSent === 'signIn.cleared' || notSent === 'unknown' || notSent === 'given')
    return (
      <>
        <PhoneStatus token={entryToken} hideUnsent />
        <Screen
          title={tp('phone.notSent.title')}
          footer={
            // With no signal the phone cannot tell whether it was sent: a new
            // sign-in now could be a second one, so none is offered.
            notSent !== 'unknown' ? (
              <SignInAgain
                onClick={() => {
                  dismissUnsent(entryToken);
                  passStore.clear(entryToken);
                  navigate(`/e/${entryToken}`);
                }}
              />
            ) : undefined
          }
        >
          {notSent === 'given' ? <UnsentList token={entryToken} /> : <NotSentNote what={notSent} />}
        </Screen>
      </>
    );
  if (!shown) return <Screen title={failed ? t('entry.loadFailed') : t('common.loading')} />;
  // A sign-out kept here shows as signed out, at the phone's time, until the site has it.
  const pass =
    keptOut && shown.signedOutAt === null ? { ...shown, signedOutAt: keptOut.recordedAt } : shown;

  const keepOut = () => {
    try {
      keepSignOut(entryToken, passToken);
      passStore.clear(entryToken);
      window.history.replaceState(window.history.state, '', `${window.location.pathname}?kept=out`);
      setMarker('out');
      setNotSent(null);
      askToKeep();
    } catch {
      setFailed(true);
    }
  };
  const signOut = async () => {
    setSigningOut(true);
    try {
      // Not at the site yet: the sign-out waits with it, in order.
      if (queued) keepOut();
      else {
        const answer = await Promise.race([
          api.signOut(entryToken, passToken),
          // No answer in 8 seconds (decision 0072): kept. Sent twice, a sign-out changes nothing.
          new Promise<'kept'>((resolve) => {
            setTimeout(() => {
              resolve('kept');
            }, 8_000);
          }),
        ]);
        if (answer === 'kept') keepOut();
        else {
          setFromSite(answer);
          setFromSiteSeen((n) => n + 1);
          passStore.clear(entryToken);
          // Kept, signed out, until its link ends (decision 0130).
          keepPassCopy(entryToken, passToken, answer);
          if (marker) forgetMarker();
          setNotSent(null);
        }
      }
    } catch (e) {
      if (!(e instanceof ApiError) || e.code === 'network' || e.code === 'internal') keepOut();
      else setFailed(true);
    } finally {
      setSigningOut(false);
      setConfirming(false);
    }
  };

  const signedOut = pass.signedOutAt !== null;
  return (
    // "Visitor sign-in by Entrisa" under the pass (decision 0055), if the site shows it.
    <EntrisaLinkProvider place={pass.entrisaLink ? 'visitor-pass' : null}>
      {demo && <DemoBanner />}
      {/* What waits to be sent from this phone, and what was not sent (decision 0094). */}
      <PhoneStatus token={entryToken} />
      <Screen
        eyebrow={siteLabel(pass)}
        title={signedOut ? t('pass.signedOut') : t('pass.title')}
        footer={
          signedOut ? undefined : confirming ? (
            <>
              <Button variant="danger" onClick={() => void signOut()} disabled={signingOut}>
                {t(signingOut ? 'pass.signingOut' : 'pass.confirmSignOut')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setConfirming(false);
                }}
              >
                {t('pass.cancel')}
              </Button>
            </>
          ) : (
            <Button
              onClick={() => {
                setConfirming(true);
              }}
            >
              {t('pass.signOut')}
            </Button>
          )
        }
      >
        {notSent === 'signOut.cleared' && <NotSentNote what={notSent} />}
        {waitingIn && !signedOut && local.video && <VideoMissedNote />}
        {!signedOut && <AlreadySignedNotes notes={notes} />}
        {!signedOut && sent.length > 0 && (
          <section className="flex flex-col gap-2" aria-label={t('upload.confirmTitle')}>
            <h2 className="text-lg font-semibold">{t('upload.confirmTitle')}</h2>
            {sent.map((note) => (
              <SentFile key={note.uploadId} note={note} />
            ))}
          </section>
        )}
        {booked && (
          <p className="text-ink-muted">
            {booked.code
              ? t('pass.booked', { time: siteTime(booked), code: booked.code })
              : t('pass.bookedAt', { time: siteTime(booked) })}
          </p>
        )}
        <PassCard pass={pass} now={now} />
        {signedOut ? (
          <p className="text-lg">{t('pass.signedOutBody')}</p>
        ) : (
          <p className="text-ink-muted">{t('pass.keep')}</p>
        )}
        {failed && <Notice tone="warning">{t('signIn.failed')}</Notice>}
        {!signedOut && !demo && kept && <kept.KeptNote passToken={passToken} />}
        {demo && <DemoPassEnd />}
      </Screen>
    </EntrisaLinkProvider>
  );
}

/**
 * The pass itself, a badge on the phone (decision 0081): the color of the day
 * with its name, the visitor's type and a live clock on top, then who they are
 * and their company, large, whom they are seeing and when they arrived. A
 * staff preview (decision 0057) marks it.
 */
export function PassCard({
  pass,
  now,
  mark,
}: {
  pass: VisitPass;
  now: Date;
  /** A word across the pass, e.g. that it is a preview. */
  mark?: string;
}) {
  const { t, language } = useI18n();
  const time = (iso: string | Date, withSeconds = false) =>
    new Intl.DateTimeFormat(language, { timeStyle: withSeconds ? 'medium' : 'short' }).format(
      new Date(iso),
    );
  const date = (iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(iso));
  const signedOut = pass.signedOutAt !== null;
  // The color of the day it was signed in, never of today: one left open
  // overnight shows yesterday's.
  const day = dayColor(new Date(pass.signedInAt));
  return (
    <section
      aria-label={t('pass.title')}
      className="overflow-hidden rounded-2xl border border-line"
      data-testid="pass-card"
    >
      <div
        className={`flex flex-col gap-1 px-5 py-3 ${signedOut ? 'bg-surface text-ink-muted' : 'text-white'}`}
        style={signedOut ? undefined : { backgroundColor: day.background }}
        data-day-color={signedOut ? undefined : day.key}
      >
        {!signedOut && (
          <p className="text-4xl font-bold tracking-[0.15em] uppercase" data-testid="pass-day">
            <span className="sr-only">{t('pass.dayColor')}: </span>
            {t(`pass.color.${day.key}`)}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <span className="text-sm font-semibold tracking-wide uppercase">
            {localize(pass.visitorTypeName, language)}
          </span>
          {!signedOut && (
            <span className="text-sm tabular-nums" aria-live="off">
              {t('pass.now')} {time(now, true)}
            </span>
          )}
        </div>
      </div>
      {mark && (
        <p className="border-b-2 border-dashed border-ink bg-surface px-5 py-2 text-center text-2xl font-bold tracking-[0.2em] text-ink uppercase">
          {mark}
        </p>
      )}
      <dl className="flex flex-col gap-4 px-5 py-5">
        <div>
          <dt className="sr-only">{t('details.firstName')}</dt>
          <dd className="text-4xl font-bold tracking-tight break-words">{pass.visitorName}</dd>
          {pass.company && (
            <dd className="text-2xl font-semibold break-words text-ink-muted">{pass.company}</dd>
          )}
        </div>
        {pass.hostName && (
          <div>
            <dt className="text-sm text-ink-muted">{t('pass.visiting')}</dt>
            <dd className="text-lg break-words">{pass.hostName}</dd>
          </div>
        )}
        <div>
          <dt className="text-sm text-ink-muted">{t('pass.signedIn')}</dt>
          <dd className="text-lg tabular-nums">
            {date(pass.signedInAt)}, {time(pass.signedInAt)}
          </dd>
        </div>
        {pass.signedOutAt && (
          <div>
            <dt className="text-sm text-ink-muted">{t('pass.signedOut')}</dt>
            <dd className="text-lg tabular-nums">{time(pass.signedOutAt)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/**
 * One file sent with the sign-in: received (the site has it), or waiting for
 * it, with the send's own progress and a Retry while this page is open.
 */
function SentFile({ note }: { note: UploadNote }) {
  const { t } = useI18n();
  const upload = useUploadSlot(note.slot);
  const state = useUploadState(upload);
  // A retry the site answered with "already received" (409): received, no Retry.
  const received = note.status === 'received' || state?.received === true;
  // The browser may still be sending it, or it may have failed: show that too.
  const live = !received && state ? state : null;
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-(--radius-control) border border-line px-4 py-3">
      <p className="font-medium">{t(`upload.kind.${note.kind}`)}</p>
      <p data-testid="confirm-upload-status" data-status={received ? 'received' : note.status}>
        {t(received ? 'upload.received' : 'upload.waiting')}
      </p>
      {live && upload && (
        <UploadStatus
          state={live}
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
      )}
    </div>
  );
}
