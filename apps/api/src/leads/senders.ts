// Where a lead touch goes. Email goes through the follow-up transport only
// (src/leads/email-transport.ts), never the transactional one.
import { channelOf, type EmailKey } from './rules.ts';
import { firstNameOf, renderLeadEmail } from './copy.ts';
import type { LeadEmailTransport } from './email-transport.ts';
import type { LeadSender } from './scheduler.ts';
import { renderSms } from './sms/copy.ts';
import type { SmsProvider } from './sms/provider.ts';
import { unsubscribeToken } from './unsubscribe.ts';

export interface LeadSenderOptions {
  email: LeadEmailTransport;
  /** The one text. Absent: a text is never sent. */
  sms?: SmsProvider;
  /** The app's address (PUBLIC_URL): links in the copy point here. */
  publicUrl: string;
  signingSecret: string;
}

/** The variables the copy uses, from routes the app already has. */
export function copyVarsFor(
  lead: { name: string; company: string; email: string },
  publicUrl: string,
  signingSecret: string,
) {
  const app = publicUrl.replace(/\/+$/, '');
  return {
    first: firstNameOf(lead.name),
    org: lead.company,
    login_url: `${app}/login`,
    // The first screen after sign-in carries the trial step (decision 0012).
    setup_url: `${app}/app`,
    qr_url: `${app}/app/qr`,
    billing_url: `${app}/app/billing`,
    unsubscribe_url: `${app}/leads/unsubscribe/${unsubscribeToken(signingSecret, lead.email)}`,
  };
}

export function leadSender(options: LeadSenderOptions): LeadSender {
  return {
    async send(lead, key) {
      const language = lead.language === 'es' ? 'es' : 'en';
      if (channelOf(key) === 'sms') {
        if (!options.sms || !lead.phone_e164) throw new Error('no text provider or number');
        await options.sms.send({
          to: lead.phone_e164,
          body: renderSms(language, firstNameOf(lead.name), lead.company),
          idempotencyKey: `${lead.id}:${key}`,
        });
        return { dryRun: options.sms.dryRun };
      }
      const vars = copyVarsFor(lead, options.publicUrl, options.signingSecret);
      const email = renderLeadEmail(key as EmailKey, language, vars);
      await options.email.send({ to: lead.email, ...email, unsubscribeUrl: vars.unsubscribe_url });
      return { dryRun: options.email.dryRun };
    },
  };
}
