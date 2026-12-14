// Staff emails (decision 0081): staff screens only, so none of it is in the
// visitor's initial JavaScript.
import type { StaffEmailSettings, StaffEmailSettingsUpdate } from '@app/shared';
import { call } from '../api.ts';

export const staffEmailsApi = {
  settings: () => call<StaffEmailSettings>('GET', '/api/staff/email-settings'),
  save: (update: StaffEmailSettingsUpdate) =>
    call<StaffEmailSettings>('PUT', '/api/staff/email-settings', update),
};
