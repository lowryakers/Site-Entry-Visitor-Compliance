// The visitor's pass, in place of a printed badge: who they are, who they are
// seeing, when they arrived, the color of the day, and a live clock so a
// screenshot cannot pass for it.
import { siteLabel } from './site-label.ts';
import type { VisitPass } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, EntrisaLinkProvider, Notice, Screen, useNewScreen } from '../ui/ui.tsx';
import { AlreadySignedNotes } from './EntryPage.tsx';
import { bookedNote, coveredNotes, demoPass, passStore } from './pass-store.ts';
import { DemoBanner, DemoPassEnd, useNoIndex } from './Demo.tsx';
import { uploadNotes, type UploadNote } from './upload-notes.ts';
import { useUploadSlot, useUploadState } from '../ui/direct-upload.ts';
import { UploadStatus } from '../ui/UploadStatus.tsx';
import { dayColor } from './day-badge.ts';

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
  const now = useNow();
  const [pass, setPass] = useState<VisitPass | null>(null);
  // Agreements this visit was covered for, said here when nothing was left to sign.
  const [notes] = useState(() => coveredNotes.get(passToken));
  // The booking this visit came from, if any (decision 0047).
  const [booked] = useState(() => bookedNote.get(passToken));
  // A pass from the live demo (decision 0049).
  const [demo] = useState(() => demoPass.get(passToken));
  // Files sent to the file store with this sign-in (decision 0058), while this page is open.
  const [sent] = useState(() => uploadNotes.get(passToken));
  useNoIndex(demo);
  const [invalid, setInvalid] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.pass(entryToken, passToken).then(setPass, (e: unknown) => {
      if (e instanceof ApiError && e.code === 'not_found') {
        passStore.clear(entryToken);
        setInvalid(true);
      } else setFailed(true);
    });
  }, [entryToken, passToken]);
  // Signed out from this page: the "Signed out" screen starts at the top, its
  // heading focused, never under the demo's banner. A pass already signed out
  // when the page opens is left as it opens.
  const [wasLive, setWasLive] = useState(false);
  if (!wasLive && pass && pass.signedOutAt === null) setWasLive(true);
  useNewScreen(wasLive && pass !== null && pass.signedOutAt !== null);

  // The booking's time as the site keeps it, whatever zone the phone is in.
  const siteTime = (b: { startsAt: string; timezone: string }) =>
    new Intl.DateTimeFormat(language, { timeStyle: 'short', timeZone: b.timezone }).format(
      new Date(b.startsAt),
    );

  if (invalid) return <Screen title={t('pass.invalid')} />;
  if (!pass) return <Screen title={failed ? t('entry.loadFailed') : t('common.loading')} />;

  const signOut = async () => {
    setSigningOut(true);
    try {
      setPass(await api.signOut(entryToken, passToken));
      passStore.clear(entryToken);
    } catch {
      setFailed(true);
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
