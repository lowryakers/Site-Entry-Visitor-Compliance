// What the invite page (decision 0088) leaves on the visitor's phone for the
// gate: the invite's link token, the visitor type and host it is for, its
// day, and the token of each certificate added. Never an answer to a
// screening question: the invite asks none. Read by "Welcome back"; written by
// the invite page. Cleared by "Not you?" and once the invite is used or ends.
import { INVITE_DAYS_AFTER } from '@app/shared/locale';

export interface HeldInvite {
  token: string;
  visitorTypeId: string;
  hostId: string;
  hostName: string;
  /** The day it is for (YYYY-MM-DD); it ends the day after. */
  visitOn: string;
  /** Certificates added on the invite page, by kind. */
  documents: Record<string, string>;
  /** The site's safety video watched on the invite page: its id (decision 0089). */
  videoWatched?: string | undefined;
}

const KEY = 'invite';
const localDay = () => new Intl.DateTimeFormat('en-CA').format(new Date());
const dayAfter = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const heldInvite = {
  /** The invite this phone holds, unless it ended by its own date. */
  get: (): HeldInvite | null => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<HeldInvite> | null;
      if (!v?.token || !v.visitorTypeId || !v.visitOn) return null;
      if (dayAfter(v.visitOn, INVITE_DAYS_AFTER) < localDay()) {
        localStorage.removeItem(KEY);
        return null;
      }
      return {
        token: v.token,
        visitorTypeId: v.visitorTypeId,
        hostId: typeof v.hostId === 'string' ? v.hostId : '',
        hostName: typeof v.hostName === 'string' ? v.hostName : '',
        visitOn: v.visitOn,
        documents: v.documents && typeof v.documents === 'object' ? v.documents : {},
        ...(typeof v.videoWatched === 'string' ? { videoWatched: v.videoWatched } : {}),
      };
    } catch {
      return null;
    }
  },
  set: (v: HeldInvite) => {
    const { token, visitorTypeId, hostId, hostName, visitOn, documents, videoWatched } = v;
    localStorage.setItem(
      KEY,
      JSON.stringify({ token, visitorTypeId, hostId, hostName, visitOn, documents, videoWatched }),
    );
  },
  clear: () => {
    localStorage.removeItem(KEY);
  },
};
