import { BRAND, SURFACE } from '../../src/lib/brand.ts';
import { rgb } from './helpers/colors.ts';
import { boxOf, expect, type Locator, type Page, test } from './helpers/test.ts';
import { FEATURED, WRITEUP } from './helpers/writeups.ts';

// Each test here measures a component's own styles, so it finds the component by its class.
const featuredCard = (page: Page) => page.locator('.project-card', { hasText: FEATURED.title });
// The home page's primary action.
const RESUME_BUTTON = '.button[href="/resume/"]';

async function expectFocusedColor(link: Locator, hex: string): Promise<void> {
  await link.focus();
  await expect(link).toHaveCSS('color', rgb(hex));
}

// The brand primary pair the page resolves on <html>.
async function expectBrandVars(page: Page, primary: string, deep: string): Promise<void> {
  const html = page.locator('html');
  await expect(html).toHaveCSS('--color-primary', new RegExp(`^${primary}$`, 'i'));
  await expect(html).toHaveCSS('--color-primary-deep', new RegExp(`^${deep}$`, 'i'));
}

// Astro merges a page's own sheet into its <style> in an order of its choosing, so the
// cascade rests on the layer order every sheet declares first, never on source order.
// Layers rank in the order their names first appear, in a statement or a block.
for (const path of ['/', '/contact/', '/portfolio/', '/resume/', '/education/']) {
  test(`${path} ranks its layers in the declared order`, async ({ page }) => {
    await page.goto(path);
    const order = await page.evaluate(() => {
      const names = [...document.styleSheets].flatMap((sheet) =>
        [...sheet.cssRules].flatMap((rule) => {
          if (rule instanceof CSSLayerStatementRule) return [...rule.nameList];
          return rule instanceof CSSLayerBlockRule ? [rule.name] : [];
        }),
      );
      return [...new Set(names)];
    });
    expect(order).toEqual(['tokens', 'base', 'components', 'pages']);
  });
}

test('a #fragment target lands below the sticky header', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(WRITEUP.path);
  const heading = page.getByRole('heading', { level: 2, name: WRITEUP.section });
  const id = await heading.getAttribute('id');
  expect(id, 'the first section heading has no id to link to').toBeTruthy();
  await page.goto(`${WRITEUP.path}#${id}`);

  const header = await boxOf(page.getByRole('banner'));
  expect((await boxOf(heading)).y).toBeGreaterThanOrEqual(header.y + header.height);
});

test('the nav underline animates without layout', async ({ page }) => {
  await page.goto('/resume/');
  const underline = (selector: string) =>
    page.locator(selector).evaluate((link) => {
      const style = getComputedStyle(link, '::after');
      return {
        property: style.transitionProperty,
        width: link.getBoundingClientRect().width,
        drawn: Number.parseFloat(style.width) * Number(style.scale.split(' ')[0] ?? 1),
      };
    });
  const current = await underline('.nav-link[aria-current="page"]');
  expect(current.property).toBe('scale');
  expect(current.drawn).toBeCloseTo(current.width, 0);
  const other = await underline('.nav-link[href="/about/"]');
  expect(other.drawn).toBe(0);
});

test('focus exposes the skip link', async ({ page }) => {
  await page.goto('/');

  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await skipLink.focus();
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();
  await expect(skipLink).toHaveCSS('outline-style', 'solid');
});

// The browser toolbar takes the page background of each scheme, so it blends into the
// page instead of staying brand navy in both.
test('theme-color names the page surface of each scheme', async ({ page }) => {
  await page.goto('/portfolio/');
  await expect(page.locator('meta[name="theme-color"][data-scheme="light"]')).toHaveAttribute('content', new RegExp(SURFACE.light, 'i'));
  await expect(page.locator('meta[name="theme-color"][data-scheme="dark"]')).toHaveAttribute('content', new RegExp(SURFACE.dark, 'i'));
});

// First paint never waits on a stylesheet request.
test('the whole stylesheet is inlined in one style element', async ({ page }) => {
  await page.goto('/portfolio/');
  await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(0);
  await expect(page.locator('head style')).toHaveCount(1);
});

test('light brand paint resolves on the root, the card links and the source link', async ({ page }) => {
  await page.goto('/portfolio/');
  await expectBrandVars(page, BRAND.navy, BRAND.navyDeep);

  await expectFocusedColor(featuredCard(page).getByRole('link', { name: FEATURED.title }), BRAND.navy);

  const sourceLink = page.locator('.source-link');
  await expectFocusedColor(sourceLink, BRAND.navyDeep);
  await expect(sourceLink).toHaveCSS('font-family', /Inter/);
});

