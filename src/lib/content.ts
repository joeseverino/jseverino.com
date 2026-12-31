import type { CollectionEntry } from 'astro:content';
import { getCollection } from 'astro:content';
import fs from 'node:fs';
import path from 'node:path';
import type { ImageMetadata } from 'astro';
import { contentRoot } from './content-root.ts';
import { isoDate } from './dates.ts';
import { site } from './site.ts';
import { readTechnologyGroups, type TechnologyGroup } from './technology-groups.ts';

export type Writeup = {
  slug: string;
  title: string;
  description: string;
  date: string;
  lastReviewed?: string | undefined;
  technologies: string[];
  heroImage: ImageMetadata | string;
  heroAlt: string;
  hasImages: boolean;
  entry: CollectionEntry<'writeups'>;
  featured: boolean;
  featuredOrder?: number | undefined;
};

export type PageContent = {
  slug: string;
  title: string;
  description: string;
  intro?: string | undefined;
  path: string;
  entry: CollectionEntry<'pages'>;
};

// The fields a page and a writeup both carry, read the same way.
function entryHeading(entry: CollectionEntry<'pages' | 'writeups'>): { slug: string; title: string; description: string } {
  return { slug: entry.id, title: entry.data.title, description: entry.data.description ?? '' };
}

const loadPages = () => getCollection('pages', (page) => import.meta.env.DEV || page.data.published);

function toPageContent(entry: CollectionEntry<'pages'>): PageContent {
  const heading = entryHeading(entry);
  return {
    ...heading,
    intro: entry.data.intro,
    path: entry.data.path || (heading.slug === 'home' ? '/' : `/${heading.slug}/`),
    entry,
  };
}

export async function getPage(slug: string): Promise<PageContent> {
  const page = (await loadPages()).find((entry) => entry.id === slug);
  if (!page) throw new Error(`Missing page content: ${slug}`);
  return toPageContent(page);
}

// Institution pages generated under `education/` by sync-content.
export async function getEducationInstitutions(): Promise<PageContent[]> {
  const pages = await loadPages();
  return pages.filter((entry) => entry.id.startsWith('education/')).map(toPageContent);
}

// Cached per file mtime: a build reads the catalog hundreds of times, and a dev edit still shows up.
let catalog: { mtimeMs: number; groups: TechnologyGroup[]; labels: Map<string, string> } | undefined;

function technologyCatalog() {
  const file = path.resolve(process.cwd(), contentRoot, 'technology-groups.md');
  const mtimeMs = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (catalog?.mtimeMs !== mtimeMs) {
    const groups = readTechnologyGroups(file);
    catalog = { mtimeMs, groups, labels: new Map(groups.flatMap((group) => group.tags.map((tag) => [tag.slug, tag.label]))) };
  }
  return catalog;
}

export function getTechnologyGroups(): TechnologyGroup[] {
  return technologyCatalog().groups;
}

function warnOnUnknownTechnologies(writeups: Writeup[]): void {
  const { labels } = technologyCatalog();
  const unknown = new Set(writeups.flatMap((writeup) => writeup.technologies)).difference(labels);
  if (unknown.size > 0) {
    const list = [...unknown].sort().join(', ');
    console.warn(`[technology-groups] Writeup frontmatter references tag slugs missing from ${contentRoot}/technology-groups.md: ${list}`);
  }
}

async function loadWriteups(): Promise<Writeup[]> {
  // Drafts render in `site dev --drafts` (a gitignored overlay) but never in a build.
  const entries = await getCollection('writeups', (entry) => import.meta.env.DEV || entry.data.published === true);

  const writeups = entries.map((entry) => {
    return {
      ...entryHeading(entry),
      date: entry.data.published_at ? isoDate(entry.data.published_at) : '',
      lastReviewed: entry.data.last_reviewed && isoDate(entry.data.last_reviewed),
      technologies: entry.data.technologies,
      heroImage: entry.data.cover_image ?? site.defaultOgImage,
      heroAlt: entry.data.cover_alt?.trim() || entry.data.title,
      hasImages: /!\[[^\]]*\]\(/.test(entry.body ?? ''),
      entry,
      featured: entry.data.featured,
      featuredOrder: entry.data.featured_order,
    } satisfies Writeup;
  });

  warnOnUnknownTechnologies(writeups);
  return writeups.sort((a, b) => b.date.localeCompare(a.date));
}

// One load for the build, so the unknown-tag warning prints once.
let loaded: Promise<Writeup[]> | undefined;
export const getWriteups = (): Promise<Writeup[]> => (loaded ??= loadWriteups());

// By featured order, then newest first as getWriteups returns them.
export async function getFeaturedWriteups(): Promise<Writeup[]> {
  return (await getWriteups())
    .filter((writeup) => writeup.featured)
    .sort((a, b) => (a.featuredOrder ?? Number.MAX_VALUE) - (b.featuredOrder ?? Number.MAX_VALUE));
}

export async function getAllTags(): Promise<{ slug: string; label: string; count: number }[]> {
  const uses = Map.groupBy(
    (await getWriteups()).flatMap((writeup) => writeup.technologies),
    (tag) => tag,
  );
  return Array.from(uses, ([slug, { length: count }]) => ({ slug, label: titleCase(slug), count })).sort((a, b) => a.label.localeCompare(b.label));
}

export function titleCase(value: string): string {
  const label = technologyCatalog().labels.get(value);
  if (label) return label;

  return value
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

// 'YYYY-MM-DD' -> 'June 17, 2026'.
export function formatDate(value: string): string {
  return value ? Temporal.PlainDate.from(value).toLocaleString('en-US', { dateStyle: 'long' }) : '';
}

const plural = new Intl.PluralRules('en-US');

// '1 project', '3 projects'.
export const projectCount = (count: number): string => `${count} ${plural.select(count) === 'one' ? 'project' : 'projects'}`;
