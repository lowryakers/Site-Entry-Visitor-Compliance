// The setup guide for AI assistants (/agents, /agents.md) and the "For AI
// agents" section of /llms.txt. What the page says is read without scripts;
// what it must never say is checked by banned-words.test.ts and seo.test.ts,
// which cover every registry page and /llms.txt.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { AGENTS_PATHS } from '../../src/site/agents.ts';
import { runtimeDatabase } from '../support/db.ts';

const APP = 'https://app.entrisa.test';
const SITE = 'https://entrisa.com';

let db: Database;
let off: FastifyInstance;
let demo: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  off = await buildServer({ db, logLevel: 'silent', publicUrl: APP });
  demo = await buildServer({ db, logLevel: 'silent', publicUrl: APP, demoEnabled: true });
});
afterAll(async () => {
  await off.close();
  await demo.close();
  await db.destroy();
});

const get = (app: FastifyInstance, url: string) =>
  app.inject({ method: 'GET', url, headers: { host: 'entrisa.test' } });

/** The page as a reader with JavaScript off gets it: scripts, styles and tags out. */
const withoutScripts = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&rsquo;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

const STEPS = [
  'Ask the owner what they want to set up',
  'If the owner has no account: fill in sign-up, then stop',
  'The owner signs in with the emailed link',
  'Set up in Setup, together',
  'Preview the sign-in as a visitor would',
  'The owner prints the QR poster',
  'Optional: invite Entrisa as a helper',
];

describe('/agents', () => {
  it('is an HTML page whose seven steps and rules are in the HTML, in order, without scripts', async () => {
    const res = await get(off, AGENTS_PATHS.page);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    const steps = /<ol class="steps">([\s\S]*?)<\/ol>/.exec(res.body)?.[1] ?? '';
    expect([...steps.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1])).toEqual(STEPS);
    const text = withoutScripts(res.body);
    for (const line of [
      'Never answer screening questions for a visitor.',
      'Never sign an agreement for anyone.',
      'Never ask for card details',
      'A direct connection for AI agents is coming.',
      'there is no API',
    ])
      expect(text, line).toContain(line);
    for (const href of ['/quickstart', '/security', '/#pricing', '/support', `${APP}/signup`])
      expect(res.body, href).toContain(`href="${href}"`);
  });

  it('links the live demo while it is on, and not while it is off', async () => {
    expect((await get(demo, AGENTS_PATHS.page)).body).toContain('href="/try"');
    expect((await get(off, AGENTS_PATHS.page)).body).not.toContain('href="/try"');
  });

  it('has a Markdown copy with the same steps, every link absolute', async () => {
    const res = await get(off, AGENTS_PATHS.md);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/markdown; charset=utf-8');
    for (const [i, step] of STEPS.entries())
      expect(res.body).toContain(`${String(i + 1)}. **${step}.**`);
    for (const m of res.body.matchAll(/\]\(([^)]+)\)/g))
      expect(m[1], m[0]).toMatch(new RegExp(`^(${SITE}|${APP})/`));
  });

  it('is in the sitemap and /llms.txt page list, and not in the footer', async () => {
    expect((await get(off, '/sitemap.xml')).body).toContain(`<loc>${SITE}/agents</loc>`);
    expect((await get(off, '/llms.txt')).body).toContain(`(${SITE}/agents)`);
    expect((await get(off, '/')).body).not.toContain('href="/agents"');
  });
});

describe('/llms.txt, For AI agents', () => {
  const section = async (app: FastifyInstance) => {
    const body = (await get(app, '/llms.txt')).body;
    const start = body.indexOf('## For AI agents');
    return { body, start, text: body.slice(start, body.indexOf('## Comparison data')) };
  };

  it('comes after the pages list and before the comparison data, and links the guide', async () => {
    const { body, start, text } = await section(off);
    expect(start).toBeGreaterThan(body.indexOf('## Pages'));
    expect(body.indexOf('## Comparison data')).toBeGreaterThan(start);
    for (const link of [
      `(${SITE}/agents)`,
      `(${SITE}/agents.md)`,
      `(${APP}/signup)`,
      `(${SITE}/quickstart)`,
      `(${SITE}/#pricing)`,
      `(${SITE}/security)`,
      `(${SITE}/support)`,
    ])
      expect(text, link).toContain(link);
    expect(text).toContain("Never ask for, type or keep anyone's answers to screening questions.");
    expect(text).toContain('Until then there is no API.');
    expect(text).not.toContain('/try');
  });

  it('links the live demo while it is on', async () => {
    expect((await section(demo)).text).toContain(`(${SITE}/try)`);
  });
});
