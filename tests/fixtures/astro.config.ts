// The visual suite's build: the site's own config and source, rendered from the
// fixture content tree. The Cloudflare adapter writes its Build Output under the
// project root and nowhere else, so this build has a root of its own and never
// replaces the real one. SITE_CONTENT_ROOT must be set in the environment (the
// visual Playwright config does it) because content.config.ts reads it.
import path from 'node:path';
import type { AstroUserConfig } from 'astro';
import base from '../../astro.config.ts';
import { fromCheckoutCache, fromRoot } from '../../src/lib/site-root.ts';

const fixtureRoot = path.resolve(import.meta.dirname, 'content');
if (path.resolve(process.env.SITE_CONTENT_ROOT ?? '') !== fixtureRoot) {
  throw new Error(`SITE_CONTENT_ROOT must be ${path.relative(process.cwd(), fixtureRoot)}`);
}

export default {
  ...base,
  root: import.meta.dirname,
  srcDir: fromRoot('src'),
  publicDir: fromRoot('public'),
  cacheDir: fromCheckoutCache('astro-visual'),
} satisfies AstroUserConfig;
