import test from 'node:test';
import assert from 'node:assert/strict';
import { convolve, fftConvolve, firFilter, sosFilter, sosFiltFilt } from '../src/dsp/filter.js';
import { groupDelay, impulseResponse, stepResponse } from '../src/dsp/response.js';
import { roots } from '../src/dsp/roots.js';
import { close, fixture, near, rng } from './helpers.js';

const ref = fixture('filter');

test('convolution of short lists by hand', () => {
  close(convolve([1, 2, 3], [1, 1]), [1, 3, 5, 3], 0);
  close(fftConvolve([1, 2, 3], [1, 1]), [1, 3, 5, 3], 1e-12);
});

test('overlap-add FFT convolution agrees with direct convolution', () => {
  const r = rng(5);
  for (const [n, m] of [[1, 1], [10, 3], [1000, 129], [5000, 512], [70, 300]]) {
    const x = Array.from({ length: n }, () => r() - 0.5);
    const h = Array.from({ length: m }, () => r() - 0.5);
    close(fftConvolve(x, h), convolve(x, h), 1e-10, `${n}*${m}`);
  }
});

test('FIR filtering matches scipy.signal.lfilter', () => {
  close(firFilter(ref.fir.h, ref.fir.x), ref.fir.y, 1e-12);
});

test('biquad filtering matches sosfilt, and forward-backward matches sosfiltfilt', () => {
  for (const c of ref.sos) {
    close(sosFilter(c.sos, c.x), c.y, 1e-10, c.name);
    close(sosFiltFilt(c.sos, c.x), c.zeroPhase, 1e-9, `${c.name} zero-phase`);
  }
});

test('group delay matches scipy.signal.group_delay', () => {
  for (const c of ref.sos) close(groupDelay({ sos: c.sos }, c.gdFreq, 8000), c.gd, 1e-6, c.name);
});

test('a symmetric FIR filter delays every frequency by half its length', () => {
  const taps = Float64Array.from([1, 2, 3, 2, 1]);
  close(groupDelay({ taps }, [10, 500, 1500], 8000), [2, 2, 2], 1e-9);
});

test('impulse and step responses', () => {
  // y[n] = x[n] + 0.5·y[n-1]
  const filter = { sos: [[1, 0, 0, 1, -0.5, 0]] };
  close(impulseResponse(filter, 4), [1, 0.5, 0.25, 0.125], 1e-15);
  close(stepResponse(filter, 4), [1, 1.5, 1.75, 1.875], 1e-15);
});

test('polynomial roots match numpy.roots', () => {
  for (const c of fixture('roots').cases) {
    const found = roots(c.coefficients).map((v) => [v.re, v.im]);
    assert.equal(found.length, c.roots.length, c.name);
    for (const [re, im] of c.roots) {
      const d = Math.min(...found.map((v) => Math.hypot(v[0] - re, v[1] - im)));
      near(d, 0, 1e-6 * Math.max(1, Math.hypot(re, im)), `${c.name} root ${re},${im}`);
    }
  }
});

test('leading and trailing zero coefficients are handled', () => {
  assert.equal(roots([0, 0, 1, -1]).length, 1);
  const r = roots([1, -2, 0]);
  near(Math.min(...r.map((v) => Math.hypot(v.re, v.im))), 0, 1e-12);
  assert.equal(roots([0, 0]).length, 0);
});
