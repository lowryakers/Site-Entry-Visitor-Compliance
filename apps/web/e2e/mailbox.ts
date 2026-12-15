// The browser suites "receive" email the way staging does before a real email
// provider is configured: EMAIL_TRANSPORT=log writes each message to the API's
// log, and the e2e API's log goes to this file. Reading it exercises the same
// path a person uses to find a sign-in link on staging.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const API_LOG = fileURLToPath(new URL('../.e2e/api.log', import.meta.url));

interface LoggedEmail {
  to: string;
  subject: string;
  text: string;
}

function readLog(): string {
  try {
    return readFileSync(API_LOG, 'utf8');
  } catch {
    return '';
  }
}

function emailsTo(address: string): LoggedEmail[] {
  return readLog()
    .split('\n')
    .flatMap((line) => {
      try {
        const entry = JSON.parse(line) as { email?: LoggedEmail };
        return entry.email ? [entry.email] : [];
      } catch {
        return [];
      }
    })
    .filter((e) => e.to === address);
}

/** The path of the newest sign-in link emailed to this address, waiting briefly for it to be sent. */
export async function latestLinkTo(address: string, after = 0): Promise<string> {
  for (let waited = 0; waited < 10_000; waited += 200) {
    const mail = emailsTo(address);
    const link =
      mail.length > after
        ? mail.at(-1)?.text.match(/https?:\/\/\S+\/auth\/[A-Za-z0-9_-]+/)?.[0]
        : undefined;
    if (link) return new URL(link).pathname;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no sign-in link emailed to ${address}`);
}

/** The path of the newest invite link (decision 0088) emailed to this address. */
export async function latestInviteTo(address: string): Promise<string> {
  for (let waited = 0; waited < 10_000; waited += 200) {
    const link = emailsTo(address)
      .at(-1)
      ?.text.match(/https?:\/\/\S+\/i\/[A-Za-z0-9_-]+/)?.[0];
    if (link) return new URL(link).pathname;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no invite link emailed to ${address}`);
}

export const emailCount = (address: string) => emailsTo(address).length;

/** The text of every email sent to this address so far, oldest first. */
export const textsTo = (address: string): string[] => emailsTo(address).map((e) => e.text);

/** The subject of every email sent to this address so far, oldest first. */
export const subjectsTo = (address: string): string[] => emailsTo(address).map((e) => e.subject);
