import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertMatches, type JsonSchema, validate } from '../../bin/lib/json-schema.ts';

test('a problem names the path and the unexpected property', () => {
  const schema: JsonSchema = { type: 'object', properties: { rules: { type: 'array', items: { type: 'object', additionalProperties: false } } } };
  assert.deepEqual(validate(schema, { rules: [{}, { extra: 1 }] }), ['$.rules[1]: unexpected property extra']);
});

test('a keyword the validator does not know is an error, not ignored', () => {
  assert.throws(() => validate({ type: 'string', minLenght: 2 }, 'x'), /keyword.*minLenght/);
});

test('assertMatches throws with the label and every problem', () => {
  assert.throws(
    () => assertMatches({ type: 'object', required: ['a', 'b'] }, {}, 'repo.json'),
    /^Error: repo\.json does not match its schema:\n {2}\$: missing a\n {2}\$: missing b$/,
  );
});
