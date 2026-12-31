import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { fromRoot } from '../../src/lib/site-root.ts';

// The content root is fixed when the module loads, so each reading runs in its own process.
function snapshotIn(contentRoot: string): string[] {
  const module = pathToFileURL(fromRoot('src/lib/snapshot.ts')).href;
  const script = `const m = await import(${JSON.stringify(module)}); console.log(JSON.stringify(m.snapshotWriteups().map((w) => w.slug)));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: fromRoot('tests'),
    env: { ...process.env, SITE_CONTENT_ROOT: contentRoot },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('the snapshot reads the content root the build reads, from any working directory', () => {
  const writeups = 'tests/fixtures/content/writeups';
  const slugs = fs.readdirSync(fromRoot(writeups)).filter((name) => fs.existsSync(fromRoot(writeups, name, 'index.mdx')));
  assert.deepEqual(snapshotIn('tests/fixtures/content'), slugs.sort());
});
