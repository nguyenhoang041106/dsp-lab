import test from 'node:test';
import assert from 'node:assert/strict';
import { designIir, iirOrder } from '../src/dsp/iir.js';
import { ellipticK, sn } from '../src/dsp/elliptic.js';
import { freqResponse } from '../src/dsp/response.js';
import { close, fixture, near } from './helpers.js';

const ref = fixture('iir');

/** Every point of `expected` has its own partner in `actual`. */
function samePoints(actual, expected, tol, label) {
  assert.equal(actual.length, expected.length, `${label} count`);
  const left = actual.map((v) => [v.re, v.im]);
  for (const [re, im] of expected) {
    let best = 0;
    left.forEach((v, i) => {
      if (Math.hypot(v[0] - re, v[1] - im) < Math.hypot(left[best][0] - re, left[best][1] - im)) best = i;
    });
    const d = Math.hypot(left[best][0] - re, left[best][1] - im);
    assert.ok(d <= tol, `${label}: no match for ${re} + ${im}i (nearest is ${d} away)`);
    left.splice(best, 1);
  }
}

test('complete elliptic integral and Jacobi sn match tabulated values', () => {
  near(ellipticK(0), Math.PI / 2, 1e-15);
  near(ellipticK(Math.SQRT1_2), 1.8540746773013719, 1e-12); // K(m = 0.5)
  // sn(K) = 1 and sn(K/2) = 1/sqrt(1 + k')
  for (const k of [0.1, 0.5, 0.9, 0.999]) {
    near(sn({ re: 1, im: 0 }, k).re, 1, 1e-12, `sn(K) k=${k}`);
    near(sn({ re: 0.5, im: 0 }, k).re, 1 / Math.sqrt(1 + Math.sqrt(1 - k * k)), 1e-12, `sn(K/2) k=${k}`);
  }
});

test('poles, zeros and gain match SciPy for every family, shape and order', () => {
  for (const c of ref.designs) {
    const label = `${c.family} ${c.type} n=${c.order}`;
    const d = designIir({ ...c, rp: c.rp ?? undefined, rs: c.rs ?? undefined });
    samePoints(d.zpk.z, c.z, 1e-7, `${label} zeros`);
    samePoints(d.zpk.p, c.p, 1e-8, `${label} poles`);
    near(d.zpk.k / c.k, 1, 1e-7, `${label} gain`);
  }
});

test('the biquad cascade has the same frequency response as SciPy', () => {
  for (const c of ref.designs) {
    const label = `${c.family} ${c.type} n=${c.order}`;
    const d = designIir({ ...c, rp: c.rp ?? undefined, rs: c.rs ?? undefined });
    assert.equal(d.sos.length, c.sections, `${label} sections`);
    const h = freqResponse(d, c.freq, c.fs);
    close(h.re, c.h.map((v) => v[0]), 1e-7, `${label} re`);
    close(h.im, c.h.map((v) => v[1]), 1e-7, `${label} im`);
  }
});

test('textbook gains hold at the band edges', () => {
  const base = { type: 'lowpass', cutoff: 1000, fs: 8000, order: 6 };
  const gain = (d, f) => {
    const h = freqResponse(d, [f], 8000);
    return 20 * Math.log10(Math.hypot(h.re[0], h.im[0]));
  };
  near(gain(designIir({ ...base, family: 'butter' }), 1000), -10 * Math.log10(2), 1e-9, 'butter');
  near(gain(designIir({ ...base, family: 'cheby1', rp: 2 }), 1000), -2, 1e-9, 'cheby1');
  near(gain(designIir({ ...base, family: 'cheby2', rs: 50 }), 1000), -50, 1e-7, 'cheby2');
  near(gain(designIir({ ...base, family: 'ellip', rp: 1, rs: 50 }), 1000), -1, 1e-7, 'ellip');
});

test('every designed pole is inside the unit circle, even at high order and narrow bands', () => {
  for (const family of ['butter', 'cheby1', 'cheby2', 'ellip']) {
    const d = designIir({ family, type: 'bandpass', cutoff: [1000, 1020], fs: 48000, order: 12,
      rp: 1, rs: 60 });
    for (const p of d.zpk.p) assert.ok(Math.hypot(p.re, p.im) < 1, `${family} pole ${p.re},${p.im}`);
  }
});

test('order estimates match SciPy (buttord, cheb1ord, cheb2ord, ellipord)', () => {
  for (const c of ref.orders) {
    const label = `${c.family} ${c.type} ${c.rp}/${c.rs}`;
    const r = iirOrder(c);
    assert.equal(r.order, c.order, label);
    close([r.cutoff].flat(), [c.cutoff].flat(), 1e-6, label);
  }
});

test('impossible requests are refused with a reason', () => {
  const base = { family: 'butter', type: 'lowpass', cutoff: 1000, fs: 8000, order: 4 };
  assert.throws(() => designIir({ ...base, cutoff: 5000 }), /between/);
  assert.throws(() => designIir({ ...base, order: 0 }), /order/i);
  assert.throws(() => designIir({ ...base, family: 'ellip', rp: 3, rs: 2 }), /attenuation/i);
  assert.throws(() => designIir({ ...base, family: 'bessel' }), /family/i);
  assert.throws(() => iirOrder({ ...base, passEdge: 1000, stopEdge: 900, rp: 1, rs: 40 }), /stop/i);
});
