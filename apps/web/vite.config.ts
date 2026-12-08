import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API's address in development and in browser tests (which run their own).
// The public website (front page, legal pages, /health) is rendered by the API
// too (decision 0020), so those paths go there exactly as in production.
const target = process.env.API_ORIGIN ?? 'http://localhost:3000';
const api = { '/api': target, '^/(terms|privacy|dpa|health)?$': target };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: api },
  preview: { proxy: api },
});
