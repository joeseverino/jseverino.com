// Screenshots of the built site as production serves it, at each width and color scheme, for a
// look at a layout change before calling it done. Fails on a page that scrolls sideways or does
// not load.

import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page, type Response } from '@playwright/test';
import { preview } from 'astro';
import { errorMessage } from '../src/lib/error-message.ts';
import { fromCheckoutCache, siteRoot } from '../src/lib/site-root.ts';
import { builtSitemapPaths } from '../src/lib/sitemap.ts';
import { cli, exitWith, positiveInt } from './lib/args.ts';
import { mapLimit } from './lib/map-limit.ts';

const USAGE = `usage: mise run dev:look [options] <page>... | all

A page is a path (/resume/, /portfolio/building-a-homelab/; resume is /resume/), 404 for the
not-found page, or all: every route in the build's sitemap and the not-found page.

  mise run dev:look /resume/
  mise run dev:look --widths 390 --schemes dark / /about/
  mise run dev:look --eval probe.ts /contact/

Options:
  --widths <list>   Comma-separated widths in CSS pixels (default 390,768,1440)
  --schemes <list>  Comma-separated color schemes, light and dark (default light,dark)
  --eval <file>     Run the function <file> exports as default on each page at each width and
                    scheme, after it has drawn and before the screenshot, and print what it returns.
                    It receives { path, width, scheme }, as in
                    export default () => document.querySelector('h1')?.getBoundingClientRect().toJSON()

The task builds first (mise run build:browser).

Writes <page>-<width>-<scheme>.png full-page, with viewport-height slices beside it
(<page>-<width>-<scheme>.1.png, .2.png, ...), to .cache/look/, cleared each run.
Exits 1 when a page scrolls sideways or fails to load.`;

const NOT_FOUND = '404';
const outDir = fromCheckoutCache('look');

// The height and input of the device class a width belongs to: a phone, a tablet, a laptop.
const viewport = (width: number) =>
  width < 600
    ? { height: 844, isMobile: true, hasTouch: true }
    : width < 1200
      ? { height: 1024, isMobile: false, hasTouch: true }
      : { height: 900, isMobile: false, hasTouch: false };

type Pass = ReturnType<typeof viewport> & { width: number; scheme: 'light' | 'dark' };

const list = (value: string, name: string): string[] => {
  const items = value.split(',').map((item) => item.trim());
  if (items.some((item) => !item)) throw new Error(`--${name}: an empty item in ${value}`);
  return items;
};

interface Target {
  label: string;
  // The path requested: for the not-found page, one no route serves.
  path: string;
  status: number;
  // The file name its shots take: / is home, /portfolio/x/ is portfolio-x.
  name: string;
}

const target = (page: string): Target => {
  if (page === NOT_FOUND) return { label: 'not-found', path: '/dev-look-not-found/', status: 404, name: 'not-found' };
  const pathname = page.startsWith('/') ? page : `/${page}/`;
  return { label: pathname, path: pathname, status: 200, name: pathname.replace(/^\/|\/$/g, '').replaceAll('/', '-') || 'home' };
};

// The adapter passes no log level on to Vite, whose logger prints every request through console.log,
// so serving mutes that and the look prints here. Warnings and errors still reach stderr.
const print = console.log;

// `astro preview` in this process: the build through the Cloudflare adapter's local Worker runtime,
// as `mise run preview` serves it. It takes no lock, so it runs beside any other preview, on a port
// the system picks. Disposing it waits until the runtime has exited and its temporary folder is gone.
async function servePreview() {
  console.log = () => {};
  const server = await preview({ root: siteRoot, logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  // `server.port` is the port asked for; the adapter's HTTP server, which Astro does not type, holds the bound one.
  const { port } = (server as typeof server & { server: Server }).server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, [Symbol.asyncDispose]: () => server.stop() };
}

// The status a page answered with, and a server error's body, which says what broke.
const answer = async (response: Response | null): Promise<string> => {
  const status = response?.status() ?? 0;
  return status >= 500 ? `status ${status} (${await response?.text()})` : `status ${status}`;
};

// Lazy images load and every font and image has drawn, so a shot never catches a blank portrait.
const settle = (page: Page) =>
  page.evaluate(async () => {
    for (const image of document.querySelectorAll('img[loading="lazy"]')) (image as HTMLImageElement).loading = 'eager';
    // Through the page once, for whatever loads or reveals on scroll. Each scroll is instant,
    // since the site's smooth scroll-behavior would still be moving the page at the shot.
    for (let y = 0; y < document.documentElement.scrollHeight; y += window.innerHeight) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise(requestAnimationFrame);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    await document.fonts.ready;
    await Promise.all([...document.images].map((image) => image.decode().catch(() => undefined)));
  });

// The elements that reach past the viewport's sides, widest first, unless an ancestor that
// clips or scrolls them stays inside it.
const overflow = (page: Page) =>
  page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const outside = (element: Element) => {
      const { left, right } = element.getBoundingClientRect();
      return right > viewportWidth + 0.5 || left < -0.5;
    };
    const clipped = (element: Element) => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowX) && !outside(parent)) return true;
      }
      return false;
    };
    const offenders = [...document.querySelectorAll('body *')]
      .filter(
        (element) => element.getBoundingClientRect().width > 0 && outside(element) && getComputedStyle(element).visibility !== 'hidden' && !clipped(element),
      )
      .map((element) => {
        const { left, right } = element.getBoundingClientRect();
        const classes = [...element.classList].slice(0, 2).map((name) => `.${name}`);
        return { name: [element.localName, element.id && `#${element.id}`, ...classes].join(''), left: Math.round(left), right: Math.round(right) };
      })
      .sort((a, b) => b.right - b.left - (a.right - a.left));
    return { scrollWidth: document.documentElement.scrollWidth, viewportWidth, offenders: offenders.slice(0, 5) };
  });

