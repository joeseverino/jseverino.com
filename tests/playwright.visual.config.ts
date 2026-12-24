import { defineConfig, devices } from '@playwright/test';
import { suiteArtifacts, webServerCwd, workers } from './browser-test-env.ts';

// The visual suite builds tests/fixtures/content under a root of its own
// (tests/fixtures/astro.config.ts), so a content publish never moves a baseline. Baselines are macOS Chromium renders.
const PORT = 4322;
const config = '--config tests/fixtures/astro.config.ts';

export default defineConfig({
  testDir: './playwright',
  testMatch: /visual\.spec\.ts$/,
  fullyParallel: true,
  ...workers(),
  forbidOnly: !!process.env.CI,
  // A screenshot that matches only on retry is a flake, so it fails.
  retries: 0,
  ...suiteArtifacts('visual'),
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    cwd: webServerCwd,
    // --ignore-lock keeps the server in the foreground Playwright owns.
    command: `astro build ${config} && astro preview ${config} --host 127.0.0.1 --port ${PORT} --ignore-lock`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    // The task sets the Turnstile test site key (mise-tasks/browser/visual).
    env: { SITE_CONTENT_ROOT: 'tests/fixtures/content' },
  },
});
