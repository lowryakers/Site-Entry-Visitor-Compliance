import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API's address in development and in browser tests (which run their own).
const api = { '/api': process.env.API_ORIGIN ?? 'http://localhost:3000' };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: api },
  preview: { proxy: api },
});
