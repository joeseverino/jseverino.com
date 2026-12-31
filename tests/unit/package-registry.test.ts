import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type GetJson, lookup, snapshotPackages } from '../../bin/lib/package-registry.ts';

const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-month';

const registry = (overrides: Record<string, unknown> = {}): GetJson =>
  (async (url: string) => {
    const answers: Record<string, unknown> = {
      'https://registry.npmjs.org/alpha': { 'dist-tags': { latest: '1.2.3' } },
      [`${DOWNLOADS}/alpha`]: { downloads: 41 },
      'https://registry.npmjs.org/beta': { 'dist-tags': { latest: '0.4.0' } },
      [`${DOWNLOADS}/beta`]: { downloads: 352 },
      ...overrides,
    };
    if (!(url in answers)) throw new Error(`HTTP 404: ${url}`);
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    return answer;
  }) as GetJson;

describe('lookup', () => {
  test('reads the latest version and the monthly downloads', async () => {
    assert.deepEqual(await lookup('beta', registry()), { version: '0.4.0', downloadsPerMonth: 352 });
  });

  test('rejects a missing version and a non-numeric download count', async () => {
    const missing = /missing a version or download count/;
    await assert.rejects(lookup('beta', registry({ 'https://registry.npmjs.org/beta': {} })), missing);
    await assert.rejects(lookup('beta', registry({ [`${DOWNLOADS}/beta`]: { downloads: 'many' } })), missing);
  });
});

describe('snapshotPackages', () => {
  const names = ['beta', 'alpha'];

  test('keys every package by name, sorted, with the date', async () => {
    const result = await snapshotPackages(names, { getJson: registry(), today: '2026-10-05' });
    assert.ok(result.ok);
    assert.equal(
      JSON.stringify(result.snapshot),
      JSON.stringify({
        generatedAt: '2026-10-05',
        packages: { alpha: { version: '1.2.3', downloadsPerMonth: 41 }, beta: { version: '0.4.0', downloadsPerMonth: 352 } },
      }),
    );
  });

  test('one failed lookup fails the whole snapshot and names it', async () => {
    const result = await snapshotPackages(names, { getJson: registry({ 'https://registry.npmjs.org/alpha': new Error('registry down') }) });
    assert.ok(!result.ok);
    assert.deepEqual(result.failures, ['alpha: registry down']);
  });
});
