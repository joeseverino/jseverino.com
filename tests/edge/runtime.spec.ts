import fs from 'node:fs';
import path from 'node:path';
import { buildOutDir } from '../../src/lib/build-output.ts';
import { cacheRuleFindings, contactRefusalFindings, cspFindings, inlineHashFindings, staticHeaderFindings } from '../../src/lib/edge-expectations.ts';
import { SITE_ORIGIN } from '../../src/lib/site-config.ts';
import { siteRoot } from '../../src/lib/site-root.ts';
import { expect, test } from '../playwright/helpers/test.ts';
import { WRITEUP } from '../playwright/helpers/writeups.ts';

// Every assertion here is against the Cloudflare runtime serving the built
// output (see tests/playwright.edge.config.ts). The expectations are the functions
// in src/lib/edge-expectations.ts, which bin/deploy-verify.ts asserts
// against production after a release; a finding list is empty when correct.

const dist = path.join(siteRoot, buildOutDir);

function firstFile(dir: string, matches: (name: string) => boolean): string {
  const hit = fs.readdirSync(path.join(dist, dir)).find(matches);
  if (!hit) throw new Error(`the build has no matching file under ${dir}/`);
  return `/${dir}/${hit}`;
}

const htmlPaths = ['/', '/contact/', WRITEUP.path];

for (const pathname of htmlPaths) {
  test(`${pathname} carries the CSP and the static security headers`, async ({ request }) => {
    const response = await request.get(pathname);
    expect(response.status()).toBe(200);
    const headers = response.headers();
    expect(cspFindings(headers, pathname)).toEqual([]);
    expect(staticHeaderFindings(headers)).toEqual([]);
  });

  test(`${pathname} carries the hash of every inline script and style in its policy`, async ({ request }) => {
    const response = await request.get(pathname);
    expect(await inlineHashFindings(await response.text(), response.headers()['content-security-policy'])).toEqual([]);
  });
}

test('the contact page and the home page carry one policy, but for Trusted Types', async ({ request }) => {
  const policy = async (pathname: string) =>
    (await request.get(pathname)).headers()['content-security-policy']?.replace(/ ?require-trusted-types-for 'script';?/, '');
  expect(await policy('/contact/')).toBe(await policy('/'));
});

// Only `runWorkerFirst` in cloudflare.config.ts starts the Worker, so every page
// and asset is served from static assets, with the policy and security headers
// from public/_headers.
test.describe('static serving', () => {
  for (const pathname of ['/no-such-page', '/no-such-page/']) {
    test(`a missing page, ${pathname}, is a static HTML 404 with the policy`, async ({ request }) => {
      const response = await request.get(pathname);
      expect(response.status()).toBe(404);
      expect(response.headers()['content-type']).toContain('text/html');
      expect(cspFindings(response.headers())).toEqual([]);
      expect(await inlineHashFindings(await response.text(), response.headers()['content-security-policy'])).toEqual([]);
    });
  }

  test('a fingerprinted and a chrome asset carry the cache rule public/_headers gives them, and the security headers', async ({ request }) => {
    for (const pathname of [firstFile('_astro', (name) => /\.(css|js)$/.test(name)), firstFile('assets/icons', (name) => !name.startsWith('.'))]) {
      const response = await request.get(pathname);
      expect(response.status(), pathname).toBe(200);
      expect(cacheRuleFindings(response.headers(), pathname)).toEqual([]);
      expect(staticHeaderFindings(response.headers())).toEqual([]);
    }
  });

  for (const prefix of ['assets', '_astro', '.well-known']) {
    test(`a miss under /${prefix}/ is a static 404 with the policy`, async ({ request }) => {
      const miss = await request.get(`/${prefix}/no-such-file.png`);
      expect(miss.status()).toBe(404);
      expect(cspFindings(miss.headers())).toEqual([]);
    });
  }
});

test('a page path without its slash redirects to the slashed page', async ({ request }) => {
  const response = await request.get('/about', { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toBe('/about/');
});

test('the preview review proxy is absent from a production build', async ({ request }) => {
  const response = await request.get('/__sitedrift/config.json');
  expect(response.status()).toBe(404);
});

// tests/unit/contact-api.test.ts holds each refusal; this one is the Worker's, on its runtime.
test('POST /api/contact refuses a submission without a Turnstile token at its own path, with the security headers', async ({ request }) => {
  const response = await request.post('/api/contact', {
    data: {
      name: 'edge suite',
      email: 'edge-suite@example.com',
      message: 'Automated pre-deploy probe. No verification token supplied.',
      sourceUrl: `${SITE_ORIGIN}/contact/`,
    },
    maxRedirects: 0,
  });
  expect(contactRefusalFindings(response.status(), await response.json())).toEqual([]);
  expect(staticHeaderFindings(response.headers())).toEqual([]);
  expect(response.headers()['content-security-policy']).toContain("default-src 'none'");
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('security.txt is served byte-for-byte from the committed, signed file', async ({ request }) => {
  const response = await request.get('/.well-known/security.txt');
  expect(response.status()).toBe(200);
  const committed = fs.readFileSync(path.join(siteRoot, 'public/.well-known/security.txt'), 'utf8');
  expect(await response.text()).toBe(committed);
});

test('the WKD key is served as a binary octet stream', async ({ request }) => {
  const key = firstFile('.well-known/openpgpkey/hu', (name) => !name.startsWith('.'));
  const response = await request.get(key);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/octet-stream');
});