// The full page, then viewport-height slices of it beside it when it is taller than one screen.
// Returns the number of slices.
async function shoot(page: Page, file: string, height: number): Promise<number> {
  const options = { fullPage: true, animations: 'disabled', caret: 'hide' } as const;
  await page.screenshot({ ...options, path: file });
  const { width, total } = await page.evaluate(() => ({ width: document.documentElement.clientWidth, total: document.documentElement.scrollHeight }));
  if (total <= height) return 0;
  const slices = Math.ceil(total / height);
  for (let part = 1; part <= slices; part++) {
    const y = (part - 1) * height;
    await page.screenshot({ ...options, path: file.replace(/\.png$/, `.${part}.png`), clip: { x: 0, y, width, height: Math.min(height, total - y) } });
  }
  return slices;
}

async function look(): Promise<number> {
  const { values, positionals } = cli({
    usage: USAGE,
    allowPositionals: true,
    options: {
      widths: { type: 'string', default: '390,768,1440' },
      schemes: { type: 'string', default: 'light,dark' },
      eval: { type: 'string' },
    },
  });
  if (positionals.length === 0) throw new Error(`name a page or all\n\n${USAGE}`);
  const widths = list(values.widths, 'widths').map((width) => {
    const number = positiveInt(width, 200);
    if (number === undefined) throw new Error(`--widths: ${width} is not a width in CSS pixels, 200 or more`);
    return number;
  });
  const schemes = list(values.schemes, 'schemes').map((scheme) => {
    if (scheme !== 'light' && scheme !== 'dark') throw new Error(`--schemes: ${scheme} is neither light nor dark`);
    return scheme;
  });
  // mise runs the task from the repository root; the file is named from where it was run.
  const probe = values.eval ? (await import(pathToFileURL(path.resolve(process.env.MISE_ORIGINAL_CWD ?? '', values.eval)).href)).default : undefined;
  if (values.eval && typeof probe !== 'function') throw new Error(`--eval: ${values.eval} exports no default function`);

  const pages = positionals.includes('all') ? [...(await builtSitemapPaths()), NOT_FOUND] : positionals;
  const targets = [...new Map(pages.map((page) => [target(page).path, target(page)])).values()];

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const started = Date.now();
  await using server = await servePreview();
  await using browser = await chromium.launch();

  // Each failure prints beside the page's shots as it happens, and again in the closing summary.
  const lookAtPage = async (page: Page, { label: pageLabel, path: pathname, status, name }: Target, { width, scheme, height }: Pass): Promise<string[]> => {
    const label = `${pageLabel} ${width} ${scheme}`;
    const fail = (why: string): string => {
      const failure = `${label}: ${why}`;
      console.error(`dev:look: ${failure}`);
      return failure;
    };
    try {
      const response = await page.goto(`${server.origin}${pathname}`);
      if (response?.status() !== status) return [fail(`${await answer(response)}, expected ${status}`)];
      await settle(page);
      const failures: string[] = [];
      const { scrollWidth, viewportWidth, offenders } = await overflow(page);
      if (scrollWidth > viewportWidth) {
        const named = offenders.map((offender) => `${offender.name} [${offender.left}, ${offender.right}]`).join(', ');
        failures.push(fail(`scrolls sideways, ${scrollWidth}px wide in a ${viewportWidth}px viewport${named ? `: ${named}` : ''}`));
      }
      if (probe) print(`${label}: ${JSON.stringify(await page.evaluate(probe, { path: pathname, width, scheme }))}`);
      const file = path.join(outDir, `${name}-${width}-${scheme}.png`);
      const slices = await shoot(page, file, height);
      print(slices ? `${file} (slices .1.png to .${slices}.png)` : file);
      return failures;
    } catch (error) {
      return [fail(errorMessage(error))];
    }
  };

  // One browser context per width and scheme, each walking every page.
  const lookAt = async (pass: Pass): Promise<string[]> => {
    const { width, height, scheme, isMobile, hasTouch } = pass;
    const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, isMobile, hasTouch });
    const page = await context.newPage();
    const failures: string[] = [];
    for (const each of targets) failures.push(...(await lookAtPage(page, each, pass)));
    await context.close();
    return failures;
  };

  const passes: Pass[] = widths.flatMap((width) => schemes.map((scheme) => ({ width, scheme, ...viewport(width) })));
  // Three passes at a time, which a laptop's cores and memory hold beside the server.
  const failures = (await mapLimit(passes, 3, lookAt)).flat();

  const pageCount = `${targets.length} page${targets.length === 1 ? '' : 's'}`;
  print(`dev:look: ${pageCount} at ${widths.join(', ')} in ${schemes.join(' and ')}, ${((Date.now() - started) / 1000).toFixed(1)}s, in ${outDir}`);
  for (const failure of failures) console.error(`dev:look: ${failure}`);
  return failures.length ? 1 : 0;
}

await exitWith('dev:look', look);
