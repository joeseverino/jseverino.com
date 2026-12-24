// Lighthouse against the live site, configured by tests/lighthouse.json. Exists
// because @lhci/cli pins an older Lighthouse than PageSpeed Insights uses, which
// shows up as phantom deductions.

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { launch } from 'chrome-launcher';
import lighthouse, { desktopConfig, type RunnerResult } from 'lighthouse';
import { errorMessage } from '../src/lib/error-message.ts';
import { readJson } from '../src/lib/json.ts';
import { fromCheckoutCache, fromRoot } from '../src/lib/site-root.ts';
import { cli, exitWith } from './lib/args.ts';
import { annotate, appendSummary, status, table } from './lib/step-summary.ts';

// Lighthouse's own mobile emulation is its default; desktop is its preset.
const CONFIGS = { desktop: desktopConfig, mobile: undefined } as const;
type FormFactor = keyof typeof CONFIGS;

interface LighthouseConfig {
  urls: string[];
  chromeFlags: string[];
  // Each form factor audited, with the lowest score each category may reach on it.
  minScores: Partial<Record<FormFactor, Record<string, number>>>;
}
type Score = number | null;

const COLUMNS = ['performance', 'accessibility', 'best-practices', 'seo'];

const pageKey = (url: string): string => new URL(url).pathname.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'home';
const percent = (score: Score | undefined): number | '-' => (score === null || score === undefined ? '-' : Math.round(score * 100));

// How each page is audited: the browser, and where its reports go.
interface AuditSetup {
  chromeFlags: string[];
  chromePath: string;
  outDir: string;
  stamp: string;
}

// One page's table row and the floors it fell below; a page whose run failed has no version.
interface PageResult {
  row: (string | number)[];
  misses: string[];
  version?: string;
}

// One Lighthouse run in a Chrome of its own, as Lighthouse's CLI makes one. Its reports are written
// as <base>.report.json and .html, and the artifacts it gathered to artifactsDir.
async function audit(url: string, formFactor: FormFactor, base: string, artifactsDir: string, { chromeFlags, chromePath }: AuditSetup): Promise<RunnerResult> {
  const chrome = await launch({ chromePath, chromeFlags });
  try {
    const result = await lighthouse(
      url,
      { port: chrome.port, output: ['json', 'html'], logLevel: 'error', gatherMode: artifactsDir, auditMode: artifactsDir },
      CONFIGS[formFactor],
    );
    if (!result) throw new Error('Lighthouse returned no result');
    const [json = '', html = ''] = [result.report].flat();
    fs.writeFileSync(`${base}.report.json`, json);
    fs.writeFileSync(`${base}.report.html`, html);
    if (result.lhr.runtimeError) throw new Error(result.lhr.runtimeError.message);
    return result;
  } finally {
    chrome.kill();
  }
}

// Each weighted audit that cost a missed category points, by id, title and value, then each of
// its items. The report keeps only URLs for inspector-issues, so those items are the CDP issues
// whole, from the gathered artifact.
function causes({ lhr: report, artifacts }: RunnerResult, categories: string[]): string[] {
  const ids = new Set(categories.flatMap((name) => report.categories[name]?.auditRefs.filter((ref) => ref.weight > 0).map((ref) => ref.id) ?? []));
  return [...ids].flatMap((id) => {
    const audit = report.audits[id];
    if (!audit || audit.score === null || audit.score >= 1) return [];
    const items: unknown[] =
      id === 'inspector-issues'
        ? Object.entries(artifacts.InspectorIssues).flatMap(([type, issues]) => issues.map((issue) => ({ type, ...issue })))
        : audit.details && 'items' in audit.details
          ? audit.details.items
          : [];
    return [`${id}: ${audit.title}${audit.displayValue ? ` (${audit.displayValue})` : ''}`, ...items.map((item) => `  ${JSON.stringify(item)}`)];
  });
}

