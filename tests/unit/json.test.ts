import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { readJson, writeJson } from '../../src/lib/json.ts';
import { tempDir } from './helpers/fs.ts';

test('writeJson creates the directory, ends the file in a newline, and round-trips through readJson', () => {
  const file = path.join(tempDir('json-'), 'nested', 'out.json');
  writeJson(file, { count: 2 });
  assert.ok(fs.readFileSync(file, 'utf8').endsWith('}\n'));
  assert.deepEqual(readJson(file), { count: 2 });
});
