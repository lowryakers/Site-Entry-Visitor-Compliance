// How lead follow-up is switched (decision 0023). Everything defaults to off,
// and nothing leaves the server until keys and flags are set.

export interface LeadsSettings {
  /** Master switch for capture, scheduling and sending (LEADS_ENABLED). */
  enabled: boolean;
  /** Show the optional mobile number and consent box at sign-up (LEADS_PHONE_CAPTURE). */
  phoneCapture: boolean;
  /** Personal data of a lead is deleted this many days after sign-up. */
  retentionDays: number;
}

export const LEADS_OFF: LeadsSettings = {
  enabled: false,
  phoneCapture: false,
  retentionDays: 365,
};
