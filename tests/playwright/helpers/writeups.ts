// The writeups the browser specs open, picked from the synced content snapshot by what a test
// needs of them, so renaming one never breaks a gate and every locator names what it finds.
// The visual suite does not use these.

import { writeupPath } from '../../../src/lib/site-config.ts';
import { type SnapshotWriteup, snapshotWriteups } from '../../../src/lib/snapshot.ts';

const writeups = snapshotWriteups();

const missing = (what: string): never => {
  throw new Error(`no synced writeup ${what}; run \`mise run sync:content\` and check the vault`);
};

const page = ({ slug, data }: SnapshotWriteup) => ({ path: writeupPath(slug), title: String(data.title) });

// A section heading or an image's alt text in plain words, so the page shows it as written.
const sectionOf = ({ source }: SnapshotWriteup) => /^## ([\w ]+)$/m.exec(source)?.[1];
const imagesOf = ({ source }: SnapshotWriteup) => [...source.matchAll(/!\[([\w ]+)\]/g)].map(([, alt = '']) => alt);

const sectioned = writeups.find(sectionOf) ?? missing('has a section heading');
export const WRITEUP = { ...page(sectioned), section: sectionOf(sectioned) ?? '' };

// One with a card on the home page and the portfolio.
export const FEATURED = page(writeups.find(({ data }) => data.featured === true) ?? missing('is featured'));

// The one with the most images, and an image on it no other shares its alt text with.
const illustrated = writeups.toSorted((a, b) => imagesOf(b).length - imagesOf(a).length)[0] ?? missing('exists');
const image = imagesOf(illustrated).find((alt, _, all) => all.filter((other) => other === alt).length === 1) ?? missing('contains images');
export const ILLUSTRATED = { ...page(illustrated), image: `Open image: ${image}` };
