import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // GitHub Pages project site lives at https://<user>.github.io/SokeriPeer/
  base: command === 'build' ? '/SokeriPeer/' : '/',
  // Two real HTML entry points; without this the preview server would rewrite
  // /app.html to index.html with its SPA fallback.
  appType: 'mpa',
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        landing: 'index.html',
        app: 'app.html',
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
}));
