import { expect, type Page, test, withoutTurnstile } from './helpers/test.ts';

// Runs against the fixture build (tests/fixtures/content), never real content.
// After an intended change, re-baseline with `mise run browser:visual --update-snapshots`.
// A component baseline shoots that component alone, so its test finds it by its class.

const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;
const MOBILE_VIEWPORT = { width: 412, height: 880 } as const;

const WRITEUP = '/portfolio/network-lab/'; // cover, figure, table
const TERMINAL_WRITEUP = '/portfolio/detection-pipeline/';
const TAG = '/tag/docker/'; // shared by two fixture writeups

async function open(page: Page, path: string, viewport: { width: number; height: number } = DESKTOP_VIEWPORT) {
  await page.setViewportSize(viewport);
  await page.goto(path);
}

async function expectContactScreenshot(page: Page, name: string): Promise<void> {
  await withoutTurnstile(page);
  await open(page, '/contact/');
  await expect(page.getByRole('button', { name: 'Send Message' })).toBeVisible();
  await expect(page).toHaveScreenshot(name);
}

test.describe('visual regression', () => {
  test('home page (desktop)', async ({ page }) => {
    await open(page, '/');
    await expect(page).toHaveScreenshot('home-desktop.png');
  });

  test('home page (mobile)', async ({ page }) => {
    await open(page, '/', MOBILE_VIEWPORT);
    await expect(page).toHaveScreenshot('home-mobile.png');
  });

  test('mobile nav open', async ({ page }) => {
    await open(page, '/', MOBILE_VIEWPORT);
    await page.getByRole('button', { name: 'Menu' }).click();
    const nav = page.getByRole('navigation', { name: 'Mobile' });
    await expect(nav).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-nav-open.png');
  });

  test('writeup page (desktop)', async ({ page }) => {
    await open(page, WRITEUP);
    await expect(page).toHaveScreenshot('writeup-desktop.png');
  });

  test('contact page (desktop)', async ({ page }) => {
    await expectContactScreenshot(page, 'contact-desktop.png');
  });

  test('portfolio archive open (desktop)', async ({ page }) => {
    await open(page, '/portfolio/');
    await page.getByText('Browse by technology').click();
    await expect(page.locator('.archive-taxonomy')).toBeVisible();
    await expect(page).toHaveScreenshot('portfolio-archive-open.png');
  });

  // Full-page so featured cards and the compact list are both covered.
  test('portfolio software tab (desktop)', async ({ page }) => {
    await open(page, '/portfolio/#software');
    await expect(page.getByRole('tabpanel', { name: 'Software' })).toBeVisible();
    await expect(page).toHaveScreenshot('portfolio-software-desktop.png', { fullPage: true });
  });

  test('portfolio software tab (mobile)', async ({ page }) => {
    await open(page, '/portfolio/#software', MOBILE_VIEWPORT);
    await expect(page.getByRole('tabpanel', { name: 'Software' })).toBeVisible();
    await expect(page).toHaveScreenshot('portfolio-software-mobile.png', { fullPage: true });
  });

  test('tag page (desktop)', async ({ page }) => {
    await open(page, TAG);
    await expect(page).toHaveScreenshot('tag-docker-desktop.png');
  });

  test('table block', async ({ page }) => {
    await open(page, WRITEUP);
    await expect(page.locator('.table-figure')).toHaveScreenshot('table-block.png');
  });

  test('terminal block', async ({ page }) => {
    await open(page, TERMINAL_WRITEUP);
    await expect(page.locator('.terminal-block')).toHaveScreenshot('terminal-block.png');
  });

  test('resume sticky action', async ({ page }) => {
    await open(page, '/resume/');
    await expect(page).toHaveScreenshot('resume-sticky-action.png');
  });

  // Dark flips tokens in the same stylesheet; these baselines pin the resolved palette.
  test.describe('dark', () => {
    test.use({ colorScheme: 'dark' });

    test('home page (dark)', async ({ page }) => {
      await open(page, '/');
      await expect(page).toHaveScreenshot('home-desktop-dark.png');
    });

    test('writeup page (dark)', async ({ page }) => {
      await open(page, WRITEUP);
      await expect(page).toHaveScreenshot('writeup-desktop-dark.png');
    });

    test('contact page (dark)', async ({ page }) => {
      await expectContactScreenshot(page, 'contact-desktop-dark.png');
    });

    test('table block (dark)', async ({ page }) => {
      await open(page, WRITEUP);
      await expect(page.locator('.table-figure')).toHaveScreenshot('table-block-dark.png');
    });

    test('terminal block (dark)', async ({ page }) => {
      await open(page, TERMINAL_WRITEUP);
      await expect(page.locator('.terminal-block')).toHaveScreenshot('terminal-block-dark.png');
    });

    test('footer theme control (dark)', async ({ page }) => {
      await open(page, '/');
      await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
      await expect(page.locator('.footer-inner')).toHaveScreenshot('footer-dark.png');
    });
  });
});
