// The Worker side of the site: Astro's Cloudflare adapter adds the entrypoint at build time and
// writes the Build Output under .cloudflare/output/, which `astro preview` and `cf` read. The
// zone side (rules, API Shield, Access) is cloudflare/zone.json.
import { bindings, defineConfig } from 'cf/config';
import { SITE } from './src/lib/site-config.ts';

export default defineConfig({
  worker: {
    name: SITE.worker,
    // The edge suite, `astro dev` and production all run this date. checks:repo-policy holds it
    // within 90 days of the newest date the installed workerd supports.
    compatibilityDate: '2026-10-12',
    // Production is served only on the custom domain, never on a workers.dev alias.
    workersDev: false,
    // Each uploaded version and each pull request's alias gets a workers.dev preview URL, behind
    // Access (src/lib/site-config.ts names the host).
    previewUrls: true,
    observability: { enabled: true },
    assets: {
      // Pages are static assets; only these paths start the Worker.
      runWorkerFirst: ['/api/*', '/__sitedrift/*'],
      notFoundHandling: '404-page',
      // Pages keep their slash here: /about redirects to /about/. Astro's trailingSlash stays at
      // its default, 'ignore', since 'always' would also redirect the API's /api/contact to
      // /api/contact/.
      htmlHandling: 'auto-trailing-slash',
    },
    env: {
      // The preview proxy reads the build through this binding.
      ASSETS: bindings.assets(),
      // Set with `cf workers secrets`; locally from .env.
      TURNSTILE_SECRET_KEY: bindings.secret(),
      // HQ reads and writes the same database. cf resolves the ID from the name at deploy, so
      // the public file carries none.
      DB: bindings.d1({ name: 'jseverino-contact' }),
    },
  },
});
