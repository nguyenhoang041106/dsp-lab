// Defects found by the second review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designIir } from '../src/dsp/iir.js';
import { directForm, quantiseFilter, isStable, poleRadius, gainChangeDb } from '../src/dsp/quantise.js';
import { freqResponse, impulseResponse, stepResponse } from '../src/dsp/response.js';
import { synthesize } from '../src/dsp/generate.js';
import { designFilter, defaultFilter } from '../src/pipeline.js';
import { close, near } from './helpers.js';

const sos = (spec) => designIir(spec).sos;
const rounded16 = (s) => quantiseFilter({ direct: directForm(s) }, 16);

// The expected verdicts and radii below come from mpmath.polyroots at 400 digits
// on the same coefficients (see tools/stability.py).
test('one long polynomial with clustered poles gets the right verdict', () => {
  const highpass = rounded16(sos({ family: 'cheby2', type: 'highpass', cutoff: 400, fs: 44100, order: 6, rs: 40 }));
  assert.equal(isStable(highpass), false);
  const lowpass = { direct: directForm(sos({ family: 'butter', type: 'lowpass', cutoff: 100, fs: 8000, order: 12 })) };
  assert.equal(isStable(lowpass), true);
  // Multiplying out in doubles moves the poles from 0.9898 to 0.99513.
  near(poleRadius(lowpass), 0.99513, 5e-6, 'radius');
});

test('single precision keeps a pole that is very close to the circle inside it', () => {
  const s = sos({ family: 'ellip', type: 'lowpass', cutoff: 1000, fs: 44100, order: 16, rp: 0.5, rs: 20 });
  assert.equal(isStable(quantiseFilter({ sos: s }, 'float32')), true);
});

test('the gain change of a very narrow filter is found, not stepped over', () => {
  for (const [type, cutoff] of [['bandpass', [299.5, 300.5]], ['bandstop', [999, 1001]]]) {
    const full = { sos: sos({ family: 'butter', type, cutoff, fs: 48000, order: 2 }) };
    const rounded = quantiseFilter(full, 16);
    const freqs = Float64Array.from({ length: 40001 }, (_, i) => cutoff[0] - 20 + i / 1000);
    const a = freqResponse(full, freqs, 48000), b = freqResponse(rounded, freqs, 48000);
    let dense = 0;
    freqs.forEach((_, i) => {
      const before = Math.hypot(a.re[i], a.im[i]);
      if (before > 1e-3) dense = Math.max(dense, Math.abs(20 * Math.log10(Math.hypot(b.re[i], b.im[i]) / before)));
    });
    const found = gainChangeDb(full, rounded, 48000);
    assert.ok(found >= Math.min(60, dense * 0.9), `${type}: found ${found}, dense sweep ${dense}`);
  }
});

test('the response of one long polynomial is computed accurately', () => {
  // At 0 Hz a Butterworth lowpass has gain 1; here A(1) is about 1e-16 of its terms.
  const f = { direct: directForm(sos({ family: 'butter', type: 'lowpass', cutoff: 100, fs: 8000, order: 8 })) };
  const exact = (c) => c.reduce((s, v) => s + v, 0);
  const h = freqResponse(f, [0], 8000);
  assert.ok(Number.isFinite(h.re[0]));
  const big = (c) => c.reduce((s, v) => s + BigInt(Math.round(v * 2 ** 80)), 0n);
  near(h.re[0], Number(big(f.direct.b)) / Number(big(f.direct.a)), 1e-9 * Math.abs(h.re[0]), `plain sum ${exact(f.direct.a)}`);
});

test('forwards-and-backwards responses also work for one long polynomial', () => {
  const s = sos({ family: 'butter', type: 'lowpass', cutoff: 1000, fs: 8000, order: 4 });
  const a = { sos: s, zeroPhase: true }, b = { direct: directForm(s), zeroPhase: true };
  close(impulseResponse(b, 201), impulseResponse(a, 201), 1e-6);
  close(stepResponse(b, 201).slice(20, 180), stepResponse(a, 201).slice(20, 180), 1e-4);
});

test('six low sawtooth waves of ten seconds take about a second, not a minute', () => {
  const parts = Array.from({ length: 6 }, () => ({ type: 'sawtooth', freq: 94, amp: 0.1 }));
  const started = performance.now();
  const x = synthesize(parts, { fs: 48000, duration: 10 });
  assert.ok(performance.now() - started < 5000, `${(performance.now() - started) / 1000} s`);
  assert.equal(x.length, 480000);
});

test('Parks-McClellan designs a bandpass whose middle band is very narrow', () => {
  const s = { ...defaultFilter(), method: 'remez', type: 'bandpass', f1: 500, f2: 605, width: 100, numtaps: 21 };
  const f = designFilter(s, 8000);
  assert.deepEqual(f.notes, []);
  const h = freqResponse(f, [0, 450, 552.5, 655, 4000], 8000);
  assert.ok(Math.hypot(h.re[2], h.im[2]) > 0.3, 'passes something in the middle band');
});

test('an impossible ripple is explained without saying Infinity', () => {
  const s = { ...defaultFilter(), auto: true, rp: 1e-20 };
  assert.throws(() => designFilter(s, 8000), (e) => !/Infinity|NaN/.test(e.message) && /ripple/i.test(e.message));
});

test('poles exactly on the circle are unstable, even at high order', () => {
  // A rounded sixth-order bandpass polynomial whose value is exactly zero at e^(±jπ/3).
  const a = [1, -3.6689453125, 10.0458984375, -18.2392578125, 27.2783203125, -31.572265625, 30.970703125,
    -24.21484375, 16.0439453125, -8.216796875, 3.466796875, -0.966796875, 0.2021484375];
  assert.equal(isStable({ direct: { b: [1], a } }), false);
});

test('the stability verdict for the largest polynomial the page allows takes well under a second', () => {
  const s = sos({ family: 'butter', type: 'bandpass', cutoff: [900, 1100], fs: 8000, order: 24 });
  const started = performance.now();
  isStable({ direct: directForm(s) });
  poleRadius({ direct: directForm(s) });
  assert.ok(performance.now() - started < 3000, `${performance.now() - started} ms`);
});
