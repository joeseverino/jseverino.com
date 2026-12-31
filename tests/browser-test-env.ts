// What every browser suite's Playwright config shares: the base config each one merges its own
// into through defineConfig, and the server that serves the build.
import os from 'node:os';
import type { PlaywrightTestConfig } from '@playwright/test';
import { fromCheckoutCache, siteRoot } from '../src/lib/site-root.ts';

// CI uses the suite's own worker count; locally half the cores, one per 2.5 GB of memory (a worker
// with its browsers peaks near 0.8 GB). Each suite writes its own artifacts in the checkout's
// cache, so suites running at once never empty each other's output. PLAYWRIGHT_REPORT adds the
// HTML report and the JSON bin/playwright-summary.ts renders.
export const suite = (name: string, ciWorkers: number | '50%') =>
  ({
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    workers: process.env.CI ? ciWorkers : Math.max(1, Math.min(Math.floor(os.availableParallelism() / 2), Math.floor(os.totalmem() / (2.5 * 2 ** 30)))),
    outputDir: fromCheckoutCache('test-results', name),
    reporter: process.env.PLAYWRIGHT_REPORT
      ? [
          ['list'],
          ['html', { open: 'never', outputFolder: fromCheckoutCache('playwright-report', name) }],
          ['json', { outputFile: fromCheckoutCache('test-results', `${name}.json`) }],
        ]
      : [['list']],
    use: { screenshot: 'only-on-failure' },
  }) satisfies PlaywrightTestConfig;

// The production build, served by `astro preview` through the Cloudflare adapter's local Worker
// runtime. The suite's task builds it first (`depends`), and holds the machine's heavy turn, so
// the port is free: a server already on it is never this tree's build, so it fails the run.
export const previewServer = (port: number, options = '') => ({
  // The configs live in tests/; the server runs from the repo root.
  cwd: siteRoot,
  // --ignore-lock keeps the server in the foreground Playwright owns (Astro
  // detaches it when it detects an agent).
  command: `astro preview ${options} --host 127.0.0.1 --port ${port} --ignore-lock`,
  url: `http://127.0.0.1:${port}`,
  timeout: 120_000,
  // Playwright's default is SIGKILL, which leaves Miniflare's temp folder behind.
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
});
