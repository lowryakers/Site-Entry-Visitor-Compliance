// Where emails actually go. Chosen by EMAIL_TRANSPORT:
//   log       writes the message to the server log. Development and staging
//             only: it is how a sign-in link is found before email is set up.
//   postmark  sends through Postmark's API.
//   memory    collects messages for tests.
import type { RenderedEmail } from './templates.ts';

export interface OutgoingEmail extends RenderedEmail {
  to: string;
}

export interface EmailTransport {
  send(email: OutgoingEmail): Promise<void>;
}

export function logTransport(log: { info: (obj: object, msg: string) => void }): EmailTransport {
  return {
    send: (email) => {
      log.info({ email }, 'email (EMAIL_TRANSPORT=log; not delivered)');
      return Promise.resolve();
    },
  };
}

export function postmarkTransport(options: { serverToken: string; from: string }): EmailTransport {
  return {
    async send(email) {
      const res = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-postmark-server-token': options.serverToken,
        },
        body: JSON.stringify({
          From: options.from,
          To: email.to,
          Subject: email.subject,
          TextBody: email.text,
          MessageStream: 'outbound',
        }),
      });
      if (!res.ok) throw new Error(`Postmark ${res.status}: ${(await res.text()).slice(0, 300)}`);
    },
  };
}

export class MemoryTransport implements EmailTransport {
  readonly sent: OutgoingEmail[] = [];
  send(email: OutgoingEmail): Promise<void> {
    this.sent.push(email);
    return Promise.resolve();
  }
}
