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
