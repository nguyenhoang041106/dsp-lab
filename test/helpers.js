import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

/** Assert that two number lists agree within an absolute tolerance. */
export function close(actual, expected, tol, label = '') {
  // Single numbers have no length, and a loop over none of them checks nothing.
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', `${label} should be a number`);
    return near(actual, expected, tol, label);
  }
  assert.equal(actual.length, expected.length, `${label} length`);
  for (let i = 0; i < expected.length; i++) {
    const d = Math.abs(actual[i] - expected[i]);
    assert.ok(d <= tol, `${label}[${i}]: got ${actual[i]}, expected ${expected[i]} (off by ${d})`);
  }
}

export function near(actual, expected, tol, label = '') {
  assert.ok(Math.abs(actual - expected) <= tol,
    `${label}: got ${actual}, expected ${expected} within ${tol}`);
}

/** Small seeded generator so random tests repeat exactly. */
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
