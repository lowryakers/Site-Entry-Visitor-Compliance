// Setup, Refer a plant (decision 0098): staff screens only, so none of it is in
// the visitor's initial JavaScript.
import type { ReferralSection } from '@app/shared';
import { call } from '../api.ts';

export const referralsApi = {
  section: () => call<ReferralSection>('GET', '/api/staff/referrals'),
};
