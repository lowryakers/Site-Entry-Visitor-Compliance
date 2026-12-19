// Reading a certificate as it is chosen (decision 0109): the file goes to the
// server to be checked and read while the person fills in the date. Nothing
// waits for it: Continue and Save work as before whether or not it is back.
// When it comes back with something read, the screen shows it beside the file
// for the person to check; otherwise nothing changes. Its screen and words are
// fetched only when a reading starts.
import type { CertificateReading, CertificateReadingResponse } from '@app/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type * as ReadingModule from './CertificateReading.tsx';
import type { ReadingFile, ReadingValues } from './CertificateReading.tsx';
import { toBase64 } from './document-file.ts';

export type ReadingUi = typeof ReadingModule;

export type CertificateReadingState =
  | { status: 'reading'; ui: ReadingUi }
  | {
      status: 'read';
      ui: ReadingUi;
      reading: CertificateReading;
      values: ReadingValues;
      file: ReadingFile;
    };

const loadUi = () => import('./CertificateReading.tsx');

/**
 * `post` sends the file, base64-encoded, to the reading route of the page it
 * is on. `start` begins a reading for the bytes that will be uploaded (a new
 * file replaces the last one); `onRead` hears of a reading once it is shown.
 */
export function useCertificateReading(
  enabled: boolean,
  post: (data: string) => Promise<CertificateReadingResponse>,
) {
  const [state, setState] = useState<CertificateReadingState | null>(null);
  const run = useRef(0);
  const url = useRef<string | null>(null);
  const forget = () => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  };
  useEffect(() => forget, []);

  const reset = useCallback(() => {
    run.current += 1;
    forget();
    setState(null);
  }, []);

  const start = useCallback(
    (blob: Blob, onRead?: (reading: CertificateReading) => void) => {
      reset();
      if (!enabled) return;
      const mine = run.current;
      const current = () => run.current === mine;
      const ui = loadUi();
      void ui.then(
        (m) => {
          if (current()) setState((s) => s ?? { status: 'reading', ui: m });
        },
        () => undefined,
      );
      void Promise.all([ui, toBase64(blob).then(post)]).then(
        ([m, { reading }]) => {
          if (!current()) return;
          if (!reading) {
            setState(null);
            return;
          }
          const objectUrl = URL.createObjectURL(blob);
          url.current = objectUrl;
          setState({
            status: 'read',
            ui: m,
            reading,
            values: m.valuesFrom(reading.read),
            file: { url: objectUrl, type: blob.type === 'application/pdf' ? 'pdf' : 'image' },
          });
          onRead?.(reading);
        },
        () => {
          // Not read, for whatever reason: the form is as it always was.
          if (current()) setState(null);
        },
      );
    },
    [enabled, post, reset],
  );

  const setValues = useCallback((values: ReadingValues) => {
    setState((s) => (s?.status === 'read' ? { ...s, values } : s));
  }, []);

  return { state, start, reset, setValues };
}
