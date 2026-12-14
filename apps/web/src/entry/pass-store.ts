// The phone keeps the pass for each site it signed in at, so scanning the same
// QR code again on the way out leads straight to "sign out".
const key = (entryToken: string) => `pass:${entryToken}`;

export const passStore = {
  get: (entryToken: string): string | null => localStorage.getItem(key(entryToken)),
  set: (entryToken: string, passToken: string) => {
    localStorage.setItem(key(entryToken), passToken);
  },
  clear: (entryToken: string) => {
    localStorage.removeItem(key(entryToken));
  },
};

export interface RememberedPerson {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
}

const PERSON_KEY = 'visitor';

/**
 * The visitor's own details, kept on their own phone after a successful sign-in
 * so the next visit starts filled in. Never used on a kiosk tablet; cleared by
 * "Not you?".
 */
export const rememberedPerson = {
  get: (): RememberedPerson | null => {
    try {
      const v = JSON.parse(
        localStorage.getItem(PERSON_KEY) ?? 'null',
      ) as Partial<RememberedPerson> | null;
      if (!v?.firstName || !v.lastName) return null;
      return {
        firstName: v.firstName,
        lastName: v.lastName,
        email: v.email ?? '',
        phone: v.phone ?? '',
        company: v.company ?? '',
      };
    } catch {
      return null;
    }
  },
  set: (p: RememberedPerson) => {
    const { firstName, lastName, email, phone, company } = p;
    localStorage.setItem(
      PERSON_KEY,
      JSON.stringify({ firstName, lastName, email, phone, company }),
    );
  },
  clear: () => {
    localStorage.removeItem(PERSON_KEY);
  },
};

const documentKey = (entryToken: string, kind: string) => `document:${entryToken}:${kind}`;

/**
 * The token for a document this phone uploaded at a site, so the next visit can
 * offer it instead of asking again. Never kept on a kiosk; cleared by "Not you?".
 */
export const rememberedDocument = {
  get: (entryToken: string, kind: string): string | null =>
    localStorage.getItem(documentKey(entryToken, kind)),
  set: (entryToken: string, kind: string, token: string) => {
    localStorage.setItem(documentKey(entryToken, kind), token);
  },
  clear: (entryToken: string, kind: string) => {
    localStorage.removeItem(documentKey(entryToken, kind));
  },
  clearAll: () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('document:')) localStorage.removeItem(k);
  },
};

const returningKey = (entryToken: string) => `returning:${entryToken}`;

/**
 * The returning token this phone was given at a site (decision 0035): with it,
 * and the visitor's own email, the site can skip agreements this phone already
 * signed. Kept per QR code; never on a kiosk; cleared by "Not you?".
 */
export const rememberedReturning = {
  get: (entryToken: string): string | null => localStorage.getItem(returningKey(entryToken)),
  set: (entryToken: string, token: string) => {
    localStorage.setItem(returningKey(entryToken), token);
  },
  clearAll: () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('returning:')) localStorage.removeItem(k);
  },
};

/** What the pass screen says was already signed, for this pass only. */
export interface CoveredNote {
  title: string;
  body: string;
  lang: string;
  signedOn: string;
}
const coveredKey = (passToken: string) => `covered:${passToken}`;
const bookedKey = (passToken: string) => `booked:${passToken}`;
const demoKey = (passToken: string) => `demo:${passToken}`;

/** A pass from the live demo (decision 0049): its page ends with the trial. */
export const demoPass = {
  get: (passToken: string): boolean => {
    try {
      return sessionStorage.getItem(demoKey(passToken)) === '1';
    } catch {
      return false;
    }
  },
  set: (passToken: string) => {
    try {
      sessionStorage.setItem(demoKey(passToken), '1');
    } catch {
      // Storage off: the pass simply has no ending.
    }
  },
};

/** The booking a visit was attached to (decision 0047), shown on its pass. */
export interface BookedNote {
  /** Only when the visitor gave the booking's link or code. */
  code: string | null;
  startsAt: string;
  /** The site's time zone. */
  timezone: string;
}
export const bookedNote = {
  get: (passToken: string): BookedNote | null => {
    try {
      const v = JSON.parse(sessionStorage.getItem(bookedKey(passToken)) ?? 'null') as unknown;
      return v && typeof v === 'object' ? (v as BookedNote) : null;
    } catch {
      return null;
    }
  },
  set: (passToken: string, booking: BookedNote | null) => {
    if (booking) sessionStorage.setItem(bookedKey(passToken), JSON.stringify(booking));
  },
};
export const coveredNotes = {
  get: (passToken: string): CoveredNote[] => {
    try {
      const v = JSON.parse(sessionStorage.getItem(coveredKey(passToken)) ?? '[]') as unknown;
      return Array.isArray(v) ? (v as CoveredNote[]) : [];
    } catch {
      return [];
    }
  },
  set: (passToken: string, notes: CoveredNote[]) => {
    if (notes.length) sessionStorage.setItem(coveredKey(passToken), JSON.stringify(notes));
  },
};

/** What a visitor chose at a site last time, for "Welcome back" (decision 0075). */
export interface RememberedVisit {
  visitorTypeId: string;
  /** From the site's host list; checked against today's list before use. */
  hostId: string;
  /** Typed, where the site has no list. */
  hostName: string;
}
const visitKey = (entryToken: string) => `last-visit:${entryToken}`;

/**
 * The visitor type and host of this phone's last sign-in at a QR code, so the
 * next visit can ask "Same company and host as last time?". Never the answers
 * to the site's questions (decision 0021): those are asked fresh every visit.
 * Never kept on a kiosk; cleared by "Not you?".
 */
export const rememberedVisit = {
  get: (entryToken: string): RememberedVisit | null => {
    try {
      const v = JSON.parse(
        localStorage.getItem(visitKey(entryToken)) ?? 'null',
      ) as Partial<RememberedVisit> | null;
      if (!v?.visitorTypeId) return null;
      return {
        visitorTypeId: v.visitorTypeId,
        hostId: typeof v.hostId === 'string' ? v.hostId : '',
        hostName: typeof v.hostName === 'string' ? v.hostName : '',
      };
    } catch {
      return null;
    }
  },
  set: (entryToken: string, v: RememberedVisit) => {
    // Exactly these three fields, whatever else the caller's object holds.
    const { visitorTypeId, hostId, hostName } = v;
    localStorage.setItem(visitKey(entryToken), JSON.stringify({ visitorTypeId, hostId, hostName }));
  },
  clearAll: () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('last-visit:')) localStorage.removeItem(k);
  },
};
