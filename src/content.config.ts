import { defineCollection } from 'astro:content';
import path from 'node:path';
import { glob } from 'astro/loaders';
import { pagesSchema, writeupsSchema } from './generated/content-schema.ts';
import { contentRoot } from './lib/content-root.ts';

const pages = defineCollection({
  loader: glob({ pattern: '**/index.mdx', base: path.resolve(contentRoot, 'pages') }),
  schema: pagesSchema,
});

const writeups = defineCollection({
  loader: glob({ pattern: '**/index.mdx', base: path.resolve(contentRoot, 'writeups') }),
  schema: writeupsSchema,
});

export const collections = { pages, writeups };
