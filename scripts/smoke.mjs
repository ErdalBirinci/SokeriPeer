#!/usr/bin/env node
/**
 * Post-deploy smoke test for the published GitHub Pages site.
 *
 *   node scripts/smoke.mjs https://<user>.github.io/SokeriPeer/
 *
 * Verifies that the live landing page and app page answer with HTML, that every
 * script they reference is a real JavaScript response, and that the app bundle
 * is actually SokeriPeer's (not a Pages 404 page served with a 200).
 *
 * A fresh deployment can take a minute to appear on the CDN, so page requests
 * are retried. SMOKE_ATTEMPTS and SMOKE_DELAY_MS tune that wait.
 */

const attempts = Number(process.env.SMOKE_ATTEMPTS ?? 12);
const delayMs = Number(process.env.SMOKE_DELAY_MS ?? 5000);
const timeoutMs = 15_000;

const rawBase = process.argv[2] ?? process.env.SITE_URL ?? '';
if (!rawBase) {
  console.error('usage: node scripts/smoke.mjs <site-url>');
  process.exit(2);
}

const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  console.error(`✗ ${message}`);
  process.exitCode = 1;
}

async function get(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'cache-control': 'no-cache', pragma: 'no-cache' },
  });
  const body = await response.text();
  return { response, body };
}

/** Retries while the CDN still serves the previous deployment or a 404. */
async function getPage(path, marker) {
  const url = new URL(path, base).toString();
  let last = 'no response';

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const { response, body } = await get(url);
      const type = response.headers.get('content-type') ?? '';
      if (response.status === 200 && type.includes('text/html') && body.includes(marker)) {
        console.log(`✓ ${url} — 200 ${type.split(';')[0]} (${body.length} bytes)`);
        return body;
      }
      last = `status ${response.status}, ${type || 'no content-type'}, marker ${body.includes(marker) ? 'found' : 'missing'}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (attempt < attempts) await sleep(delayMs);
  }

  fail(`${url} did not become ready (${last})`);
  return null;
}

async function getScript(url, marker) {
  try {
    const { response, body } = await get(url);
    const type = response.headers.get('content-type') ?? '';
    if (response.status !== 200) return fail(`${url} — status ${response.status}`);
    if (!type.includes('javascript')) return fail(`${url} — unexpected content-type ${type || 'none'}`);
    if (body.length < 500) return fail(`${url} — suspiciously small (${body.length} bytes)`);
    if (marker && !body.includes(marker)) {
      return fail(`${url} — does not look like a SokeriPeer bundle`);
    }
    console.log(`✓ ${new URL(url).pathname} — 200 ${type.split(';')[0]} (${body.length} bytes)`);
  } catch (error) {
    fail(`${url} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

function scriptsIn(html, pageUrl) {
  const found = new Set();
  for (const match of html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)) {
    found.add(new URL(match[1], pageUrl).toString());
  }
  return [...found];
}

async function main() {
  console.log(`Smoke testing ${base}`);

  const landing = await getPage('./', '<title>SokeriPeer');
  const app = await getPage('app.html', 'id="view-choose"');

  const pages = [
    { html: landing, url: new URL('./', base).toString(), name: 'landing' },
    { html: app, url: new URL('app.html', base).toString(), name: 'app' },
  ];

  for (const page of pages) {
    if (!page.html) continue;
    const scripts = scriptsIn(page.html, page.url);
    if (scripts.length === 0) {
      fail(`${page.name} page references no script bundle`);
      continue;
    }
    // The app bundle is the main package; make sure it is really ours.
    const marker = page.name === 'app' ? 'SokeriPeer' : undefined;
    for (const script of scripts) await getScript(script, marker);
  }

  if (process.exitCode) {
    console.error('Smoke test failed.');
    return;
  }
  console.log('Smoke test passed.');
}

await main();
