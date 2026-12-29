// The browser suites "receive" email from the API's outbox file:
// EMAIL_TRANSPORT=file appends each message whole, one JSON line each, to
// .e2e/outbox.jsonl. The API's log never holds an email's text or link
// (decision 0123), so a sign-in link is read from here, not from the log.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const OUTBOX = fileURLToPath(new URL('../.e2e/outbox.jsonl', import.meta.url));

interface SentEmail {
  to: string;
  subject: string;
  text: string;
}

function readOutbox(): string {
  try {
    return readFileSync(OUTBOX, 'utf8');
  } catch {
    return '';
  }
}

function emailsTo(address: string): SentEmail[] {
  return readOutbox()
    .split('\n')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as SentEmail];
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