// Audits one page on one form factor and reports it, with the cause of each miss, to the log
// and the annotations.
async function auditPage(url: string, formFactor: FormFactor, setup: AuditSetup, minScores: Record<string, number>): Promise<PageResult> {
  const label = `${formFactor} ${pageKey(url)}`;
  const base = path.join(setup.outDir, `${formFactor}-${pageKey(url)}-${setup.stamp}`);
  const artifactsDir = `${base}.artifacts`;
  let result: RunnerResult;
  try {
    result = await audit(url, formFactor, base, artifactsDir, setup);
  } catch (error) {
    const reason = errorMessage(error);
    status(label, `FAILED: ${reason}`);
    annotate('error', 'lighthouse', `${url} (${formFactor}): ${reason}`);
    return { row: [url, formFactor, '-', '-', '-', '-', '**FAIL**', reason], misses: [] };
  }

  const report = result.lhr;
  const scores: Record<string, Score> = Object.fromEntries(COLUMNS.map((name) => [name, report.categories[name]?.score ?? null]));
  const below = Object.entries(minScores).filter(([category, minScore]) => (scores[category] ?? 0) < minScore);
  const misses = below.map(([category, minScore]) => `${category} ${percent(scores[category] ?? 0)} below ${percent(minScore)}`);
  const why = causes(
    result,
    below.map(([category]) => category),
  );
  // The artifacts, a trace among them, are kept only where they explain a miss.
  if (why.length === 0) fs.rmSync(artifactsDir, { recursive: true, force: true });
  for (const text of misses) annotate('error', 'lighthouse', [`${url} (${formFactor}): ${text}`, ...why].join('\n'));

  const percents = COLUMNS.map((name) => percent(scores[name]));
  const problems = misses.join('; ');
  status(label, `${percents.join(' / ')}${problems ? ` (${problems})` : ''}`);
  for (const line of why) console.log(`  ${line}`);
  return {
    row: [url, formFactor, ...percents, problems ? '**FAIL**' : 'pass', problems || 'at or above every floor'],
    misses,
    version: report.lighthouseVersion,
  };
}

async function main(): Promise<number> {
  cli({ usage: 'usage: node bin/lighthouse-check.ts\n\nRuns Lighthouse against the URLs in tests/lighthouse.json.' });

  const chromePath = process.env.CHROME_PATH || chromium.executablePath();
  if (!fs.existsSync(chromePath)) {
    console.error('Lighthouse browser missing. Run `mise exec -- playwright install chromium` or set CHROME_PATH.');
    return 1;
  }

  const { urls, chromeFlags, minScores } = readJson<LighthouseConfig>(fromRoot('tests/lighthouse.json'));
  const outDir = fromCheckoutCache('lighthouse');
  fs.mkdirSync(outDir, { recursive: true });
  // A UTC basic-format stamp (20260102T030405), safe in a file name.
  const stamp = Temporal.Now.plainDateTimeISO('UTC').toString({ smallestUnit: 'second' }).replace(/[-:]/g, '');
  const setup = { chromeFlags, chromePath, outDir, stamp };
  const formFactors = Object.entries(minScores) as [FormFactor, Record<string, number>][];

  // One at a time, since audits running together slow each other's page.
  const pages: PageResult[] = [];
  for (const [formFactor, floors] of formFactors) for (const url of urls) pages.push(await auditPage(url, formFactor, setup, floors));
  const misses = pages.flatMap((page) => page.misses).length;
  const auditFailures = pages.filter((page) => page.version === undefined).length;
  const version = pages.findLast((page) => page.version)?.version ?? '';

  const floors = formFactors
    .map(
      ([formFactor, byCategory]) =>
        `${formFactor}: ${Object.entries(byCategory)
          .map(([category, minScore]) => `${category} ${percent(minScore)}`)
          .join(', ')}`,
    )
    .join('; ');

  appendSummary(
    [
      `## Lighthouse${version ? ` ${version}` : ''}`,
      '',
      misses === 0 && auditFailures === 0
        ? `${pages.length} audit(s) at or above every floor. Floors, ${floors}.`
        : `${auditFailures} audit execution failure(s), ${misses} score(s) below a floor across ${pages.length} audit(s). Floors, ${floors}.`,
      '',
      table(
        ['Page', 'Form factor', 'Performance', 'Accessibility', 'Best practices', 'SEO', 'Result', 'Detail'],
        pages.map(({ row }) => row),
      ),
    ].join('\n'),
  );

  if (misses > 0 || auditFailures > 0) {
    console.error(`\nfailed: ${auditFailures} Lighthouse audit execution failure(s), ${misses} score(s) below a floor`);
    return 1;
  }

  console.log(`\nok lighthouse ${version}: ${pages.length} audit(s) at or above every floor`);
  return 0;
}

if (import.meta.main) await exitWith('lighthouse-check', main);
