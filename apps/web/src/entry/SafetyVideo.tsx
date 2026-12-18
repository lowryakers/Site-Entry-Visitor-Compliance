// The site's safety video (decision 0089), in its own file: fetched only when
// the step opens (or a sign-in at a site with a video starts), never in the
// first download. One player for the gate, the invite page and the staff
// preview: native controls, plays inline, captions in English and Spanish
// when the site added them. A watch counts only when it plays to the end
// without skipping ahead (watch-tracker.ts). The link works for a short while;
// when it stops, the player asks for a new one and goes on from where it was.
import type {
  SafetyVideoPlayback,
  SiteSafetyVideo,
  VideoTicket,
  VideoTicketPage,
  VideoTicketStatus,
} from '@app/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../api.ts';
import { useVideoI18n } from '../i18n/video.tsx';
import { QrCode } from '../ui/QrCode.tsx';
import { Button, Notice, Screen, SiteBrandProvider, siteBrandOf } from '../ui/ui.tsx';
import { MAX_NUDGES, STALL_MS, STUCK_MS, WatchTracker } from './watch-tracker.ts';

export type VideoSource =
  | { kind: 'entry'; token: string }
  | { kind: 'invite'; token: string }
  /** The visitor's own phone, from the gate's code (a watch ticket). */
  | { kind: 'ticket'; token: string }
  | { kind: 'staff' };

const playbackPath = (s: VideoSource) =>
  s.kind === 'entry'
    ? `/api/entry/${encodeURIComponent(s.token)}/safety-video`
    : s.kind === 'invite'
      ? `/api/invites/${encodeURIComponent(s.token)}/safety-video`
      : s.kind === 'ticket'
        ? `/api/video-tickets/${encodeURIComponent(s.token)}/safety-video`
        : '/api/staff/safety-video/playback';

/** A new link this many times in a row, then Try again. */
const MAX_RELOADS = 3;

/**
 * Whether the visitor is waiting on the load: nothing to show yet (no
 * metadata), or playing was asked for and there is not enough to play on
 * (below HAVE_FUTURE_DATA). A paused player with its metadata is not waiting:
 * with preload="metadata" a phone (iOS Safari always) stops there until play
 * is tapped, and someone reading the intro is not a slow load.
 */
const waitingOnLoad = (v: HTMLVideoElement) =>
  v.readyState < HTMLMediaElement.HAVE_METADATA ||
  (!v.paused && v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);

// ── What this phone remembers ────────────────────────────────────────────────
// The id of the site's video this phone watched at its last sign-in there,
// under the returning token's prefix so "Not you?" forgets it with the token
// (pass-store.ts). The site checks it again at sign-in; this only skips the step.
const rememberedKey = (entryToken: string) => `returning:video:${entryToken}`;

export function rememberWatch(entryToken: string, videoId: string): void {
  try {
    localStorage.setItem(rememberedKey(entryToken), videoId);
  } catch {
    // Storage blocked: the step is shown next time; nothing else changes.
  }
}

/** Whether this phone already watched this version, here or through its invite. */
export function watchedBefore(
  entryToken: string,
  videoId: string,
  returningToken: string | null,
): boolean {
  try {
    if (returningToken && localStorage.getItem(rememberedKey(entryToken)) === videoId) return true;
    const invite = JSON.parse(localStorage.getItem('invite') ?? 'null') as {
      videoWatched?: unknown;
    } | null;
    return invite?.videoWatched === videoId;
  } catch {
    return false;
  }
}

interface Chrome {
  eyebrow?: string | undefined;
  logo?: { src: string; alt: string } | undefined;
  progress?: string | undefined;
  onBack?: (() => void) | undefined;
}

