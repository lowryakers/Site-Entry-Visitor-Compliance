// Setup's safety video (decision 0089): one MP4 a site, up to 200 MB, kept
// privately; optional captions in English and Spanish; and the switch
// "Visitors can also watch it at the gate". A new video replaces the old one,
// and visitors who watched the old one watch the new one.
import type { SafetyVideoPlayback, SafetyVideoSettings } from '@app/shared';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ApiError } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';
import { videoApi } from '../safety-video-api.ts';
import { SmallButton } from './fields.tsx';
import { failureReason } from './SetupPage.tsx';

const LANGUAGES = ['en', 'es'] as const;
const megabytes = (n: number) => Math.round(n / 1024 / 1024);

/** A file input that looks like a button, at least 44×44. */
function FileButton({
  children,
  accept,
  disabled,
  onFile,
  testId,
}: {
  children: ReactNode;
  accept: string;
  disabled: boolean;
  onFile: (file: File) => void;
  testId?: string;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className="flex min-h-(--spacing-touch) cursor-pointer items-center self-start rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
    >
      {children}
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        data-testid={testId}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onFile(file);
        }}
      />
    </label>
  );
}

/** onLoaded: called once the settings have arrived (or failed), so the page knows its height. */
export function SafetyVideoSection({ onLoaded }: { onLoaded?: () => void } = {}) {
  const { t, language } = useStaffI18n();
  const [settings, setSettings] = useState<SafetyVideoSettings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [preview, setPreview] = useState<SafetyVideoPlayback | null>(null);
  // A video whose upload stopped with no answer (decision 0125): Try again sends it again.
  const [stopped, setStopped] = useState<File | null>(null);
  const saving = useSave();

  useEffect(() => {
    videoApi
      .settings()
      .then(setSettings, () => {
        setLoadFailed(true);
      })
      .finally(() => onLoaded?.());
  }, [onLoaded]);

  const run = async (work: () => Promise<SafetyVideoSettings>, video?: File) => {
    setError(null);
    setStopped(null);
    try {
      const next = await saving.run(work);
      setSettings(next);
      setPreview(null);
    } catch (err) {
      if (video && err instanceof ApiError && err.code === 'network') {
        setStopped(video);
        setError(t('video.setup.stalled'));
      } else setError(t('setup.saveFailed', { reason: failureReason(err) }));
    } finally {
      setProgress(null);
    }
  };

  if (!settings) return <p>{loadFailed ? t('video.loadFailed') : t('common.loading')}</p>;
  const video = settings.video;
  const busy = saving.state.saving;
  const max = megabytes(settings.maxBytes);
  const uploadVideo = (file: File) => {
    setProgress(0);
    void run(() => videoApi.upload(file, settings.uploads, setProgress), file);
  };

  return (
    <div className="flex flex-col gap-4">
      <h2 id="video-title" className="text-xl">
        {t('video.setup.title')}
      </h2>
      <p className="text-ink-muted">{t('video.setup.intro', { mb: max })}</p>
      {video ? (
        <p data-testid="video-current">
          {t('video.setup.current', {
            n: video.version,
            date: new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(
              new Date(video.uploadedAt),
            ),
            mb: Math.max(1, megabytes(video.sizeBytes)),
          })}
        </p>
      ) : (
        <p className="text-ink-muted">{t('video.setup.none')}</p>
      )}
      {error && (
        <div className="flex flex-col gap-2" data-testid="video-error">
          <Notice tone="warning">{error}</Notice>
          {stopped && (
            <div>
              <SmallButton
                disabled={busy}
                onClick={() => {
                  uploadVideo(stopped);
                }}
              >
                {t('video.setup.tryAgain')}
              </SmallButton>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <FileButton
          accept="video/mp4,.mp4"
          disabled={busy}
          testId="video-file"
          onFile={(file) => {
            if (file.size > settings.maxBytes) {
              setError(t('video.setup.tooLarge', { mb: max }));
              return;
            }
            uploadVideo(file);
          }}
        >
          {video ? t('video.setup.replace') : t('video.setup.choose')}
        </FileButton>
        {video && (
          <SmallButton disabled={busy} onClick={() => void run(() => videoApi.remove())}>
            {t('video.setup.remove')}
          </SmallButton>
        )}
      </div>
      {progress !== null && (
        <p className="text-sm text-ink-muted">
          {t('video.setup.uploading', { percent: Math.round(progress * 100) })}
        </p>
      )}
      {video && <p className="text-sm text-ink-muted">{t('video.setup.replaceNote')}</p>}

      {video && (
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-2 font-medium">{t('video.setup.captions')}</legend>
          {LANGUAGES.map((l) => (
            <div key={l} className="flex flex-wrap items-center gap-2">
              <span className="min-w-28">
                {t(l === 'en' ? 'video.setup.captionsEn' : 'video.setup.captionsEs')}
              </span>
              <span className="text-sm text-ink-muted">
                {video.captions[l] ? t('video.setup.captionsAdded') : t('video.setup.captionsNone')}
              </span>
              <FileButton
                accept=".vtt,text/vtt"
                disabled={busy}
                testId={`captions-${l}`}
                onFile={(file) => void run(() => videoApi.captions(l, file))}
              >
                {video.captions[l]
                  ? t('video.setup.captionsReplace')
                  : t('video.setup.captionsAdd')}
              </FileButton>
              {video.captions[l] && (
                <SmallButton
                  disabled={busy}
                  label={t(l === 'en' ? 'video.setup.removeEn' : 'video.setup.removeEs')}
                  onClick={() => void run(() => videoApi.removeCaptions(l))}
                >
                  {t('video.setup.remove')}
                </SmallButton>
              )}
            </div>
          ))}
        </fieldset>
      )}

      <label className="flex min-h-(--spacing-touch) items-center gap-3 text-base font-medium">
        <input
          type="checkbox"
          checked={settings.atGate}
          disabled={busy}
          onChange={(e) => {
            const on = e.target.checked;
            void run(() => videoApi.atGate(on));
          }}
          className="size-5 accent-(--color-accent)"
        />
        {t('video.setup.atGate')}
      </label>
      <p className="text-sm text-ink-muted">{t('video.setup.atGateNote')}</p>
      <SaveStatus save={saving.state} />

      {video &&
        (preview ? (
          <video
            src={preview.url}
            controls
            playsInline
            preload="metadata"
            className="aspect-video max-h-80 w-full rounded-(--radius-control) bg-black"
            aria-label={t('video.setup.preview')}
          >
            {preview.captions.map((c) => (
              <track
                key={c.language}
                kind="captions"
                src={c.url}
                srcLang={c.language}
                label={t(c.language === 'es' ? 'video.setup.captionsEs' : 'video.setup.captionsEn')}
                default={c.language === language}
              />
            ))}
          </video>
        ) : (
          <SmallButton
            disabled={busy}
            onClick={() => {
              videoApi.playback().then(setPreview, (err: unknown) => {
                setError(failureReason(err));
              });
            }}
          >
            {t('video.setup.preview')}
          </SmallButton>
        ))}
    </div>
  );
}
