// The site's safety video in Setup (decision 0089): its state, the upload,
// captions, the "at the gate" switch and the preview's link. Staff screens only.
import type { SafetyVideoPlayback, SafetyVideoSettings, UploadTicket } from '@app/shared';
import { ApiError, call, send } from '../api.ts';
import { boundedSend, linkEndsAt, sendBody } from '../bounded.ts';

/**
 * The browser's PUT to the bucket, with progress (0 to 1). Given up once it
 * stops moving, by the stall rule that allows for the device's network
 * buffer, and never past 15 seconds before the signed link ends (bounded.ts,
 * decision 0125), so Setup offers Try again rather than a spinner that never
 * ends. A slow line that keeps moving is not cut off before then.
 */
async function putWithProgress(ticket: UploadTicket, file: File, onProgress: (p: number) => void) {
  const endsAt = linkEndsAt(ticket.url, performance.now());
  const { status } = await boundedSend(
    (watch) =>
      sendBody(
        {
          method: 'PUT',
          url: ticket.url,
          headers: ticket.headers,
          body: file,
          onProgress: (loaded, total) => {
            onProgress(loaded / total);
          },
        },
        watch,
      ),
    { endsAt },
  ).catch(() => {
    // Given up or no answer: the same to Setup, which offers Try again.
    throw new ApiError(0, 'network', 'No connection');
  });
  if (status < 200 || status >= 300)
    throw new ApiError(status, 'storage_unavailable', 'The upload did not finish.');
}

export const videoApi = {
  settings: () => call<SafetyVideoSettings>('GET', '/api/staff/safety-video'),
  /** Straight to the bucket where there is one (decision 0058), else inside the request. */
  upload: async (
    file: File,
    mode: SafetyVideoSettings['uploads'],
    onProgress: (p: number) => void,
  ): Promise<SafetyVideoSettings> => {
    const mp4 =
      file.type === 'video/mp4' ? file : new File([file], file.name, { type: 'video/mp4' });
    if (mode === 'inline')
      return send<SafetyVideoSettings>('POST', '/api/staff/safety-video', { file: mp4 });
    const ticket = await call<UploadTicket>('POST', '/api/staff/safety-video/uploads', {
      contentType: 'video/mp4',
      size: mp4.size,
    });
    await putWithProgress(ticket, mp4, onProgress);
    return call<SafetyVideoSettings>('POST', '/api/staff/safety-video', {
      uploadId: ticket.uploadId,
    });
  },
  remove: () => call<SafetyVideoSettings>('DELETE', '/api/staff/safety-video'),
  atGate: (atGate: boolean) =>
    call<SafetyVideoSettings>('PUT', '/api/staff/safety-video/at-gate', { atGate }),
  captions: (language: 'en' | 'es', file: File) =>
    send<SafetyVideoSettings>('PUT', `/api/staff/safety-video/captions/${language}`, {
      file: new File([file], file.name, { type: 'text/vtt' }),
    }),
  removeCaptions: (language: 'en' | 'es') =>
    call<SafetyVideoSettings>('DELETE', `/api/staff/safety-video/captions/${language}`),
  playback: () => call<SafetyVideoPlayback>('GET', '/api/staff/safety-video/playback'),
};
