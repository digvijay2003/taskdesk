import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstJsonObject } from './modeljson.ts';

test('firstJsonObject: the first object that parses, braces in prose and strings ignored', () => {
  assert.deepEqual(firstJsonObject('Edits {title}.\n{"a":1} and {b}'), { a: 1 }, 'braces before and after');
  assert.deepEqual(firstJsonObject('{"r":"a } inside"} tail }'), { r: 'a } inside' }, 'a brace inside a string');
  assert.deepEqual(firstJsonObject('{"q":"say \\"}\\" now"}'), { q: 'say "}" now' }, 'an escaped quote inside a string');
  assert.deepEqual(firstJsonObject('{"o":{"n":1}}'), { o: { n: 1 } }, 'nested');
  assert.deepEqual(firstJsonObject('```json\n{"a":1}\n```'), { a: 1 }, 'a fenced block');
  assert.deepEqual(firstJsonObject('Sure! {"a": 1} done'), { a: 1 }, 'prose without braces, as before');
  assert.deepEqual(firstJsonObject('use {x for now. {"a":1}'), { a: 1 }, 'a brace that never closes');
});

test('firstJsonObject: no object is null', () => {
  assert.equal(firstJsonObject(''), null);
  assert.equal(firstJsonObject('no json here'), null);
  assert.equal(firstJsonObject('{"a":'), null, 'a cut-off reply');
  assert.equal(firstJsonObject('[1, 2]'), null, 'only objects');
  assert.equal(firstJsonObject('{title} and {config}'), null, 'braces that are not JSON');
});

test('firstJsonObject: accept skips objects that are not the answer', () => {
  const hasModel = (o: Record<string, unknown>) => 'model' in o;
  assert.deepEqual(firstJsonObject('An empty {} here. {"model":"fast"}', hasModel), { model: 'fast' });
  assert.deepEqual(firstJsonObject('See {"x":1}, then {"model":"strong"}', hasModel), { model: 'strong' });
  assert.equal(firstJsonObject('{"x":1}', hasModel), null);
});

test('firstJsonObject: a reply with very many braces before the JSON stays cheap', () => {
  const noisy = `${'{'.repeat(5000)} {"a":1}`;
  const t = Date.now();
  firstJsonObject(noisy);
  assert.ok(Date.now() - t < 1000);
});
