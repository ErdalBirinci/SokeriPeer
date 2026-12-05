#!/usr/bin/env node
/**
 * Local preview that mirrors GitHub Pages: serves `dist/` under /SokeriPeer/.
 * `vite preview` serves the build at the domain root, which breaks the project
 * site's base path, so this small server is used instead.
 *
 *   bun run build && bun run preview     → http://127.0.0.1:4173/SokeriPeer/
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const BASE = '/SokeriPeer';
const ROOT = resolve('dist');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 4173);

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === BASE) {
    response.writeHead(302, { location: `${BASE}/` });
    response.end();
    return;
  }

  if (!pathname.startsWith(`${BASE}/`)) {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found. The preview is served at /SokeriPeer/.');
    return;
  }

  let relative = pathname.slice(BASE.length);
  if (relative.endsWith('/')) relative += 'index.html';

  const filePath = join(ROOT, normalize(relative));
  if (!filePath.startsWith(ROOT + sep)) {
    response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Forbidden');
    return;
  }

  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(filePath)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(`Not found: ${relative}`);
  }
}).listen(PORT, HOST, () => {
  console.log(`SokeriPeer preview → http://${HOST}:${PORT}${BASE}/`);
});
