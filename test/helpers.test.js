// The checks themselves must be able to fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { close, near } from './helpers.js';

test('close and near fail on wrong numbers, single or in lists', () => {
  assert.throws(() => close(0, 999, 1e-9));
  assert.throws(() => close([1, 2], [1, 3], 1e-9));
  assert.throws(() => close(1, [1], 1e-9));
  assert.throws(() => near(0, 999, 1e-9));
  assert.throws(() => near(NaN, 0, 1));
  close(2, 2, 0);
  close([1, 2], [1, 2], 0);
});
