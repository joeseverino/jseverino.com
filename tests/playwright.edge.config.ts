import { defineConfig } from '@playwright/test';
import { previewServer, suite } from './browser-test-env.ts';

// `astro preview` serves the build through the Cloudflare adapter's local Worker runtime, which
// applies _headers, _redirects, cloudflare.config.ts's asset handling and the API routes, so
// tests/edge asserts them as production serves them.
const server = previewServer(8788);

export default defineConfig(suite('edge', 1), {
  testDir: './edge',
  use: { baseURL: server.url },
  projects: [{ name: 'edge' }],
  webServer: server,
});
