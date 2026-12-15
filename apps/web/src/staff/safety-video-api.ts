// The site's safety video in Setup (decision 0089): its state, the upload,
// captions, the "at the gate" switch and the preview's link. Staff screens only.
import type { SafetyVideoPlayback, SafetyVideoSettings, UploadTicket } from '@app/shared';
import { ApiError, call, send } from '../api.ts';

/** The browser's PUT to the bucket, with progress (0 to 1). */
function putWithProgress(ticket: UploadTicket, file: File, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.url);
    for (const [name, value] of Object.entries(ticket.headers))
      // The browser sets Content-Length itself.
      if (name.toLowerCase() !== 'content-length') xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ApiError(xhr.status, 'storage_unavailable', 'The upload did not finish.'));
    };
    xhr.onerror = () => {
      reject(new ApiError(0, 'network', 'No connection'));
    };
    xhr.send(file);
  });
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
