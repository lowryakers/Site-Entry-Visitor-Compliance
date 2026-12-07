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
