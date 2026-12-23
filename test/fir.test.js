import test from 'node:test';
import assert from 'node:assert/strict';
import { firWindow, kaiserOrder } from '../src/dsp/fir.js';
import { remez } from '../src/dsp/remez.js';
import { close, fixture, near } from './helpers.js';

const ref = fixture('fir');

// Zero-phase amplitude of a symmetric FIR filter at frequency f.
const amplitude = (h, f, fs) => {
  const M = (h.length - 1) / 2;
  return h.reduce((s, v, n) => s + v * Math.cos((2 * Math.PI * f * (n - M)) / fs), 0);
};

/** Weighted error on a fine grid over the bands, in frequency order. */
function errorCurve(h, c) {
  const out = [];
  c.bands.forEach(([lo, hi], b) => {
    for (let i = 0; i <= 2000; i++) {
      const f = lo + ((hi - lo) * i) / 2000;
      out.push(c.weight[b] * (c.desired[b] - amplitude(h, f, c.fs)));
    }
  });
  return out;
}

test('window method matches scipy.signal.firwin', () => {
  for (const c of ref.firwin) {
    const h = firWindow({ ...c, beta: c.beta ?? undefined });
    close(h, c.taps, 1e-12, `${c.type} ${c.window} ${c.numtaps}`);
  }
});

test('highpass and bandstop with an even number of taps are refused', () => {
  // A symmetric filter of even length is always zero at Nyquist.
  assert.throws(() => firWindow({ type: 'highpass', cutoff: 1000, fs: 8000, numtaps: 40 }), /odd/);
  assert.throws(() => firWindow({ type: 'bandstop', cutoff: [1, 2], fs: 8000, numtaps: 40 }), /odd/);
});

test('cutoffs outside 0 … fs/2 or in the wrong order are refused', () => {
  const base = { type: 'lowpass', fs: 8000, numtaps: 31 };
  assert.throws(() => firWindow({ ...base, cutoff: 4000 }), /between/);
  assert.throws(() => firWindow({ ...base, cutoff: 0 }), /between/);
  assert.throws(() => firWindow({ ...base, type: 'bandpass', cutoff: [900, 500] }), /order|below/);
});

test('Kaiser order estimate matches scipy.signal.kaiserord', () => {
  for (const c of ref.kaiser) {
    const k = kaiserOrder(c.attenuation, c.width, c.fs);
    assert.equal(k.numtaps, c.numtaps, `A=${c.attenuation} width=${c.width}`);
    near(k.beta, c.beta, 1e-12);
  }
});

test('Parks-McClellan error alternates with equal size (alternation theorem)', () => {
  for (const c of ref.remez) {
    const r = remez(c);
    assert.ok(r.converged, `n=${c.numtaps} did not converge`);
    const e = errorCurve(r.taps, c);
    const peak = Math.max(...e.map(Math.abs));
    // Count sign changes between excursions that reach (nearly) the full ripple.
    let alternations = 0, sign = 0;
    for (const v of e) {
      if (Math.abs(v) > 0.99 * peak && Math.sign(v) !== sign) { alternations++; sign = Math.sign(v); }
    }
    // An optimal symmetric filter needs at least L + 2 of them.
    const L = c.numtaps % 2 ? (c.numtaps - 1) / 2 : c.numtaps / 2 - 1;
    assert.ok(alternations >= L + 2, `n=${c.numtaps}: ${alternations} alternations, need ${L + 2}`);
    near(peak, r.ripple, 0.01 * r.ripple, `n=${c.numtaps} reported ripple`);
  }
});

test('Parks-McClellan agrees with scipy.signal.remez', () => {
  for (const c of ref.remez) {
    const { taps } = remez(c);
    const mine = Math.max(...errorCurve(taps, c).map(Math.abs));
    const theirs = Math.max(...errorCurve(c.taps, c).map(Math.abs));
    assert.ok(mine <= theirs * 1.005, `n=${c.numtaps}: ripple ${mine} against SciPy's ${theirs}`);
    close(taps, c.taps, 2e-4, `n=${c.numtaps} taps`);
  }
});

test('remez refuses bands that overlap or an even-length filter that must pass Nyquist', () => {
  const c = { numtaps: 30, fs: 8000, desired: [1, 0], weight: [1, 1] };
  assert.throws(() => remez({ ...c, bands: [[0, 2000], [1500, 4000]] }), /band/i);
  assert.throws(() => remez({ ...c, desired: [0, 1], bands: [[0, 1000], [1500, 4000]] }), /odd/);
});

test('a long, very deep design has no error peaks hiding between grid points', () => {
  // Found by the randomised cross-check: with 32 grid points per term the true
  // peak near a band edge was 2 % above what the exchange saw.
  const c = { numtaps: 141, bands: [[0, 0.19], [0.253, 0.5]], desired: [1, 0], weight: [1, 10], fs: 1 };
  const r = remez(c);
  const e = errorCurve(r.taps, c);
  const fine = e.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(fine <= 1.005 * r.ripple, `true peak ${fine} against reported ${r.ripple}`);
});

test('converges when an evenly spaced first guess would be degenerate', () => {
  // Another case from the randomised cross-check.
  const c = {"numtaps": 126, "bands": [[0.0, 0.03721044801067544], [0.09815169058451473, 0.5]], "desired": [1, 0], "weight": [1, 1.0], "fs": 1.0};
  const r = remez(c);
  assert.ok(r.converged, `stopped after ${r.iterations} iterations`);
});
