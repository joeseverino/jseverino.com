import assert from 'node:assert/strict';
import { test } from 'node:test';

import { positiveInt } from '../../bin/lib/args.ts';
import { run } from '../../bin/lib/run.ts';
import { siteRoot } from '../../src/lib/site-root.ts';

test('a mistyped flag, or a positional the script does not take, exits 2 before it does any work', async () => {
  for (const [arg, problem] of [
    ['--chek', /Unknown option '--chek'/],
    ['stray', /Unexpected argument 'stray'/],
  ] as const) {
    const result = await run(process.execPath, ['bin/sync-contact-openapi.ts', arg], { cwd: siteRoot });
    assert.equal(result.code, 2);
    assert.match(result.stderr, problem);
    assert.equal(result.stdout, '');
  }
});

test('positiveInt reads a whole number at or above the floor, and anything else as undefined', () => {
  assert.equal(positiveInt('3'), 3);
  assert.equal(positiveInt('390', 200), 390);
  for (const value of ['0', '-1', '1.5', '', 'ten']) assert.equal(positiveInt(value), undefined, value);
  assert.equal(positiveInt('199', 200), undefined);
});