export function SafetyVideoStep({
  source,
  video,
  eyebrow,
  logo,
  progress,
  onBack,
  onWatched,
  onLater,
  busy = false,
  notice,
}: Chrome & {
  source: VideoSource;
  video: SiteSafetyVideo;
  /** Played to the end: the version's id. A rejection is shown as not saved. */
  onWatched: (videoId: string) => void | Promise<void>;
  /** The invite page, where the site also shows it at the gate. */
  onLater?: (() => void) | undefined;
  busy?: boolean;
  /** A message from the page (a sign-in that failed after the video). */
  notice?: string | null | undefined;
}) {
  const { t, language } = useVideoI18n();
  const player = useRef<HTMLVideoElement>(null);
  const tracker = useRef(new WatchTracker());
  const resumeAt = useRef(0);
  const reloads = useRef(0);
  /** Each load is a new player, even when the new link is the same as the last. */
  const [attempt, setAttempt] = useState(0);
  const [playback, setPlayback] = useState<SafetyVideoPlayback | null>(null);
  const [failed, setFailed] = useState(false);
  /** Waited STALL_MS with no progress: Try again is offered; the player keeps loading. */
  const [slow, setSlow] = useState(false);
  const stall = useRef<number | undefined>(undefined);
  /** Stuck with the data in hand (WatchTracker.stuck): a seek to where it is. */
  const stuckTimer = useRef<number | undefined>(undefined);
  const nudges = useRef(0);
  const playOnLoad = useRef(false);
  const lastTime = useRef(0);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<'noSkip' | 'saveFailed' | null>(null);
  const [saving, setSaving] = useState(false);
  const path = playbackPath(source);
  // DIAG: event log
  const dlog = (ev: string, v: HTMLVideoElement, extra = '') => {
    const w = window as unknown as { __vlog?: string[] };
    (w.__vlog ??= []).push(
      `${performance.now().toFixed(0)} ${ev} ct=${v.currentTime.toFixed(3)} seeking=${String(v.seeking)} paused=${String(v.paused)} ended=${String(v.ended)} rs=${String(v.readyState)} dur=${v.duration.toFixed(3)} furthest=${tracker.current.furthest.toFixed(3)} ${extra}`,
    );
  };

  const fetchLink = useCallback(() => {
    call<SafetyVideoPlayback>('GET', path).then(setPlayback, () => {
      setFailed(true);
    });
  }, [path]);
  useEffect(fetchLink, [fetchLink]);

  const stopStallTimer = () => {
    window.clearTimeout(stall.current);
    stall.current = undefined;
    window.clearTimeout(stuckTimer.current);
    stuckTimer.current = undefined;
  };
  useEffect(() => stopStallTimer, []);
  /**
   * After each media event: one timer, started when the visitor begins waiting
   * on the load and restarted by progress (the position moved, or the state
   * rose); stopped once they are not waiting. It only offers Try again: it
   * never fails the load or counts anything.
   */
  const watchLoad = (v: HTMLVideoElement, progressed: boolean) => {
    if (progressed) {
      setSlow(false);
      nudges.current = 0;
    }
    watchStuck(v);
    if (!waitingOnLoad(v)) {
      stopStallTimer();
      setSlow(false);
      return;
    }
    if (stall.current !== undefined && !progressed) return;
    stopStallTimer();
    stall.current = window.setTimeout(() => {
      stall.current = undefined;
      if (waitingOnLoad(v)) setSlow(true);
    }, STALL_MS);
  };

  /**
   * Playing was asked for and nothing comes although the next second is
   * already here (WatchTracker.stuck): after STUCK_MS in the same place, a
   * seek to that place, at most MAX_NUDGES times without progress. Never a
   * step forward, so it changes nothing about what counts.
   */
  const watchStuck = (v: HTMLVideoElement) => {
    if (!WatchTracker.stuck(v)) {
      window.clearTimeout(stuckTimer.current);
      stuckTimer.current = undefined;
      return;
    }
    if (stuckTimer.current !== undefined) return;
    const at = v.currentTime;
    stuckTimer.current = window.setTimeout(() => {
      stuckTimer.current = undefined;
      if (!WatchTracker.stuck(v) || v.currentTime !== at || nudges.current >= MAX_NUDGES) return;
      nudges.current += 1;
      dlog('NUDGE', v, `n=${String(nudges.current)}`);
      if (nudges.current === 1) {
        v.pause();
        v.play().then(
          () => { dlog('NUDGE-play-ok', v); },
          (err: unknown) => { dlog('NUDGE-play-err', v, String(err)); },
        );
        watchStuck(v);
      } else {
        v.pause();
        playOnLoad.current = true;
        dlog('NUDGE-reload', v);
        retry();
      }
    }, STUCK_MS);
  };

  const load = () => {
    stopStallTimer();
    setSlow(false);
    setFailed(false);
    setAttempt((n) => n + 1);
    fetchLink();
  };
  /** Try again: a new link, from where it was. */
  const retry = () => {
    resumeAt.current = tracker.current.furthest;
    load();
  };

  /** At the end ("ended", or a timeupdate at the duration): counts if nothing was skipped. */
  const reachedEnd = (v: HTMLVideoElement) => {
    if (!tracker.current.complete(v.duration)) return;
    setDone(true);
    setNote(null);
  };

  const finish = async () => {
    setNote(null);
    setSaving(true);
    try {
      await onWatched(playback?.videoId ?? video.id);
    } catch {
      setNote('saveFailed');
    } finally {
      setSaving(false);
    }
  };

  const status = failed
    ? null
    : note
      ? t(note === 'noSkip' ? 'video.noSkip' : 'video.saveFailed')
      : done
        ? t('video.done')
        : t('video.locked');

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={t('video.title')}
      footer={
        <>
          <Button
            onClick={() => void finish()}
            disabled={!done || saving || busy}
            testId="video-continue"
          >
            {t('video.continue')}
          </Button>
          {onLater && (
            <Button variant="secondary" onClick={onLater}>
              {t('video.later')}
            </Button>
          )}
          {onBack && (
            <Button variant="secondary" onClick={onBack}>
              {t('common.back')}
            </Button>
          )}
        </>
      }
    >
      <p>{t('video.intro')}</p>
      {!video.atGate && source.kind === 'invite' && <p>{t('video.beforeArrival')}</p>}
      {failed ? (
        <RetryBox
          message={t('video.failed')}
          retry={t('video.retry')}
          onRetry={retry}
          hint={t('video.frontDesk')}
        />
      ) : playback ? (
        <video
          ref={player}
          // A link signed in the same second is the same text: keyed on the
          // URL alone, a failed player would not load again, and never fail
          // again either, so it would sit there without "Try again".
          key={`${String(attempt)} ${playback.url}`}
          src={playback.url}
          controls
          playsInline
          preload="metadata"
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          data-watched={done ? 'true' : 'false'}
          className="aspect-video max-h-[60vh] w-full rounded-(--radius-control) bg-black"
          onLoadStart={(e) => {
            lastTime.current = e.currentTarget.currentTime;
            watchLoad(e.currentTarget, false);
          }}
          onLoadedMetadata={(e) => {
            dlog('onLoadedMetadata', e.currentTarget);
            if (resumeAt.current > 0) e.currentTarget.currentTime = resumeAt.current;
            watchLoad(e.currentTarget, true);
          }}
          onCanPlay={(e) => {
            dlog('onCanPlay', e.currentTarget);
            if (playOnLoad.current) {
              playOnLoad.current = false;
              const pv = e.currentTarget;
              pv.muted = true;
              pv.play().then(
                () => { dlog('RELOAD-play-ok', pv); },
                (err: unknown) => { dlog('RELOAD-play-err', pv, String(err)); },
              );
            }
            watchLoad(e.currentTarget, true);
          }}
          onPlay={(e) => {
            dlog('onPlay', e.currentTarget);
            watchLoad(e.currentTarget, false);
          }}
          onWaiting={(e) => {
            dlog('onWaiting', e.currentTarget);
            watchLoad(e.currentTarget, false);
          }}
          onPause={(e) => {
            dlog('onPause', e.currentTarget);
            watchLoad(e.currentTarget, false);
          }}
          onTimeUpdate={(e) => {
            dlog('onTimeUpdate', e.currentTarget);
            const v = e.currentTarget;
            const moved = v.currentTime !== lastTime.current;
            lastTime.current = v.currentTime;
            watchLoad(v, moved);
            if (!v.seeking) tracker.current.played(v.currentTime);
            reloads.current = 0;
            if (WatchTracker.atEnd(v)) reachedEnd(v);
          }}
          onSeeking={(e) => {
            dlog('onSeeking', e.currentTarget);
            const v = e.currentTarget;
            const back = tracker.current.seekTarget(v.currentTime);
            if (back !== null) {
              v.currentTime = back;
              dlog('sentBack', v, `to=${String(back)}`);
              setNote('noSkip');
            }
          }}
          onProgress={(e) => {
            dlog('onProgress', e.currentTarget);
          }}
          onStalled={(e) => {
            dlog('onStalled', e.currentTarget);
          }}
          onSuspend={(e) => {
            dlog('onSuspend', e.currentTarget);
          }}
          onAbort={(e) => {
            dlog('onAbort', e.currentTarget);
          }}
          onEmptied={(e) => {
            dlog('onEmptied', e.currentTarget);
          }}
          onSeeked={(e) => {
            dlog('onSeeked', e.currentTarget);
          }}
          onPlaying={(e) => {
            dlog('onPlaying', e.currentTarget);
          }}
          onRateChange={(e) => {
            if (e.currentTarget.playbackRate > 1) e.currentTarget.playbackRate = 1;
          }}
          onEnded={(e) => {
            dlog('onEnded', e.currentTarget);
            const v = e.currentTarget;
            tracker.current.played(v.currentTime);
            reachedEnd(v);
          }}
          onError={() => {
            // Most often the link ran out: a new one, from where it was.
            resumeAt.current = tracker.current.furthest;
            if (++reloads.current > MAX_RELOADS) {
              stopStallTimer();
              setSlow(false);
              setFailed(true);
            } else load();
          }}
        >
          {playback.captions.map((c) => (
            <track
              key={c.language}
              kind="captions"
              src={c.url}
              srcLang={c.language}
              label={t(c.language === 'es' ? 'video.track.es' : 'video.track.en')}
              default={c.language === language}
            />
          ))}
        </video>
      ) : (
        <p>{t('video.loading')}</p>
      )}
      {slow && !failed && (
        <RetryBox
          message={t('video.slow')}
          retry={t('video.retry')}
          onRetry={retry}
          hint={t('video.frontDesk')}
        />
      )}
      <p role="status" className="text-sm text-ink-muted" data-testid="video-status">
        {status}
      </p>
      {notice && <Notice tone="warning">{notice}</Notice>}
    </Screen>
  );
}

