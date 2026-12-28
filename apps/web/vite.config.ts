import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
// The API's own security headers, CSP included, so the built app runs under
// exactly the production policy in the browser tests (vite preview serves it).
import { pageSecurityHeaders } from '../api/src/http/security-headers.ts';
import {
  MATRIX_DOWNLOADS,
  NOINDEX_PAGES,
  SCHEDULING_PAGES,
  SITEMAP_PATHS,
} from '../api/src/site/registry.ts';
import { e2eSlowLine } from './scripts/e2e-slow-line.ts';

// The API's address in development and in browser tests (which run their own).
// The public website (front page, legal pages, help and guides, /health, the
// sitemap and robots.txt) is rendered by the API too (decisions 0020, 0039),
// so those paths go there exactly as in production. Every page in the API's
// page registry (decision 0054) is sent there; the browser tests read the sitemap.
const target = process.env.API_ORIGIN ?? 'http://localhost:3000';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SITE_PATHS = [
  ...SITEMAP_PATHS,
  ...SCHEDULING_PAGES.map((page) => page.path),
  ...NOINDEX_PAGES.map((page) => page.path),
  // "Visitor sign-in by Entrisa": the count, then /for-your-site (decision 0097).
  '/r/site-link/check-in',
  '/r/site-link/visitor-pass',
  ...Object.values(MATRIX_DOWNLOADS),
  '/health',
  '/try',
  '/sitemap.xml',
  '/robots.txt',
  '/llms.txt',
];
const api = {
  '/api': target,
  // The opt-out page of contractor certificate emails (decision 0099): served by the API.
  '/certificates/stop/': target,
  [`^(${SITE_PATHS.map(escape).join('|')})$`]: target,
};

/** As the API's bucketOrigins (apps/api/src/storage/s3.ts): virtual-hosted, and the endpoint. */
function bucketOrigins(endpoint: string, bucket: string): string[] {
  const url = new URL(endpoint);
  return [`${url.protocol}//${bucket}.${url.host}`, url.origin];
}

/**
 * The address of a file fetched on demand, so it can be fetched before it is
 * imported and a failed fetch tried again (src/ui/retryable-import.ts). The
 * source names the module as '__chunk:Name__' (its file name without
 * extension); the build puts in the address of the built file that holds it,
 * and fails if there is none.
 */
function chunkAddresses(): Plugin {
  return {
    name: 'entrisa-chunk-addresses',
    apply: 'build',
    generateBundle(_options, bundle) {
      // The file that holds each module, named by the module's file name.
      const byName = new Map<string, string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        for (const id of file.moduleIds) {
          const name = /([^/]+)\.tsx?$/.exec(id)?.[1];
          if (name && !byName.has(name)) byName.set(name, `/${file.fileName}`);
        }
      }
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        file.code = file.code.replace(/__chunk:(\w+)__/g, (placeholder, name: string) => {
          const address = byName.get(name);
          if (!address) this.error(`No built file for ${placeholder}`);
          return address;
        });
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    chunkAddresses(),
    // The browser tests only: a slow line to the API, made in this server (decision 0125).
    ...(process.env.E2E_BUCKET_ENDPOINT ? [e2eSlowLine(target)] : []),
  ],
  server: { proxy: api },
  // In the browser tests files go to a test bucket (decision 0058): its origins
  // join connect-src exactly as the API adds them in production.
  preview: {
    proxy: api,
    headers: pageSecurityHeaders(
      false,
      process.env.E2E_BUCKET_ENDPOINT && process.env.E2E_BUCKET
        ? bucketOrigins(process.env.E2E_BUCKET_ENDPOINT, process.env.E2E_BUCKET)
        : [],
    ),
  },
});
