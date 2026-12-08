// How a site is named at the top of a visitor's screens.
import type { EntryConfig } from '@app/shared';

/** "Acme Foods · Plant 2", or just the name once when sign-up pre-filled the location with it. */
export function siteLabel(site: Pick<EntryConfig['site'], 'organizationName' | 'locationName'>) {
  const { organizationName, locationName } = site;
  return organizationName.trim().toLowerCase() === locationName.trim().toLowerCase()
    ? organizationName
    : `${organizationName} · ${locationName}`;
}
