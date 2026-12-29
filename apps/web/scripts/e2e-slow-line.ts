// A slow line to the API for the browser tests (decision 0125), made in the
// preview server rather than with Chrome's DevTools, so it runs on the iPhone
// (WebKit) too. On only in the browser tests (vite.config.ts).
//
// POST /__slow-line?path=<prefix>&rate=<bytes per second> makes every later
// request whose path starts with <prefix> (a test site's own entry link, so
// the tests beside it are not slowed) reach the API with its body read at
// that speed. The answer comes back as the API gives it.
// GET /__slow-line?path=<prefix> answers how many requests it has slowed for
// that prefix, as { "requests": n }: each one that reached the server.
import { request } from 'node:http';
import type { Plugin } from 'vite';

export function e2eSlowLine(target: string): Plugin {
  const slow = new Map<string, number>();
  const seen = new Map<string, number>();
  return {
    name: 'entrisa-e2e-slow-line',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (req.method === 'GET' && url.pathname === '/__slow-line') {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ requests: seen.get(url.searchParams.get('path') ?? '') ?? 0 }));
          return;
        }
        if (req.method === 'POST' && url.pathname === '/__slow-line') {
          slow.set(url.searchParams.get('path') ?? '', Number(url.searchParams.get('rate')));
          res.statusCode = 204;
          res.end();
          return;
        }
        const match = [...slow].find(([prefix]) => prefix && url.pathname.startsWith(prefix));
        if (!match?.[1]) {
          next();
          return;
        }
        const [prefix, rate] = match;
        seen.set(prefix, (seen.get(prefix) ?? 0) + 1);
        const upstream = request(
          new URL(req.url ?? '/', target),
          { method: req.method, headers: { ...req.headers, host: new URL(target).host } },
          (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
          },
        );
        upstream.on('error', () => {
          res.destroy();
        });
        // A tenth of a second's worth at a time, so the browser's own buffer
        // fills and empties as on a slow line.
        req.pause();
        const tick = setInterval(() => {
          let budget = Math.ceil(rate / 10);
          let chunk: Buffer | null;
          while (budget > 0 && (chunk = req.read(Math.min(budget, 16_384)) as Buffer | null)) {
            upstream.write(chunk);
            budget -= chunk.length;
          }
          if (budget > 0 && req.readableLength > 0 && req.readableLength < budget) {
            const rest = req.read() as Buffer | null;
            if (rest) upstream.write(rest);
          }
        }, 100);
        req.on('end', () => {
          clearInterval(tick);
          upstream.end();
        });
        req.on('close', () => {
          clearInterval(tick);
        });
      });
    },
  };
}
