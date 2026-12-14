// The check-in load test (decision 0058): does sending files to the bucket, or
// a bucket that stalls, slow down check-in? Same machine, same seed, the real
// pool size (10), NODE_ENV=production, a local MinIO.
//
//   node scripts/loadtest-checkin.ts --scenario C [--tree <checkout>] [--duration 60]
//        [--connections 50] [--minio-pid <pid>] [--s3-endpoint http://127.0.0.1:9000]
//
// Scenarios: A (main, no uploads), B (main, plus 10 concurrent sign-ins each
// carrying an inline 8 MB document), C (this branch, no uploads), D (this
// branch, plus 10 concurrent 8 MB PUTs straight to MinIO the whole time), E
// (this branch, plus 10 concurrent sign-ins naming uploads while MinIO is
// stalled with SIGSTOP). --tree points at the checkout whose server is tested
// (a worktree of main for A and B); the client and the measuring are this
// file's. The server runs in this process, so the event-loop delay, the pool
// and the memory measured are the API's own; autocannon runs in a child
// process so it does not load the server's event loop.
//
// Prints one JSON line of results. Needs Postgres (an admin URL in
// LOADTEST_DATABASE_ADMIN_URL or the test default) and, for D and E, MinIO.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import autocannon from 'autocannon';
import type * as ProvisionModule from '../src/db/provision.ts';
import type * as MigrateModule from '../src/db/migrate.ts';
import type * as SetupModule from '../src/domain/setup.ts';
import type * as CatalogModule from '../src/packs/catalog.ts';
import type * as ServerModule from '../src/server.ts';
import type * as SignInModule from '../test/support/sign-in.ts';
import type * as StorageModule from '../src/storage/index.ts';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

const args = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};

// ── The client (a child process) ─────────────────────────────────────────────
interface ClientPlan {
  url: string;
  entryToken: string;
  origin: string;
  duration: number;
  connections: number;
  body: Record<string, unknown>;
  /** B: inline 8 MB sign-ins beside the check-ins. */
  inlineDocs?: { connections: number; base64: string; expiresOn: string };
  /** D: PUTs of 8 MB straight to the bucket beside the check-ins. */
  bucketPuts?: { connections: number; size: number; sink?: boolean };
  /** E: sign-ins naming these uploads beside the check-ins. */
  namedUploads?: { connections: number; ids: string[]; rate: number };
}

/** Exact percentiles from every response time (autocannon reports p97.5, not p95). */
const quantile = (sorted: number[], q: number) =>
  sorted.length ? (sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0) : 0;

/** Runs autocannon, keeping every response time. */
function cannon(opts: autocannon.Options): Promise<{ r: autocannon.Result; times: number[] }> {
  const times: number[] = [];
  return new Promise((resolveRun, rejectRun) => {
    const instance = autocannon(opts, (err, r) => {
      if (err) rejectRun(err instanceof Error ? err : new Error(String(err)));
      else resolveRun({ r, times });
    });
    instance.on('response', (_client, _status, _bytes, ms: number) => {
      times.push(ms);
    });
  });
}

const pct = (r: autocannon.Result, times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    requests: r.requests.total,
    rps: Math.round(r.requests.average * 10) / 10,
    p50: Math.round(quantile(sorted, 0.5)),
    p95: Math.round(quantile(sorted, 0.95)),
    p99: Math.round(quantile(sorted, 0.99)),
    errors: r.errors + r.timeouts + r.non2xx,
    non2xx: r.non2xx,
    timeouts: r.timeouts,
  };
};

