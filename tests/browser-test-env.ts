// What every browser suite's Playwright config shares: workers, artifact paths
// and the server that serves the build.
import os from 'node:os';
import type { PlaywrightTestConfig, ReporterDescription } from '@playwright/test';
import { fromCheckoutCache, siteRoot } from '../src/lib/site-root.ts';

// Playwright workers: CI uses the suite's pin or the default; locally half the cores,
// one per 2.5 GB of memory (a worker with its browsers peaks near 0.8 GB).
export function workers(ci?: number): { workers?: number } {
  if (process.env.CI) return ci === undefined ? {} : { workers: ci };
  return { workers: Math.max(1, Math.min(Math.floor(os.availableParallelism() / 2), Math.floor(os.totalmem() / (2.5 * 2 ** 30)))) };
}

// The configs live in tests/; servers and artifacts run from the repo root.
export const webServerCwd = siteRoot;

// Per-suite artifact paths in the checkout's cache, so suites running at once never empty
// each other's output. PLAYWRIGHT_REPORT adds the HTML report and the JSON
// bin/playwright-summary.ts renders.
export function suiteArtifacts(suite: string): { outputDir: string; reporter: ReporterDescription[] } {
  return {
    outputDir: fromCheckoutCache('test-results', suite),
    reporter: process.env.PLAYWRIGHT_REPORT
      ? [
          ['list'],
          ['html', { open: 'never', outputFolder: fromCheckoutCache('playwright-report', suite) }],
          ['json', { outputFile: fromCheckoutCache('test-results', `${suite}.json`) }],
        ]
      : [['list']],
  };
}

// The production build, served by `astro preview` through the Cloudflare adapter's local Worker
// runtime. The suite's task builds it first (`depends`), and holds the machine's heavy turn, so
// the port is free: a server already on it is never this tree's build, so it fails the run.
export function previewServer({ port, timeout }: { port: number; timeout: number }): NonNullable<PlaywrightTestConfig['webServer']> {
  return {
    cwd: webServerCwd,
    // --ignore-lock keeps the server in the foreground Playwright owns (Astro
    // detaches it when it detects an agent).
    command: `astro preview --host 127.0.0.1 --port ${port} --ignore-lock`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout,
    stdout: 'ignore',
    stderr: 'pipe',
  };
}
