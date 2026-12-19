// What a chat alert may say (decision 0113): only the allowlisted fields of
// the host alert email's data, each service's escaping, and, for someone
// stopped, never why. Every service and both languages, so a service or a
// template change is covered without anyone extending this.
import { CHAT_SERVICES, type Language } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { alertMessage, CHAT_FIELDS, messageBody, messageLines } from '../../src/chat/message.ts';

const data = {
  organizationName: 'North Foods',
  locationName: 'Plant 1',
  hostName: 'Luz Ortega',
  visitorName: 'Rosa Diaz',
  company: 'Diaz Electric',
  visitorType: 'Contractor',
  at: '9:14 AM',
  notes: ['No certificate of insurance given.'],
  // Never on a host alert today; here to prove they could never leave.
  phone: '801 555 0199',
  email: 'rosa-private@example.com',
  answers: { illness: 'yes', work_area: 'ZQ-SECRET' },
  signature: 'data:image/svg+xml;base64,AAAA',
  reason: 'illness',
};
const LANGUAGES: Language[] = ['en', 'es'];

describe('the allowlist', () => {
  it('reads only the listed fields, whatever else the data holds', () => {
    for (const template of ['visitor_arrived', 'visitor_stopped'])
      for (const language of LANGUAGES) {
        const m = alertMessage(template, language, data);
        if (!m || m.kind === 'test') throw new Error('no message');
        expect(Object.keys(m.fields).sort()).toEqual([...CHAT_FIELDS].sort());
        for (const service of CHAT_SERVICES) {
          const body = messageBody(service, m);
          expect(body).not.toMatch(
            /801|555|0199|rosa-private|ZQ-SECRET|illness|svg|base64|North Foods/,
          );
        }
      }
  });

  it('builds nothing from any other template, or from data that is not there', () => {
    expect(alertMessage('login_link', 'en', data)).toBeNull();
    expect(alertMessage('visitor_arrived', 'en', {})).toBeNull();
  });

  it('says for someone stopped only that they could not sign in, in every service and language', () => {
    for (const language of LANGUAGES) {
      const m = alertMessage('visitor_stopped', language, data);
      if (!m) throw new Error('no message');
      for (const service of CHAT_SERVICES) {
        const lines = messageLines(service, m);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/Rosa Diaz \(Diaz Electric\)/);
        expect(lines[0]).not.toMatch(
          /insurance|certific|seguro|contractor|contratista|ill|enferm/i,
        );
      }
    }
  });
});

describe('escaping', () => {
  const hostile = {
    ...data,
    visitorName: '<!channel> *Bold* _it_ ~st~ `code` [x](https://evil.example.com) <users/all>',
    company: 'A&B @here line\nbreak',
  };
  for (const service of CHAT_SERVICES)
    it(`${service}: nothing typed becomes a link, a mention, formatting or a new line`, () => {
      const m = alertMessage('visitor_arrived', 'en', hostile);
      if (!m) throw new Error('no message');
      const [first] = messageLines(service, m);
      expect(first).not.toContain('evil.example.com');
      expect(first).not.toContain('@here');
      expect(first).not.toContain('\n');
      if (service === 'slack') {
        expect(first).toContain('&lt;!channel&gt;');
        expect(first).toContain('A&amp;B');
        expect(JSON.parse(messageBody(service, m))).toMatchObject({ mrkdwn: false });
      } else {
        expect(first).not.toMatch(/[<>*_`~]/);
        if (service === 'teams') expect(first).not.toContain('[x](');
      }
    });
});
