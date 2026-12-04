import { DEFAULT_PUBLIC_URL } from '../../src/server.ts';

/** The Origin header a browser on our own site sends with every change request. */
export const ORIGIN = new URL(DEFAULT_PUBLIC_URL).origin;
export const fromOurSite = { origin: ORIGIN } as const;