async function runClient(plan: ClientPlan) {
  let n = 0;
  const ip = () => `10.${String((++n >> 16) & 255)}.${String((n >> 8) & 255)}.${String(n & 255)}`;
  const signIn = (extra: Record<string, unknown> = {}) => ({
    method: 'POST' as const,
    path: `/api/entry/${plan.entryToken}/visits`,
    headers: { 'content-type': 'application/json', origin: plan.origin },
    setupRequest: (req: autocannon.Request) => {
      const id = randomUUID().slice(0, 8);
      const body = {
        ...plan.body,
        person: { firstName: 'Load', lastName: `T${id}`, email: `load-${id}@example.com` },
        ...extra,
      };
      return { ...req, body: JSON.stringify(body), headers: { ...req.headers, 'x-real-ip': ip() } };
    },
  });
  const checkins = cannon({
    url: plan.url,
    connections: plan.connections,
    duration: plan.duration,
    requests: [signIn()],
  });
  const side: Promise<unknown>[] = [];
  if (plan.inlineDocs) {
    const docs = plan.inlineDocs;
    const run = cannon({
      url: plan.url,
      connections: docs.connections,
      duration: plan.duration,
      requests: [
        signIn({
          documents: [{ kind: 'insurance', expiresOn: docs.expiresOn, data: docs.base64 }],
        }),
      ],
    });
    side.push(run);
  }
  if (plan.namedUploads) {
    const pool = [...plan.namedUploads.ids];
    const run = cannon({
      url: plan.url,
      connections: plan.namedUploads.connections,
      // 5 a second in all: enough to keep the stalled check busy, within the ids issued.
      overallRate: plan.namedUploads.rate,
      duration: plan.duration,
      requests: [
        {
          ...signIn(),
          setupRequest: (req: autocannon.Request) => {
            const base = signIn().setupRequest(req);
            const body = JSON.parse(base.body) as Record<string, unknown>;
            body.documents = [{ kind: 'insurance', uploadId: pool.pop() ?? randomUUID() }];
            return { ...base, body: JSON.stringify(body) };
          },
        },
      ],
    });
    side.push(run);
  }
  let puts = { done: 0, failed: 0, ms: [] as number[] };
  if (plan.bucketPuts) {
    const file = Buffer.alloc(plan.bucketPuts.size, 0x41);
    file.write('%PDF-1.7\n');
    const sha = createHash('sha256').update(file).digest('hex');
    const until = Date.now() + plan.duration * 1000;
    // D2: the same PUTs to a server that only reads and discards them, so the
    // API's own share is measured without a bucket on the same machine.
    let sinkUrl: string | null = null;
    if (plan.bucketPuts.sink) {
      const { createServer } = await import('node:http');
      const sink = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          res.writeHead(200);
          res.end();
        });
      });
      await new Promise<void>((r) => sink.listen(0, '127.0.0.1', r));
      const address = sink.address();
      sinkUrl = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}/sink`;
      sink.unref();
    }
    const worker = async () => {
      while (Date.now() < until) {
        const started = performance.now();
        try {
          const t = await fetch(`${plan.url}/api/entry/${plan.entryToken}/uploads`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: plan.origin, 'x-real-ip': ip() },
            body: JSON.stringify({
              kind: 'insurance',
              expiresOn: '2030-01-01',
              contentType: 'application/pdf',
              size: file.length,
              sha256: sha,
            }),
          });
          const ticket = (await t.json()) as { url: string; headers: Record<string, string> };
          const r = await fetch(sinkUrl ?? ticket.url, {
            method: 'PUT',
            body: file,
            headers: ticket.headers,
          });
          if (r.ok) puts.done++;
          else puts.failed++;
        } catch {
          puts.failed++;
        }
        puts.ms.push(performance.now() - started);
      }
    };
    side.push(Promise.all(Array.from({ length: plan.bucketPuts.connections }, worker)));
  }
  const [main, ...rest] = await Promise.all([checkins, ...side]);
  const sideResult = rest[0] as { r: autocannon.Result; times: number[] } | undefined;
  puts.ms.sort((a, b) => a - b);
  const result = {
    checkins: pct(main.r, main.times),
    side:
      sideResult && typeof sideResult === 'object' && 'r' in sideResult
        ? pct(sideResult.r, sideResult.times)
        : plan.bucketPuts
          ? {
              puts: puts.done,
              failed: puts.failed,
              p50: Math.round(puts.ms[Math.floor(puts.ms.length * 0.5)] ?? 0),
              p95: Math.round(puts.ms[Math.floor(puts.ms.length * 0.95)] ?? 0),
            }
          : null,
  };
  puts = { done: 0, failed: 0, ms: [] };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

// ── The server and the measuring ─────────────────────────────────────────────
async function runServer() {
  const scenario = arg('scenario', 'C').toUpperCase();
  const tree = resolve(arg('tree', resolve(fileURLToPath(import.meta.url), '../../../..')));
  const api = (p: string) => pathToFileURL(resolve(tree, 'apps/api', p)).href;
  const duration = Number(arg('duration', '60'));
  const connections = Number(arg('connections', '50'));
  const s3Endpoint = arg('s3-endpoint', 'http://127.0.0.1:9000');
  const minioPid = Number(arg('minio-pid', '0'));
  const port = Number(arg('port', '3200'));
  const admin =
    process.env.LOADTEST_DATABASE_ADMIN_URL ??
    'postgres://postgres:postgres@localhost:5432/postgres';
  const host = new URL(admin).host;
  const database = 'site_entry_load';
  const ownerUrl = `postgres://se_load_owner:load_owner_password@${host}/${database}`;
  const runtimeUrl = `postgres://se_load_api:load_api_password@${host}/${database}`;

  const { provision } = (await import(api('src/db/provision.ts'))) as typeof ProvisionModule;
  const { migrate } = (await import(api('src/db/migrate.ts'))) as typeof MigrateModule;
  const { createCustomer } = (await import(api('src/domain/setup.ts'))) as typeof SetupModule;
  const { loadPacks } = (await import(api('src/packs/catalog.ts'))) as typeof CatalogModule;
  const { buildServer } = (await import(api('src/server.ts'))) as typeof ServerModule;
  const { validSignIn, typeByKey } = (await import(
    api('test/support/sign-in.ts')
  )) as typeof SignInModule;

  // The same seed every run: a fresh database, one site on the starter pack.
  await provision({ adminUrl: admin, ownerUrl, runtimeUrl, recreate: true });
  await migrate(ownerUrl);
  const pool = new pg.Pool({ connectionString: runtimeUrl, max: 10 }); // the API's pool size
  const db = new Kysely<never>({ dialect: new PostgresDialect({ pool }) });
  const packs = loadPacks(resolve(tree, 'packs'));
  const starter = packs.get('starter');
  if (!starter) throw new Error('no starter pack');
  const site = await createCustomer(db as never, {
    organizationName: 'Load Test Co',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack: starter,
  });

  let storage: unknown = undefined;
  if (scenario === 'D' || scenario === 'E') {
    const { createStorage } = (await import(api('src/storage/index.ts'))) as typeof StorageModule;
    const { S3Client, CreateBucketCommand } = await import('@aws-sdk/client-s3');
    const settings = {
      endpoint: s3Endpoint,
      bucket: 'entrisa-load',
      region: 'us-west-2',
      accessKeyId: process.env.LOADTEST_S3_KEY ?? 'minioadmin',
      secretAccessKey: process.env.LOADTEST_S3_SECRET ?? 'minioadmin-local-only',
      forcePathStyle: true,
    };
    const c = new S3Client({
      endpoint: settings.endpoint,
      region: settings.region,
      forcePathStyle: true,
      credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey },
    });
    await c.send(new CreateBucketCommand({ Bucket: settings.bucket })).catch(() => undefined);
    storage = createStorage(settings, { info: () => undefined, warn: () => undefined });
  }

  const publicUrl = 'http://localhost:5173';
  const app = await buildServer({
    db: db as never,
    logLevel: 'error',
    trustProxy: true,
    publicUrl,
    documentsMaxPerDay: 100_000,
    ...(storage ? { storage: storage as never } : {}),
  });
  await app.listen({ host: '127.0.0.1', port });
  const url = `http://127.0.0.1:${String(port)}`;

  const config = (await (await fetch(`${url}/api/entry/${site.entryToken}`)).json()) as Parameters<
    typeof typeByKey
  >[0];
  const body = validSignIn(typeByKey(config, 'contractor'), 'en') as unknown as Record<
    string,
    unknown
  >;

  const plan: ClientPlan = {
    url,
    entryToken: site.entryToken,
    origin: publicUrl,
    duration,
    connections,
    body,
  };
  if (scenario === 'B') {
    const eight = Buffer.alloc(8 * 1024 * 1024, 0x41);
    eight.write('%PDF-1.7\n');
    plan.inlineDocs = {
      connections: 10,
      base64: eight.toString('base64'),
      expiresOn: '2030-01-01',
    };
  }
  if (scenario === 'D')
    plan.bucketPuts = { connections: 10, size: 8 * 1024 * 1024, sink: args.includes('--put-sink') };
  if (scenario === 'E') {
    // Uploads issued and sent while the bucket is up; the run then names them
    // with the bucket stalled, so each sign-in's check meets the stall.
    const file = Buffer.alloc(50_000, 0x41);
    file.write('%PDF-1.7\n');
    const sha = createHash('sha256').update(file).digest('hex');
    const ids: string[] = [];
    for (let i = 0; i < 400; i++) {
      const t = await fetch(`${url}/api/entry/${site.entryToken}/uploads`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: publicUrl,
          'x-real-ip': `10.99.${String(i >> 8)}.${String(i & 255)}`,
        },
        body: JSON.stringify({
          kind: 'insurance',
          expiresOn: '2030-01-01',
          contentType: 'application/pdf',
          size: file.length,
          sha256: sha,
        }),
      });
      const ticket = (await t.json()) as {
        uploadId: string;
        url: string;
        headers: Record<string, string>;
      };
      await fetch(ticket.url, { method: 'PUT', body: file, headers: ticket.headers });
      ids.push(ticket.uploadId);
    }
    // --side-rate 0: the bucket stalls with no sign-in naming a file (a control).
    const rate = Number(arg('side-rate', '5'));
    if (rate > 0) plan.namedUploads = { connections: 10, ids, rate };
  }

  // Measure the API process: event-loop delay, the pool, memory.
  const loop = monitorEventLoopDelay({ resolution: 10 });
  const peaks = { checkedOut: 0, waiting: 0, rss: 0 };
  const sample = setInterval(() => {
    peaks.checkedOut = Math.max(peaks.checkedOut, pool.totalCount - pool.idleCount);
    peaks.waiting = Math.max(peaks.waiting, pool.waitingCount);
    peaks.rss = Math.max(peaks.rss, process.memoryUsage().rss);
  }, 10);
  loop.enable();
  if (scenario === 'E' && minioPid) {
    // Never leave the bucket frozen, however this run ends.
    const thaw = () => {
      try {
        process.kill(minioPid, 'SIGCONT');
      } catch {
        /* gone already */
      }
    };
    process.once('exit', thaw);
    process.once('SIGTERM', () => {
      thaw();
      process.exit(1);
    });
    process.kill(minioPid, 'SIGSTOP');
  }

  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--client'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.stdin.end(JSON.stringify(plan));
  let out = '';
  child.stdout.on('data', (d: Buffer) => (out += d.toString()));
  await new Promise((r) => child.on('exit', r));

  if (scenario === 'E' && minioPid) process.kill(minioPid, 'SIGCONT');
  loop.disable();
  clearInterval(sample);
  const client = JSON.parse(out.trim().split('\n').at(-1) ?? '{}') as Record<string, unknown>;
  const result = {
    scenario,
    tree: statSync(resolve(tree, '.git')).isFile() ? 'worktree of main' : 'this branch',
    node: process.version,
    nodeEnv: process.env.NODE_ENV,
    duration,
    connections,
    ...client,
    eventLoopP99Ms: Math.round((loop.percentile(99) / 1e6) * 10) / 10,
    poolPeakCheckedOut: peaks.checkedOut,
    poolPeakWaiting: peaks.waiting,
    peakRssMb: Math.round(peaks.rss / 1024 / 1024),
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  // Requests still inside their 3-second check finish before the pool closes.
  await new Promise((r) => setTimeout(r, 6000));
  await app.close();
  await db.destroy();
}

if (args.includes('--client')) {
  let input = '';
  process.stdin.on('data', (d: Buffer) => (input += d.toString()));
  process.stdin.on('end', () => {
    void runClient(JSON.parse(input) as ClientPlan);
  });
} else {
  await runServer();
}
