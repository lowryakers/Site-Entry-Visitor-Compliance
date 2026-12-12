import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// The API's own security headers, CSP included, so the built app runs under
// exactly the production policy in the browser tests (vite preview serves it).
import { pageSecurityHeaders } from '../api/src/http/security-headers.ts';

// The API's address in development and in browser tests (which run their own).
// The public website (front page, legal pages, help and guides, /health, the
// sitemap and robots.txt) is rendered by the API too (decisions 0020, 0039),
// so those paths go there exactly as in production. A new public page is added
// here as well as to SITEMAP_PATHS; the browser tests read the sitemap.
const target = process.env.API_ORIGIN ?? 'http://localhost:3000';
const api = {
  '/api': target,
  '^/(terms|privacy|dpa|support|quickstart|security|health|try|sitemap\\.xml|robots\\.txt)?$':
    target,
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: api },
  preview: { proxy: api, headers: pageSecurityHeaders(false) },
});
