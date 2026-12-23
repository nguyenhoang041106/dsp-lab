// Cases that broke an earlier version, found by review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.js';
import { designIir, iirOrder } from '../src/dsp/iir.js';
import { freqResponse } from '../src/dsp/response.js';
import { tone } from '../src/dsp/generate.js';
import { averageSpectrum } from '../src/dsp/spectrum.js';
import { designFilter, defaultFilter } from '../src/pipeline.js';

const hard = fixture('hard');
const freqs = [10, 500, 990, 1000, 1500, 2000, 3000, 3990];

test('elliptic filters with very high attenuation match SciPy', () => {
  for (const c of hard.ellip) {
    const f = designIir({ family: 'ellip', type: 'lowpass', cutoff: 1000, fs: 8000, order: c.order, rp: c.rp, rs: c.rs });
    const h = freqResponse(f, freqs, 8000);
    freqs.forEach((hz, i) => {
      const error = Math.hypot(h.re[i] - c.re[i], h.im[i] - c.im[i]);
      assert.ok(error < 1e-6, `order ${c.order} rs ${c.rs} at ${hz} Hz: off by ${error}`);
    });
  }
});

test('order estimates match SciPy for bandstop and for very high attenuation', () => {
  for (const c of hard.orders) {
    const r = iirOrder({ family: c.family, type: c.type ?? 'bandstop', passEdge: c.passEdge, stopEdge: c.stopEdge, fs: 8000, rp: c.rp, rs: c.rs });
    assert.equal(r.order, c.order, `${c.family} ${c.passEdge} ${c.rs} dB`);
    // SciPy stops searching for the bandstop edges within 1e-5 of Nyquist.
    [r.cutoff].flat().forEach((v, i) => assert.ok(Math.abs(v - c.cutoff[i]) < 0.2, `${c.family}: cutoff ${v}, SciPy ${c.cutoff[i]}`));
  }
});

test('attenuation or ripple beyond what double precision can show is refused with a reason', () => {
  for (const [family, rp, rs] of [['cheby2', 1, 7000], ['ellip', 1, 400], ['ellip', 500, 600], ['cheby1', NaN, 40]]) {
    assert.throws(() => designIir({ family, type: 'lowpass', cutoff: 1000, fs: 8000, order: 4, rp, rs }), /dB/, `${family} ${rp} ${rs}`);
  }
});

test('an order too high to meet its own ripple figure says so', () => {
  const s = { ...defaultFilter(), family: 'ellip', order: 24, rp: 1, rs: 5, f1: 1000 };
  let outcome;
  try { outcome = designFilter(s, 8000).notes.join(' '); } catch (error) { outcome = error.message; }
  assert.match(outcome, /precision|unstable/);
  assert.deepEqual(designFilter({ ...s, order: 6, rs: 40 }, 8000).notes, []);
});

test('Parks-McClellan never hands back a long filter that does not work', () => {
  // These are far past what double precision can resolve.
  for (const [numtaps, width] of [[401, 400], [500, 400], [501, 400], [501, 1500]]) {
    const s = { ...defaultFilter(), method: 'remez', numtaps, width };
    assert.throws(() => designFilter(s, 8000), /fewer taps/, `${numtaps} taps, ${width} Hz`);
  }
  for (const numtaps of [101, 251]) {
    const f = designFilter({ ...defaultFilter(), method: 'remez', numtaps }, 8000);
    const h = freqResponse(f, [100, 1400, 3000], 8000);
    assert.ok(Math.abs(Math.hypot(h.re[0], h.im[0]) - 1) < 0.01);
    assert.ok(Math.hypot(h.re[1], h.im[1]) < 1e-3 && Math.hypot(h.re[2], h.im[2]) < 1e-3);
  }
});

test('an extreme stop-band weight is refused', () => {
  const s = { ...defaultFilter(), method: 'remez', stopWeight: 1e12 };
  assert.throws(() => designFilter(s, 8000), /weight/);
});

test('a very low square or sawtooth tone is made quickly and is still correct', () => {
  const started = Date.now();
  for (const [type, freq] of [['square', 1], ['sawtooth', 0.001], ['triangle', 1]]) tone(type, { freq, fs: 48000, length: 480000 });
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
  // 50 Hz at 48 kHz has 479 harmonics: compare with the plain sum.
  const x = tone('sawtooth', { freq: 50, fs: 48000, length: 2000, phase: 0.3 });
  for (let n = 0; n < x.length; n += 37) {
    let sum = 0;
    for (let k = 1; k * 50 < 24000; k++) sum += ((2 / Math.PI) * ((-1) ** (k + 1) / k)) * Math.sin(k * ((2 * Math.PI * 50 * n) / 48000 + 0.3));
    assert.ok(Math.abs(x[n] - sum) < 2e-3, `sample ${n}: ${x[n]} and ${sum}`);
  }
});

test('the averaged spectrum includes the end of the signal', () => {
  const x = new Float64Array(16000);
  x[15200] = 1; // a click 0.1 s before the end of 2 s
  const { amp } = averageSpectrum(x, 8000, { segment: 4096 });
  assert.ok(Math.max(...amp) > 1e-5, `largest ${Math.max(...amp)}`);
});

test('a specification that puts the poles on the unit circle is refused', () => {
  const s = { ...defaultFilter(), family: 'cheby2', type: 'bandstop', order: 1, rs: 194.01, f1: 174.5, f2: 379 };
  assert.throws(() => designFilter(s, 1000), /unstable/);
});
