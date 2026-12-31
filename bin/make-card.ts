// Draws a social card: the home portrait beside the site's wording, in the brand card colors.

import fs from 'node:fs';
import { launchBrowser, renderCard } from 'branding-engine';
import sharp from 'sharp';
import { brandCardColors } from '../src/lib/brand.ts';
import { SITE, SITE_REPOSITORY } from '../src/lib/site-config.ts';
import { fromRoot } from '../src/lib/site-root.ts';
import { cli, usageError } from './lib/args.ts';

const CARDS = {
  // The Open Graph default.
  og: {
    file: 'public/assets/og/og-default.jpg',
    width: 1200,
    height: 630,
    photoWidth: 462,
    eyebrow: SITE.focus.join(' • '),
    name: SITE.owner,
    tagline: 'Hands-on security & infrastructure projects',
    meta: 'Technical Solutions Engineer • CCNA • Security+',
    url: SITE.domain,
  },
  // GitHub's social preview, uploaded by hand in the repository settings.
  social: {
    file: '.github/social-preview.png',
    width: 1280,
    height: 640,
    photoWidth: 480,
    eyebrow: 'GitHub • Open Source',
    name: SITE.domain,
    tagline: 'Source for my personal site',
    meta: 'Astro • TypeScript • Cloudflare Workers',
    url: `github.com/${SITE_REPOSITORY}`,
  },
};

const usage = `usage: node bin/make-card.ts ${Object.keys(CARDS).join('|')}`;
const [name = '', ...extra] = cli({ usage, allowPositionals: true }).positionals;
if (!Object.hasOwn(CARDS, name) || extra.length > 0) usageError(usage);

const { file, ...card } = CARDS[name as keyof typeof CARDS];
const outPath = fromRoot(file);
const browser = await launchBrowser();
try {
  await renderCard(browser, { ...card, colors: brandCardColors(), photoPath: fromRoot('src/content/pages/home/images/portrait.jpg'), outPath });
} finally {
  await browser.close();
}
// The engine writes PNG whatever the name; a JPEG of the photo is an eighth of the size.
if (file.endsWith('.jpg')) fs.writeFileSync(outPath, await sharp(outPath).jpeg({ quality: 85, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer());

console.log(`Wrote ${file} (${card.width}x${card.height})`);
