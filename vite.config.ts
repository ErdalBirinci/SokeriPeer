import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const BASE_PATH = '/SokeriPeer/';
const SW_VERSION_PLACEHOLDER = '__BUILD_HASH__';
const SW_PRECACHE_PLACEHOLDER = '__PRECACHE__';

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? listFiles(path) : Promise.resolve([path]);
    }),
  );
  return nested.flat();
}

/**
 * A service worker with a hand-written cache name keeps serving last month's
 * bundle after a deploy. Hashing the output makes the cache name part of the
 * build, and the install list is generated from the same listing, so the shell
 * is offline-capable from the first load instead of the second.
 */
function serviceWorkerManifest(): Plugin {
  return {
    name: 'service-worker-manifest',
    apply: 'build',
    async closeBundle() {
      const outDir = 'dist';
      const files = (await listFiles(outDir)).filter(
        (file) => !file.endsWith('sw.js') && !file.endsWith('.map'),
      );

      const hash = createHash('sha256');
      for (const file of files.sort()) {
        hash.update(relative(outDir, file).split('\\').join('/'));
        hash.update(await readFile(file));
      }
      const version = hash.digest('hex').slice(0, 12);

      // The landing page draws no bitmaps, so media/ stays out of the cache;
      // the shell is markup, styles, fonts, icons and the two bundles.
      const precache = files
        .map((file) => relative(outDir, file).split('\\').join('/'))
        .filter(
          (file) =>
            /\.(?:html|css|js|woff2|svg|webmanifest|png)$/.test(file) &&
            !file.startsWith('media/'),
        )
        .sort()
        .map((file) => `${BASE_PATH}${file}`);
      precache.unshift(BASE_PATH);

      const swPath = join(outDir, 'sw.js');
      const source = await readFile(swPath, 'utf8');
      if (
        !source.includes(SW_VERSION_PLACEHOLDER) ||
        !source.includes(SW_PRECACHE_PLACEHOLDER)
      ) {
        throw new Error(
          `dist/sw.js is missing ${SW_VERSION_PLACEHOLDER} or ${SW_PRECACHE_PLACEHOLDER}, so the cache could not be versioned.`,
        );
      }

      await writeFile(
        swPath,
        source
          .split(SW_VERSION_PLACEHOLDER)
          .join(version)
          .split(SW_PRECACHE_PLACEHOLDER)
          .join(JSON.stringify(precache)),
      );
      console.log(`service worker cache: sokeripeer-${version} (${precache.length} URLs)`);
    },
  };
}

export default defineConfig(({ command }) => ({
  // GitHub Pages project site lives at https://<user>.github.io/SokeriPeer/
  base: command === 'build' ? BASE_PATH : '/',
  // Two real HTML entry points; without this the preview server would rewrite
  // /app.html to index.html with its SPA fallback.
  appType: 'mpa',
  plugins: [serviceWorkerManifest()],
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
