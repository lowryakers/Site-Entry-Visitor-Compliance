// The pieces that keep a slow bucket from slowing anything else (decision
// 0058): breaker, in-flight cap, timeouts, retries, keys and the settings check.
import { describe, expect, it } from 'vitest';
import { parseConfig, s3Settings, S3_NAMES, ServerConfig } from '../../src/config.ts';
import { StorageNotFound, StorageUnavailable } from '../../src/storage/errors.ts';
import { KEY_PATTERN, newObjectKey, orgOfKey } from '../../src/storage/keys.ts';
import { StorageMetrics } from '../../src/storage/metrics.ts';
import {
  CircuitBreaker,
  ConcurrencyCap,
  StorageTimeout,
  withRetry,
} from '../../src/storage/resilience.ts';

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe('circuit breaker', () => {
  const make = (c = clock()) => {
    const changes: string[] = [];
    const b = new CircuitBreaker({
      threshold: 5,
      windowMs: 30_000,
      openMs: 30_000,
      now: c.now,
      onChange: (from, to) => changes.push(`${from}->${to}`),
    });
    return { b, c, changes };
  };

  it('opens at the fifth failure within 30 s, not the fourth', () => {
    const { b, changes } = make();
    for (let i = 0; i < 4; i++) b.failure(b.admit().probe);
    expect(b.state).toBe('closed');
    b.failure(b.admit().probe);
    expect(b.state).toBe('open');
    expect(changes).toEqual(['closed->open']);
    expect(() => b.admit()).toThrow(StorageUnavailable);
  });

  it('forgets failures older than the window', () => {
    const { b, c } = make();
    for (let i = 0; i < 4; i++) b.failure(b.admit().probe);
    c.advance(30_001);
    b.failure(b.admit().probe);
    expect(b.state).toBe('closed');
  });

  it('after 30 s lets one probe through; a second caller still fails at once', () => {
    const { b, c } = make();
    for (let i = 0; i < 5; i++) b.failure(b.admit().probe);
    c.advance(29_999);
    expect(b.state).toBe('open');
    c.advance(1);
    expect(b.state).toBe('half-open');
    const first = b.admit();
    expect(first.probe).toBe(true);
    expect(() => b.admit()).toThrow(/breaker_open/);
  });

  it('closes when the probe succeeds, and opens again when it fails', () => {
    const { b, c, changes } = make();
    for (let i = 0; i < 5; i++) b.failure(b.admit().probe);
    c.advance(30_000);
    b.success(b.admit().probe);
    expect(b.state).toBe('closed');
    for (let i = 0; i < 5; i++) b.failure(b.admit().probe);
    c.advance(30_000);
    b.failure(b.admit().probe);
    expect(b.state).toBe('open');
    expect(changes).toEqual([
      'closed->open',
      'open->half-open',
      'half-open->closed',
      'closed->open',
      'open->half-open',
      'half-open->open',
    ]);
  });
});

describe('concurrency cap', () => {
  it('lets 8 calls in and fails the ninth at once, without queueing', () => {
    const cap = new ConcurrencyCap(8);
    const releases = Array.from({ length: 8 }, () => cap.acquire());
    const started = performance.now();
    expect(() => cap.acquire()).toThrow(/busy/);
    expect(performance.now() - started).toBeLessThan(5);
    releases[0]?.();
    expect(() => cap.acquire()).not.toThrow();
  });

  it('a release counts once, however often it is called', () => {
    const cap = new ConcurrencyCap(1);
    const release = cap.acquire();
    release();
    release();
    expect(cap.active).toBe(0);
  });
});

