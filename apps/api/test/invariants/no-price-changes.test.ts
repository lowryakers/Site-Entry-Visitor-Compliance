// INVARIANT: the app never changes what an existing subscriber pays (decision
// 0067). A site that subscribed at $39 or $390 keeps that price until it
// cancels, so no code path may update a subscription's price or items, update
// or create a price, or create a subscription outside Checkout. The
// subscription writes are "Keep my plan", which may touch only the scheduled
// cancellation, and the 60-day refund's immediate cancellation (decision
// 0080), which ends the subscription without proration or a final invoice.
import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { cancelNowWith } from '../../src/billing/guarantee-stripe.ts';
import { resumeParams, resumeWith } from '../../src/billing/provider.ts';

const SRC = new URL('../../src/', import.meta.url);

async function sources(): Promise<{ file: string; code: string }[]> {
  const files = (await readdir(SRC, { recursive: true })).filter((f) => f.endsWith('.ts'));
  return Promise.all(
    files.map(async (file) => ({
      file,
      // Comments may name what is forbidden; code may not.
      code: (await readFile(new URL(file, SRC), 'utf8'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, ''),
    })),
  );
}

describe('no code changes what an existing subscriber pays', () => {
  it('never updates or creates a price, a subscription item, or a subscription outside Checkout', async () => {
    const forbidden = [
      /\bprices\s*\.\s*(update|create|del)\b/,
      /\bsubscriptionItems\b/,
      /\bsubscriptions\s*\.\s*(create|migrate|del)\b/,
      /\bsubscriptionSchedules\b/,
      /\binvoiceItems\b/,
    ];
    for (const { file, code } of await sources())
      for (const pattern of forbidden)
        expect(code, `${file}: ${pattern.source}`).not.toMatch(pattern);
  });

  it('calls subscriptions.update in one place only: "Keep my plan", with the params resumeParams builds', async () => {
    const calls = (await sources()).flatMap(({ file, code }) =>
      [...code.matchAll(/\bsubscriptions\s*\.\s*update\s*\(([^)]*)\)/g)].map((m) => ({
        file,
        args: m[1]?.replace(/\s+/g, ' ').trim(),
      })),
    );
    expect(calls).toEqual([{ file: 'billing/provider.ts', args: 'subscriptionId, params' }]);
    const provider = (await sources()).find((s) => s.file === 'billing/provider.ts')?.code ?? '';
    expect(provider).toMatch(/const params = resumeParams\(sub\);/);
  });

  it('calls subscriptions.cancel in one place only: the 60-day refund, with no proration and no final invoice', async () => {
    const calls = (await sources()).flatMap(({ file, code }) =>
      [...code.matchAll(/\bsubscriptions\s*\.\s*cancel\s*\(([^)]*)\)/g)].map((m) => ({
        file,
        args: m[1]?.replace(/\s+/g, ' ').trim(),
      })),
    );
    expect(calls).toEqual([
      {
        file: 'billing/guarantee-stripe.ts',
        args: 'subscriptionId, { prorate: false, invoice_now: false }',
      },
    ]);
    // Through cancelNowWith: one that has already ended is not cancelled again.
    for (const status of ['active', 'past_due', 'canceled', 'incomplete_expired']) {
      const cancels: object[] = [];
      await cancelNowWith(
        {
          subscriptions: {
            retrieve: () => Promise.resolve({ status }),
            cancel: (_id, p) => {
              cancels.push(p);
              return Promise.resolve({ status: 'canceled' });
            },
          },
        },
        'sub_grandfathered',
      );
      expect(cancels, status).toEqual(
        ['canceled', 'incomplete_expired'].includes(status)
          ? []
          : [{ prorate: false, invoice_now: false }],
      );
    }
  });

  it('"Keep my plan" can write only the scheduled cancellation, never a price, item, plan or quantity', async () => {
    const written = new Set<string>();
    for (const cancel_at_period_end of [true, false])
      for (const cancel_at of [null, 1_800_000_000]) {
        const params = resumeParams({ cancel_at_period_end, cancel_at });
        for (const key of Object.keys(params ?? {})) written.add(key);
        // Through resumeWith, against a stand-in that records every write.
        const updates: object[] = [];
        await resumeWith(
          {
            retrieve: () => Promise.resolve({ status: 'active', cancel_at_period_end, cancel_at }),
            update: (_id, p) => {
              updates.push(p);
              return Promise.resolve({});
            },
          },
          'sub_grandfathered',
        );
        for (const p of updates) for (const key of Object.keys(p)) written.add(key);
      }
    expect([...written].sort()).toEqual(['cancel_at', 'cancel_at_period_end']);
  });
});
