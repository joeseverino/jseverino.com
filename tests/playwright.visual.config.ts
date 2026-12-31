import { defineConfig, devices } from '@playwright/test';
import { previewServer, suite } from './browser-test-env.ts';

// The visual suite builds tests/fixtures/content under a root of its own
// (tests/fixtures/astro.config.ts), so a content publish never moves a baseline. Baselines are macOS Chromium renders.
const config = '--config tests/fixtures/astro.config.ts';
const server = previewServer(4322, config);

// A screenshot that matches only on retry is a flake, so the suite takes no retries.
export default defineConfig(suite('visual', '50%'), {
  testDir: './playwright',
  testMatch: /visual\.spec\.ts$/,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  use: { baseURL: server.url },
  projects: [{ name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    ...server,
    command: `astro build ${config} && ${server.command}`,
    // The task sets the Turnstile test site key (mise-tasks/browser/visual).
    env: { SITE_CONTENT_ROOT: 'tests/fixtures/content' },
  },
});
