import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The preview host for this chat is passed in by the environment so it can be
// allowed explicitly. Without it Vite keeps its default localhost-only check.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const allowedHosts = (env.DBS_ALLOWED_HOSTS || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

const api = {
  target: 'http://127.0.0.1:8787',
  changeOrigin: true,
  xfwd: true,
  ws: false,
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,
    allowedHosts: allowedHosts.length ? allowedHosts : undefined,
    proxy: {
      '/api': api,
      '/auth': api,
    },
  },
  build: {
    outDir: 'dist',
  },
});
