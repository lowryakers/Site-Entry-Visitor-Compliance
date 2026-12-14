// What the sign-in said about each file sent to the file store (decision
// 0058), kept for the pass screen while this page is open. In memory only:
// after a reload the pass simply says nothing about uploads.
import type { DocumentKind } from '@app/shared';

export interface UploadNote {
  kind: DocumentKind;
  uploadId: string;
  status: 'received' | 'waiting';
  /** The registry slot of the upload, to show its progress and retry it. */
  slot: string;
}

const notes = new Map<string, UploadNote[]>();

export const uploadNotes = {
  get: (passToken: string): UploadNote[] => notes.get(passToken) ?? [],
  set: (passToken: string, list: UploadNote[]): void => {
    notes.set(passToken, list);
  },
};

/** The slot a visitor's file for one kind lives in on this page. */
export const entrySlot = (entryToken: string, kind: string) => `entry:${entryToken}:${kind}`;
