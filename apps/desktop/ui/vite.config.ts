import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  // The shared parts use the links of the site. Here a link opens a screen of the app or the site in the browser.
  resolve: { alias: { 'next/link': fileURLToPath(new URL('./src/link.tsx', import.meta.url)) } },
  server: { port: 4610, strictPort: true, proxy: { '/host': 'http://127.0.0.1:4600' } },
  build: { target: ['safari16', 'chrome120'], chunkSizeWarningLimit: 900 },
});