/** What went wrong with the load, Try again, and where to go if that does not help. */
function RetryBox({
  message,
  retry,
  onRetry,
  hint,
}: {
  message: string;
  retry: string;
  onRetry: () => void;
  hint: string;
}) {
  return (
    <Notice tone="warning">
      <span className="flex flex-col gap-3" data-testid="video-retry-box">
        <span>{message}</span>
        <Button variant="secondary" onClick={onRetry}>
          {retry}
        </Button>
        <span>{hint}</span>
      </span>
    </Notice>
  );
}

/** How often the gate asks whether the phone has watched it. */
const POLL_MS = 3_000;

/**
 * At a site that does not show it at the gate, for a visitor who has not
 * watched it: a code and a short link that open it on their own phone. The
 * gate asks every few seconds (and as soon as this tab is looked at again)
 * whether it was watched; then Continue goes on to sign in.
 */
export function VideoFirst({
  eyebrow,
  logo,
  onBack,
  entryToken,
  kiosk,
  onWatched,
  busy = false,
  notice,
}: Chrome & {
  entryToken: string;
  /**
   * The site's shared tablet at the door: a code for the visitor's own phone.
   * Otherwise the visitor is already on their own device (the poster's code):
   * a button that opens the video in a new tab, so this sign-in stays put.
   */
  kiosk: boolean;
  /** Watched on the phone: the ticket's token, for the sign-in. */
  onWatched: (ticket: string) => void;
  busy?: boolean;
  notice?: string | null | undefined;
}) {
  const { t } = useVideoI18n();
  const [ticket, setTicket] = useState<VideoTicket | null>(null);
  const [state, setState] = useState<VideoTicketStatus['state'] | 'failed'>('waiting');
  const base = `/api/entry/${encodeURIComponent(entryToken)}/safety-video/tickets`;

  const fetchTicket = useCallback(() => {
    call<VideoTicket>('POST', base, {}).then(setTicket, () => {
      setState('failed');
    });
  }, [base]);
  useEffect(fetchTicket, [fetchTicket]);
  const again = () => {
    setTicket(null);
    setState('waiting');
    fetchTicket();
  };

  useEffect(() => {
    if (!ticket || state !== 'waiting') return;
    const ask = () => {
      call<VideoTicketStatus>('POST', `${base}/status`, { token: ticket.token }).then(
        (s) => {
          setState(s.state);
        },
        () => undefined,
      );
    };
    // Every 3 seconds, which a browser may slow down while this tab is
    // hidden; and at once when it is looked at again (back from the video's tab).
    const timer = setInterval(ask, POLL_MS);
    const onShow = () => {
      if (document.visibilityState === 'visible') ask();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', ask);
    window.addEventListener('pageshow', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', ask);
      window.removeEventListener('pageshow', ask);
    };
  }, [ticket, state, base]);

  const url = ticket ? `${window.location.origin}/w/${ticket.token}` : null;
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('video.first.title')}
      footer={
        <>
          {!kiosk && url && state === 'waiting' && (
            <Button
              onClick={() => {
                // A new tab, cut off from this one (noopener): the sign-in stays here.
                window.open(url, '_blank', 'noopener');
              }}
              testId="video-watch"
            >
              {t('video.first.watch')}
            </Button>
          )}
          {state === 'watched' && ticket && (
            <Button
              onClick={() => {
                onWatched(ticket.token);
              }}
              disabled={busy}
              testId="video-continue"
            >
              {t('video.continue')}
            </Button>
          )}
          {(state === 'ended' || state === 'failed') && (
            <Button variant="secondary" onClick={again}>
              {t('video.first.newCode')}
            </Button>
          )}
          {onBack && (
            <Button variant="secondary" onClick={onBack}>
              {t('common.back')}
            </Button>
          )}
        </>
      }
    >
      <p className="text-lg">{t(kiosk ? 'video.first.body' : 'video.first.bodyPhone')}</p>
      {kiosk && url && state !== 'watched' && state !== 'ended' && (
        <div className="flex flex-col items-center gap-3">
          <QrCode text={url} label={t('video.first.qrLabel')} className="w-full max-w-60" />
          <p className="self-stretch">{t('video.first.link')}</p>
          <a
            href={url}
            target="_blank"
            rel="noopener"
            data-testid="video-link"
            className="flex min-h-(--spacing-touch) items-center self-stretch font-semibold break-all text-accent underline underline-offset-4"
          >
            {url.replace(/^https?:\/\//, '')}
          </a>
        </div>
      )}
      <p role="status" className="text-sm text-ink-muted" data-testid="video-status">
        {state === 'watched'
          ? t('video.first.watched')
          : state === 'ended'
            ? t('video.first.ended')
            : state === 'failed'
              ? t('video.failed')
              : ticket
                ? t('video.first.waiting')
                : t('video.loading')}
      </p>
      {notice && <Notice tone="warning">{notice}</Notice>}
    </Screen>
  );
}

/** The page the gate's code opens on the visitor's own phone (/w/<token>). */
export function TicketWatchPage({ token }: { token: string }) {
  const { t } = useVideoI18n();
  const [page, setPage] = useState<VideoTicketPage | 'gone' | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    call<VideoTicketPage>('GET', `/api/video-tickets/${encodeURIComponent(token)}`).then(
      setPage,
      () => {
        setPage('gone');
      },
    );
  }, [token]);
  if (!page) return <Screen title={t('common.loading')} />;
  const eyebrow =
    page === 'gone' ? undefined : [page.site.organizationName, page.site.locationName].join(' · ');
  const brand = page === 'gone' ? null : siteBrandOf(page.site.brandColor);
  let screen;
  if (page === 'gone' || page.state === 'ended' || !page.safetyVideo)
    screen = (
      <Screen eyebrow={eyebrow} title={t('video.phone.endedTitle')}>
        <p className="text-lg">{t('video.phone.ended')}</p>
      </Screen>
    );
  else if (done || page.state === 'watched')
    screen = (
      <Screen eyebrow={eyebrow} title={t('video.phone.doneTitle')}>
        <p className="text-lg">{t('video.phone.done')}</p>
      </Screen>
    );
  else
    screen = (
      <SafetyVideoStep
        eyebrow={eyebrow}
        source={{ kind: 'ticket', token }}
        video={page.safetyVideo}
        onWatched={async (videoId) => {
          await call<VideoTicketStatus>(
            'POST',
            `/api/video-tickets/${encodeURIComponent(token)}/watched`,
            { videoId },
          );
          setDone(true);
        }}
      />
    );
  return <SiteBrandProvider brand={brand}>{screen}</SiteBrandProvider>;
}
