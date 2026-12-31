import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import { createEducationSource, createVaultSource, isConflictCopy } from '../../bin/content-sync/source-adapters.ts';
import { tempDir, write } from './helpers/fs.ts';

const exported = {
  ok: true,
  institutions: [
    {
      doc_id: 'inst-1',
      institution: 'Example Institute',
      slug: 'example-institute',
      description: 'A test institute.',
      courses: [{ doc_id: 'c-1', code: 'CS 101', title: 'Intro', short_title: 'Intro', term: 'Fall 2024', status: 'completed', site_bullets: '- one' }],
    },
  ],
};

let dir: string;
// A file in this test's directory, a value written as JSON.
const fileIn = (name: string, body: unknown): string => {
  const file = path.join(dir, name);
  write(file, typeof body === 'string' ? body : JSON.stringify(body));
  return file;
};
const loadFrom = (file: string) => createEducationSource({ file }).load();

beforeEach(() => {
  dir = tempDir('source-adapters-');
});

describe('an export file', () => {
  test('loads, with fields the site does not read left in place', async () => {
    const dataset = await loadFrom(fileIn('export.json', exported));
    assert.equal(dataset.institutions[0]?.courses[0]?.code, 'CS 101');
  });

  test('is read once', async () => {
    const file = fileIn('export.json', exported);
    const source = createEducationSource({ file });
    const first = await source.load();
    fs.writeFileSync(file, 'not json');
    assert.equal(await source.load(), first);
  });

  test('is held to the published schema', async () => {
    await assert.rejects(loadFrom(fileIn('missing.json', { ok: true })), /missing institutions/);
    const badStatus = structuredClone(exported);
    (badStatus.institutions[0]?.courses[0] as { status: string }).status = 'dropped';
    await assert.rejects(loadFrom(fileIn('status.json', badStatus)), /\$\.institutions\[0\]\.courses\[0\]\.status: must be one of/);
  });

  test('that reports a failure says what failed', async () => {
    await assert.rejects(
      loadFrom(fileIn('failed.json', { ok: false, errors: ['vault not found', 'no courses'] })),
      /reports:\n {2}vault not found\n {2}no courses/,
    );
  });

  test('that is not JSON is named', async () => {
    const file = fileIn('text.json', 'nope');
    await assert.rejects(loadFrom(file), new RegExp(`${RegExp.escape(file)} is not JSON`));
  });
});

describe('the export command', () => {
  // A stand-in for the vault MCP's CLI, found first on PATH.
  const path0 = process.env.PATH;
  beforeEach(() => {
    process.env.PATH = `${dir}${path.delimiter}${path0}`;
  });
  const exporter = (body: string) => {
    fs.chmodSync(fileIn('severino-vault-mcp', `#!/bin/sh\n${body}\n`), 0o755);
    return createEducationSource().load();
  };

  test('is the default when no file is given, and its output is held to the same schema', async () => {
    assert.equal((await exporter(`cat <<'JSON'\n${JSON.stringify(exported)}\nJSON`)).institutions.length, 1);
    await assert.rejects(exporter(`echo '{"ok":true,"institutions":[{"slug":"x"}]}'`), /missing institution/);
  });

  test('that fails with a report names the report, and one that fails silently names the exit', async () => {
    await assert.rejects(exporter(`echo '{"ok":false,"errors":["vault locked"]}'; exit 1`), /education export failed[\s\S]*vault locked/);
    await assert.rejects(exporter('echo oops >&2; exit 3'), /education export failed[\s\S]*oops/);
  });
});

test('conflict copies: a numbered suffix before the extension or at the end of a name', () => {
  for (const name of ['home 2.md', 'some-writeup 2', 'index 13.md']) assert.equal(isConflictCopy(name), true, name);
  for (const name of ['home.md', 'vsftpd-2-3-4', 'some-writeup', 'v2.md']) assert.equal(isConflictCopy(name), false, name);
});

test('vault source: iCloud conflict copies never become slugs', async () => {
  for (const folder of ['05 Writeups/foo', '05 Writeups/foo 2', '06 Pages/home', '06 Pages/home 2']) {
    fileIn(`${folder}/index.md`, '---\npublished: true\n---\nBody\n');
  }
  const source = createVaultSource({ vaultRoot: dir });
  assert.deepEqual(
    (await source.writeups()).map((entry) => entry.slug),
    ['foo'],
  );
  assert.deepEqual(
    (await source.pages()).map((entry) => entry.slug),
    ['home'],
  );
});