describe('retries and timeouts', () => {
  const opts = { baseMs: 1, capMs: 5, budgetMs: 1_000 };

  it('retries a failing idempotent call up to 3 attempts in all', async () => {
    let n = 0;
    await expect(
      withRetry(
        () => {
          n++;
          return Promise.reject(new Error('boom'));
        },
        { ...opts, attempts: 3 },
      ),
    ).rejects.toThrow('boom');
    expect(n).toBe(3);
  });

  it('never retries a call marked not safe to repeat', async () => {
    let n = 0;
    await expect(
      withRetry(
        () => {
          n++;
          return Promise.reject(new Error('boom'));
        },
        { ...opts, attempts: 1 },
      ),
    ).rejects.toThrow('boom');
    expect(n).toBe(1);
  });

  it('does not retry a missing object: that is an answer', async () => {
    let n = 0;
    await expect(
      withRetry(
        () => {
          n++;
          return Promise.reject(new StorageNotFound());
        },
        { ...opts, attempts: 3 },
      ),
    ).rejects.toBeInstanceOf(StorageNotFound);
    expect(n).toBe(1);
  });

  it('succeeds on a later attempt', async () => {
    let n = 0;
    expect(
      await withRetry(
        () => (++n < 3 ? Promise.reject(new Error('flaky')) : Promise.resolve('ok')),
        { ...opts, attempts: 3 },
      ),
    ).toBe('ok');
  });

  it('ends a hanging call at the budget, aborting it', async () => {
    let aborted = false;
    const started = performance.now();
    await expect(
      withRetry(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('aborted'));
            });
          }),
        { baseMs: 100, capMs: 1000, attempts: 3, budgetMs: 150 },
      ),
    ).rejects.toBeInstanceOf(StorageTimeout);
    const took = performance.now() - started;
    expect(took).toBeGreaterThanOrEqual(140);
    expect(took).toBeLessThan(400);
    expect(aborted).toBe(true);
  });

  it('keeps the whole call, waits included, inside the budget', async () => {
    const started = performance.now();
    await expect(
      withRetry(
        async () => {
          await new Promise((r) => setTimeout(r, 40));
          throw new Error('slow failure');
        },
        { baseMs: 100, capMs: 1000, attempts: 3, budgetMs: 200, random: () => 1 },
      ),
    ).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(260);
  });
});

describe('object keys', () => {
  const org = '0b0e7c1e-2f3a-4d5b-9c6d-7e8f9a0b1c2d';

  it('are <org id>/<random uuid v4>: no name, no email, no file name', () => {
    const key = newObjectKey(org);
    expect(key).toMatch(KEY_PATTERN);
    expect(key.startsWith(`${org}/`)).toBe(true);
    expect(key).not.toMatch(/@|\.|\s|[A-Z]/);
    expect(new Set(Array.from({ length: 50 }, () => newObjectKey(org))).size).toBe(50);
    expect(orgOfKey(key)).toBe(org);
  });

  it('refuses anything that is not an organization id', () => {
    expect(() => newObjectKey('jane@example.com')).toThrow();
    expect(orgOfKey('someone/else.pdf')).toBeNull();
  });
});

describe('metrics', () => {
  it('counts failures and works out p50 and p95 over five minutes', () => {
    const c = clock();
    const m = new StorageMetrics(c.now);
    for (let i = 1; i <= 100; i++) m.record(i, i % 10 === 0 ? 'error' : 'ok');
    m.record(9_000, 'timeout');
    const counts = m.counts();
    expect(counts.errors5m).toBe(11);
    expect(counts.p50Ms5m).toBe(51);
    expect(counts.p95Ms5m).toBe(96);
    c.advance(5 * 60_000 + 1);
    expect(m.counts()).toMatchObject({ errors5m: 0, calls5m: 0, timeout: 1 });
  });
});

describe('bucket settings', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  const all = {
    S3_ENDPOINT: 'https://storage.example.com',
    S3_BUCKET: 'entrisa-uploads',
    S3_ACCESS_KEY_ID: 'AKIDEXAMPLE',
    S3_SECRET_ACCESS_KEY: 'super-secret-value-123',
    S3_REGION: 'us-west-2',
  };

  it('none: files stay in Postgres', () => {
    expect(s3Settings(parseConfig(ServerConfig, base))).toBeNull();
  });

  it('all five: the bucket', () => {
    expect(s3Settings(parseConfig(ServerConfig, { ...base, ...all }))).toMatchObject({
      bucket: 'entrisa-uploads',
      forcePathStyle: false,
    });
  });

  it.each(S3_NAMES)('without %s refuses to start, naming it and no value', (name) => {
    const partial = Object.fromEntries(
      Object.entries({ ...base, ...all }).filter(([k]) => k !== name),
    );
    let message = '';
    try {
      parseConfig(ServerConfig, partial);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain(`Missing: ${name}`);
    for (const value of Object.values(all)) expect(message).not.toContain(value);
  });
});