test('dark brand paint stays legible in links, navigation, and primary actions', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');

  await expectBrandVars(page, BRAND.onDark.primary, BRAND.onDark.primaryDeep);

  const button = page.locator(RESUME_BUTTON);
  await expect(button).toHaveCSS('background-color', rgb(BRAND.onDark.primary));
  await expect(button).toHaveCSS('color', rgb(SURFACE.dark));

  await expectFocusedColor(featuredCard(page).getByRole('link', { name: FEATURED.title }), BRAND.onDark.primary);

  await page.goto('/resume/');
  await expect(page.locator('.nav-link[aria-current="page"]')).toHaveCSS('color', rgb(BRAND.onDark.primary));
});

// A control that rises on hover stays under the pointer: hovered half a pixel inside its
// bottom edge, where the lift could carry it out from under the pointer and loop, it holds
// still and stays hovered; pressed at that same point, it does not move, and the release
// follows its link.
for (const control of [
  {
    name: 'writeup card',
    path: '/portfolio/',
    target: '.project-card',
    text: FEATURED.title,
    lifted: '.card-surface',
    lift: '0px -2px',
    lands: /\/portfolio\/[^/]+\/$/,
  },
  { name: 'software card', path: '/portfolio/#software', target: '.software-card', text: 'npm i sitedrift', lifted: '.card-surface', lift: '0px -2px' },
  { name: 'primary button', path: '/', target: RESUME_BUTTON, text: '', lift: '0px -1px', lands: /\/resume\/$/ },
  { name: 'secondary button', path: '/', target: '.button.secondary', text: '', lift: '0px -1px', lands: /\/contact\/$/ },
]) {
  test(`a hovered or pressed ${control.name} does not shift`, async ({ page }) => {
    await page.goto(control.path);
    const target = page.locator(control.target, { hasText: control.text });
    // The element the lift moves: the card's surface, or the button itself.
    const lifted = control.lifted ? target.locator(control.lifted) : target;
    // Centered, so its bottom edge sits inside the viewport rather than on its last row of pixels.
    await target.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.mouse.move(0, 0);
    const resting = await boxOf(target);
    await page.mouse.move(resting.x + resting.width / 2, resting.y + resting.height - 0.5);
    await expect(lifted).toHaveCSS('translate', control.lift);

    const raised = await boxOf(lifted);
    const frames = await lifted.evaluate(async (element, hoverZone) => {
      const zone = element.closest(hoverZone) ?? element;
      const samples: { x: number; y: number; hovered: boolean }[] = [];
      for (let i = 0; i < 30; i++) {
        await new Promise(requestAnimationFrame);
        const rect = element.getBoundingClientRect();
        samples.push({ x: rect.x, y: rect.y, hovered: zone.matches(':hover') });
      }
      return samples;
    }, control.target);
    for (const frame of frames) expect(frame).toEqual({ x: expect.closeTo(raised.x, 1), y: expect.closeTo(raised.y, 1), hovered: true });

    await page.mouse.down();
    expect(await boxOf(lifted)).toEqual(raised);
    // The software card's links open other sites, so its press is released away from it.
    if (!control.lands) await page.mouse.move(0, 0);
    await page.mouse.up();
    if (control.lands) await expect(page).toHaveURL(control.lands);
  });
}

test('reduced motion disables smooth scrolling and transitions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
  const duration = await page.locator(RESUME_BUTTON).evaluate((element) => {
    const value = getComputedStyle(element).transitionDuration;
    return Math.max(...value.split(',').map((item) => Number.parseFloat(item) || 0));
  });
  expect(duration).toBeLessThanOrEqual(0.00001);
});

test('cover images fill their fixed media boxes', async ({ page }) => {
  await page.goto('/portfolio/');

  const dimensions = await featuredCard(page)
    .locator('.project-card-media')
    .evaluate((media) => {
      const image = media.querySelector('img');
      if (!image) throw new Error('Expected project image');

      const mediaRect = media.getBoundingClientRect();
      const imageRect = image.getBoundingClientRect();
      return {
        mediaWidth: mediaRect.width,
        mediaHeight: mediaRect.height,
        imageWidth: imageRect.width,
        imageHeight: imageRect.height,
        objectFit: getComputedStyle(image).objectFit,
      };
    });

  expect(dimensions.objectFit).toBe('cover');
  expect(dimensions.imageWidth).toBeCloseTo(dimensions.mediaWidth, 0);
  expect(dimensions.imageHeight).toBeCloseTo(dimensions.mediaHeight, 0);
});

test('sticky resume action remains fixed and centered', async ({ page }) => {
  await page.goto('/resume/');

  const button = page.locator('.sticky-button');
  await expect(button).toHaveCSS('position', 'fixed');
  const box = await boxOf(button);
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('the project sets no viewport');
  expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0);
});

test('forced colors preserve visible controls and focus', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Forced-colors emulation is Chromium-only in this suite.');
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/contact/');

  const input = page.getByLabel('Name', { exact: true });
  await input.focus();
  await expect(input).toHaveCSS('outline-style', 'solid');
  await expect(page.getByRole('button', { name: 'Send Message' })).toHaveCSS('border-style', 'solid');
});
