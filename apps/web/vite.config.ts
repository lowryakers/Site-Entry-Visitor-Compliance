import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// The API's own security headers, CSP included, so the built app runs under
// exactly the production policy in the browser tests (vite preview serves it).
import { pageSecurityHeaders } from '../api/src/http/security-headers.ts';
import { MATRIX_DOWNLOADS, SCHEDULING_PAGES, SITEMAP_PATHS } from '../api/src/site/registry.ts';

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
  ...Object.values(MATRIX_DOWNLOADS),
  '/health',
  '/try',
  '/sitemap.xml',
  '/robots.txt',
  '/llms.txt',
];
const api = {
  '/api': target,
  [`^(${SITE_PATHS.map(escape).join('|')})$`]: target,
};

/** As the API's bucketOrigins (apps/api/src/storage/s3.ts): virtual-hosted, and the endpoint. */
function bucketOrigins(endpoint: string, bucket: string): string[] {
  const url = new URL(endpoint);
  return [`${url.protocol}//${bucket}.${url.host}`, url.origin];
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
