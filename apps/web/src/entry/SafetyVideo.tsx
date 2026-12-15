// The site's safety video (decision 0089), in its own file: fetched only when
// the step opens (or a sign-in at a site with a video starts), never in the
// first download. One player for the gate, the invite page and the staff
// preview: native controls, plays inline, captions in English and Spanish
// when the site added them. A watch counts only when it plays to the end
// without skipping ahead (watch-tracker.ts). The link works for a short while;
// when it stops, the player asks for a new one and goes on from where it was.
import type { SafetyVideoPlayback, SiteSafetyVideo } from '@app/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from '../api.ts';
import { useVideoI18n } from '../i18n/video.tsx';
import { Button, Notice, Screen } from '../ui/ui.tsx';
import { WatchTracker } from './watch-tracker.ts';

export type VideoSource =
  { kind: 'entry'; token: string } | { kind: 'invite'; token: string } | { kind: 'staff' };

const playbackPath = (s: VideoSource) =>
  s.kind === 'entry'
    ? `/api/entry/${encodeURIComponent(s.token)}/safety-video`
    : s.kind === 'invite'
      ? `/api/invites/${encodeURIComponent(s.token)}/safety-video`
      : '/api/staff/safety-video/playback';

/** A new link this many times in a row, then Try again. */
const MAX_RELOADS = 3;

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
  const [playback, setPlayback] = useState<SafetyVideoPlayback | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<'noSkip' | 'saveFailed' | null>(null);
  const [saving, setSaving] = useState(false);
  const path = playbackPath(source);

  const fetchLink = useCallback(() => {
    call<SafetyVideoPlayback>('GET', path).then(setPlayback, () => {
      setFailed(true);
    });
  }, [path]);
  useEffect(fetchLink, [fetchLink]);
  const load = () => {
    setFailed(false);
    fetchLink();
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
        <Notice tone="warning">
          <span className="flex flex-col gap-3">
            <span>{t('video.failed')}</span>
            <Button variant="secondary" onClick={load}>
              {t('video.retry')}
            </Button>
          </span>
        </Notice>
      ) : playback ? (
        <video
          ref={player}
          key={playback.url}
          src={playback.url}
          controls
          playsInline
          preload="metadata"
          controlsList="nodownload noplaybackrate"
          disablePictureInPicture
          data-watched={done ? 'true' : 'false'}
          className="aspect-video max-h-[60vh] w-full rounded-(--radius-control) bg-black"
          onLoadedMetadata={(e) => {
            if (resumeAt.current > 0) e.currentTarget.currentTime = resumeAt.current;
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!v.seeking) tracker.current.played(v.currentTime);
            reloads.current = 0;
          }}
          onSeeking={(e) => {
            const v = e.currentTarget;
            const back = tracker.current.seekTarget(v.currentTime);
            if (back !== null) {
              v.currentTime = back;
              setNote('noSkip');
            }
          }}
          onRateChange={(e) => {
            if (e.currentTarget.playbackRate > 1) e.currentTarget.playbackRate = 1;
          }}
          onEnded={(e) => {
            const v = e.currentTarget;
            tracker.current.played(v.currentTime);
            if (tracker.current.complete(v.duration)) {
              setDone(true);
              setNote(null);
            }
          }}
          onError={() => {
            // Most often the link ran out: a new one, from where it was.
            resumeAt.current = tracker.current.furthest;
            if (++reloads.current > MAX_RELOADS) setFailed(true);
            else load();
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
      <p role="status" className="text-sm text-ink-muted" data-testid="video-status">
        {status}
      </p>
      {notice && <Notice tone="warning">{notice}</Notice>}
    </Screen>
  );
}

/** At a site that shows it only before arriving: what an unwatched visitor is told at the gate. */
export function VideoFirst({ eyebrow, logo, onBack }: Chrome) {
  const { t } = useVideoI18n();
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('video.first.title')}
      footer={
        onBack && (
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        )
      }
    >
      <p className="text-lg">{t('video.first.body')}</p>
      <p>{t('video.first.noInvite')}</p>
    </Screen>
  );
}
