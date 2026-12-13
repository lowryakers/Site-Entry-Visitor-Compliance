// Where a file being sent stands (decision 0058): preparing, uploading with
// its progress, saved, or failed with a Retry button. Read out by screen
// readers as it changes. Wording comes from the screen that shows it, so the
// visitor, staff and booking screens each keep their own catalog.
import type { UploadState } from './direct-upload.ts';
import { Button } from './ui.tsx';

export interface UploadLabels {
  preparing: string;
  uploading: (percent: number) => string;
  saved: string;
  failed: string;
  retry: string;
}

export function UploadStatus({
  state,
  labels,
  onRetry,
  failedMessage,
}: {
  state: UploadState;
  labels: UploadLabels;
  onRetry?: () => void;
  /** A clearer line under "Failed" (the file was refused, the site's limit). */
  failedMessage?: string | undefined;
}) {
  const percent = Math.round(state.progress * 100);
  const text =
    state.phase === 'saved'
      ? labels.saved
      : state.phase === 'failed'
        ? labels.failed
        : state.phase === 'uploading'
          ? labels.uploading(percent)
          : labels.preparing;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p
        role="status"
        aria-live="polite"
        data-testid="upload-status"
        data-phase={state.phase}
        data-size={state.size ?? undefined}
        className={
          state.phase === 'failed'
            ? 'font-semibold text-danger'
            : state.phase === 'saved'
              ? 'font-semibold'
              : 'text-ink-muted'
        }
      >
        {text}
      </p>
      {state.phase === 'uploading' && (
        <progress
          max={100}
          value={percent}
          aria-label={labels.uploading(percent)}
          className="h-2 w-full accent-accent"
        />
      )}
      {state.phase === 'failed' && failedMessage && <p className="text-sm">{failedMessage}</p>}
      {state.phase === 'failed' && onRetry && (
        <div className="self-start">
          <Button variant="secondary" onClick={onRetry} testId="upload-retry">
            {labels.retry}
          </Button>
        </div>
      )}
    </div>
  );
}
