// Writers and readers of the build output must agree on these directories, or a verifier inspects a stale tree.
// The layout is Cloudflare's Build Output Specification, which the adapter's Vite plugin writes and
// `cf` deploys. Package-free CI jobs import this file, so it names the paths itself, and
// tests/unit/deploy-workflow.test.ts holds them to @cloudflare/build-output-utils' own.
import fs from 'node:fs';
import path from 'node:path';

// Everything a deploy ships: the Worker, its config and its assets. CI hands this tree to the deploy.
export const buildOutputDir = '.cloudflare/output';
// The static site the assets layer serves: every page, image, _headers and _redirects.
export const buildOutDir = `${buildOutputDir}/v1/workers/default/assets`;
// The _headers template bin/build-csp.ts fills. Beside the versioned tree, so it is never deployed,
// and a later run on the same build (the preview wrap) fills it again.
export const headersTemplate = `${buildOutputDir}/_headers.template`;

// The most recent build output, or null when nothing has been built.
export function resolveBuiltDir(siteRoot: string): string | null {
  const dir = path.join(siteRoot, buildOutDir);
  return fs.existsSync(dir) ? dir : null;
}
