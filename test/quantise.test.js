import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quantiseValues, quantiseFilter, directForm, poleRadius, isStable, gainChangeDb } from '../src/dsp/quantise.js';
import { designIir } from '../src/dsp/iir.js';
import { freqResponse, impulseResponse } from '../src/dsp/response.js';

const list = (a) => Array.from(a);

test('fixed point keeps the bits left after the largest value has its integer part', () => {
  // 8 bits, largest magnitude 1.5: sign + 1 integer bit leaves 6 fraction bits.
  assert.deepEqual(list(quantiseValues([1.5, 0.3, -0.011], 8)), [1.5, 19 / 64, -1 / 64]);
  // All below 1: 7 fraction bits.
  assert.deepEqual(list(quantiseValues([0.3, -0.5], 8)), [38 / 128, -0.5]);
  // Small values are scaled up to use the whole word.
  assert.deepEqual(list(quantiseValues([0.01, 0.003], 8)), [82 / 8192, 25 / 8192]);
  // A value that would round up past the largest integer takes one bit less.
  assert.deepEqual(list(quantiseValues([0.999], 8)), [1]);
  assert.deepEqual(list(quantiseValues([0, 0], 8)), [0, 0]);
});

test('float32 rounds to single precision', () => {
  assert.deepEqual(list(quantiseValues([0.1], 'float32')), [Math.fround(0.1)]);
});

test('rounding error is at most half a step', () => {
  const values = Array.from({ length: 200 }, (_, i) => Math.sin(i * 1.7) * 3.2);
  const q = quantiseValues(values, 16); // 2 integer bits, 13 fraction bits
  values.forEach((v, i) => assert.ok(Math.abs(v - q[i]) <= 2 ** -14, `${v} -> ${q[i]}`));
});

test('multiplying the sections out gives the same response', () => {
  const { sos } = designIir({ family: 'butter', type: 'lowpass', cutoff: 1000, fs: 8000, order: 5 });
  const freqs = [0, 300, 1000, 2000, 3500];
  const a = freqResponse({ sos }, freqs, 8000), b = freqResponse({ direct: directForm(sos) }, freqs, 8000);
  freqs.forEach((_, i) => assert.ok(Math.hypot(a.re[i] - b.re[i], a.im[i] - b.im[i]) < 1e-12));
});

test('a narrow high-order filter survives 16 bits as biquads but not as one polynomial', () => {
  const filter = { sos: designIir({ family: 'butter', type: 'lowpass', cutoff: 400, fs: 8000, order: 10 }).sos };
  assert.ok(poleRadius(filter) < 1);
  assert.ok(poleRadius(quantiseFilter(filter, 16)) < 1, 'biquads should stay stable');
  assert.ok(poleRadius(quantiseFilter({ direct: directForm(filter.sos) }, 16)) > 1, 'direct form should not');
});

test('an FIR filter has no poles to lose, and its taps share one scale', () => {
  const q = quantiseFilter({ taps: Float64Array.from([0.25, 0.5, 0.25]) }, 8);
  assert.deepEqual(list(q.taps), [0.25, 0.5, 0.25]);
  assert.equal(poleRadius(q), 0);
});

test('a pole on the unit circle counts as unstable, whichever way the last digit falls', () => {
  // A third-order lowpass rounded to 12 bits: a sums to exactly 0, so z = 1 is a pole.
  const onCircle = { direct: { b: [1], a: [1, -2.8984375, 2.80859375, -0.91015625, 0] } };
  assert.equal(isStable(onCircle), false);
  const narrow = designIir({ family: 'butter', type: 'lowpass', cutoff: 2, fs: 192000, order: 8 });
  assert.equal(isStable(narrow), true, 'a pole very near the circle is still stable');
  assert.equal(isStable({ taps: Float64Array.from([1, 1]) }), true);
});

test('a filter written as one polynomial has the same impulse response', () => {
  const { sos } = designIir({ family: 'cheby1', type: 'lowpass', cutoff: 1000, fs: 8000, order: 5 });
  const a = impulseResponse({ sos }, 100), b = impulseResponse({ direct: directForm(sos) }, 100);
  a.forEach((v, n) => assert.ok(Math.abs(v - b[n]) < 1e-12, `sample ${n}: ${v} and ${b[n]}`));
});

test('gain change is the largest difference in dB where the filter still lets something through', () => {
  const taps = Float64Array.from([0.25, 0.5, 0.25]);
  assert.equal(gainChangeDb({ taps }, { taps }, 8000), 0);
  assert.ok(Math.abs(gainChangeDb({ taps }, { taps: taps.map((v) => v * 2) }, 8000) - 20 * Math.log10(2)) < 1e-9);
});
