// A site's locations, and adding one (decision 0093): staff screens only, so
// none of it is in the visitor's initial JavaScript.
import type { AddLocationRequest, LocationAdded, LocationInfo, LocationPreview } from '@app/shared';
import { call } from '../api.ts';

export const locationsApi = {
  list: () => call<LocationInfo[]>('GET', '/api/locations'),
  preview: () => call<LocationPreview>('GET', '/api/locations/preview'),
  add: (request: AddLocationRequest) => call<LocationAdded>('POST', '/api/locations', request),
};
