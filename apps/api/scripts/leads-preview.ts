// Prints every follow-up email and the one text, in English and Spanish, for
// a sample lead, exactly as they would be sent (decision 0023). Needs no
// database and sends nothing.
//   pnpm --filter @app/api leads:preview
import { LANGUAGES } from '@app/shared/locale';
import { EMAILS, renderLeadEmail } from '../src/leads/copy.ts';
import type { EmailKey } from '../src/leads/rules.ts';
import { copyVarsFor } from '../src/leads/senders.ts';
import { renderSms, segmentsOf } from '../src/leads/sms/copy.ts';

const sample = { name: 'Ana Ruiz', company: 'Ruiz Cold Storage', email: 'ana@example.com' };
const publicUrl = process.env.PUBLIC_URL ?? 'https://app.entrisa.com';
// A preview-only secret: the unsubscribe links below are examples, not live.
const vars = copyVarsFor(sample, publicUrl, 'preview-only-signing-secret');
const rule = '─'.repeat(72);

for (const key of Object.keys(EMAILS) as EmailKey[]) {
  for (const language of LANGUAGES) {
    const email = renderLeadEmail(key, language, vars);
    console.log(
      `${rule}\n${key} · email · ${language}\nSubject: ${email.subject}\n\n${email.text}`,
    );
  }
}
for (const language of LANGUAGES) {
  const text = renderSms(language, sample.name.split(' ')[0] ?? sample.name, sample.company);
  console.log(
    `${rule}\nV1-SMS1 · text · ${language} · ${String(text.length)} characters, ${String(segmentsOf(text))} segment(s)\n\n${text}\n`,
  );
}
