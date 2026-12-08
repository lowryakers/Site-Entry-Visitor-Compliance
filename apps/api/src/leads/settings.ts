// How lead follow-up is switched (decision 0023). Everything defaults to off,
// and nothing leaves the server until keys and flags are set.
import { randomBytes } from 'node:crypto';

export interface LeadsSettings {
  /** Master switch for capture, scheduling and sending (LEADS_ENABLED). */
  enabled: boolean;
  /** Show the optional mobile number and consent box at sign-up (LEADS_PHONE_CAPTURE). */
  phoneCapture: boolean;
  /** Personal data of a lead is deleted this many days after sign-up. */
  retentionDays: number;
  /**
   * Signs unsubscribe links (LEADS_SIGNING_SECRET). Without one, a random
   * secret for this process: fine for a dry run, where nothing is sent.
   */
  signingSecret: string;
  /** Turns on the inbound reply webhook (LEADS_INBOUND_SECRET). Null: the route answers 404. */
  inboundSecret: string | null;
  /** The one text after sign-up (LEADS_SMS_ENABLED). */
  smsEnabled: boolean;
  /** The SMS provider answers STOP and HELP itself (SMS_PROVIDER_HANDLES_KEYWORDS). */
  providerHandlesKeywords: boolean;
}

export const randomSecret = (): string => randomBytes(32).toString('hex');

export const LEADS_OFF: LeadsSettings = {
  enabled: false,
  phoneCapture: false,
  retentionDays: 365,
  signingSecret: randomSecret(),
  inboundSecret: null,
  smsEnabled: false,
  providerHandlesKeywords: false,
};
