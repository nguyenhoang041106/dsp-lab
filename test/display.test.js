// What the page shows must agree with what the filter does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { stft } from '../src/dsp/spectrum.js';
import { freqResponse, groupDelay, impulseResponse, plotFrequencies } from '../src/dsp/response.js';
import { designIir } from '../src/dsp/iir.js';
import { designFilter, defaultFilter, applyFilter, measureBands } from '../src/pipeline.js';
import { toPython, toC } from '../src/export.js';
import { quantiseFilter, directForm } from '../src/dsp/quantise.js';
import { close, rng } from './helpers.js';

const gain = (h, i) => Math.hypot(h.re[i], h.im[i]);

test('a long signal is pooled into columns without skipping any of it', () => {
  const x = new Float64Array(960000); // 20 s at 48 kHz
  x[480336] = 1; // one click at 10.007 s
  const s = stft(x, 48000, { size: 128, maxColumns: 1500 });
  assert.ok(s.frames <= 1500, `${s.frames} columns`);
  let best = 0, at = 0;
  for (let f = 0; f < s.frames; f++) {
    for (let k = 0; k < s.bins; k++) {
      if (s.data[f * s.bins + k] > best) { best = s.data[f * s.bins + k]; at = s.time(f); }
    }
  }
  assert.ok(best > 0.01 && Math.abs(at - 10.007) < 0.02, `loudest ${best} at ${at} s`);
});

test('the plotted frequencies are dense enough to catch a very narrow filter', () => {
  const peak = { sos: designIir({ family: 'butter', type: 'bandpass', cutoff: [299.5, 300.5], fs: 48000, order: 2 }).sos };
  const a = freqResponse(peak, plotFrequencies([peak], 48000), 48000);
  assert.ok(Math.max(...a.re.map((_, i) => gain(a, i))) > 0.99);
  const notch = { sos: designIir({ family: 'butter', type: 'bandstop', cutoff: [999, 1001], fs: 48000, order: 2 }).sos };
  const freqs = plotFrequencies([notch], 48000);
  const b = freqResponse(notch, freqs, 48000);
  assert.ok(Math.min(...b.re.map((_, i) => gain(b, i))) < 0.01);
  assert.ok(freqs.every((f, i) => f >= 0 && f <= 24000 && (i === 0 || f > freqs[i - 1])), 'rising and in range');
});

test('forwards-and-backwards filtering is shown as the squared gain with no delay', () => {
  const once = { sos: designIir({ family: 'butter', type: 'lowpass', cutoff: 300, fs: 8000, order: 4 }).sos };
  const twice = { ...once, zeroPhase: true };
  const h = freqResponse(twice, [300, 1000], 8000);
  close(20 * Math.log10(gain(h, 0)), -6.0206, 1e-3);
  close(h.im, [0, 0], 1e-12);
  assert.deepEqual(Array.from(groupDelay(twice, [100, 300], 8000)), [0, 0]);
  const y = impulseResponse(twice, 401); // centred on sample 200
  for (let n = 1; n < 100; n++) close(y[200 + n], y[200 - n], 1e-6);
  // It is the response of what applyFilter really does.
  const x = new Float64Array(401);
  x[200] = 1;
  close(y, applyFilter({ kind: 'iir', ...once }, x, { removeDelay: true }), 1e-6);
});

test('Python export reproduces forwards-and-backwards filtering; C says it cannot', () => {
  const f = { ...designFilter({ ...defaultFilter(), order: 4 }, 8000), zeroPhase: true };
  const random = rng(5);
  const x = Array.from({ length: 200 }, () => random() - 0.5);
  const script = `${toPython(f, 8000)}\nimport json, sys\nprint(json.dumps(apply(np.array(json.load(sys.stdin))).tolist()))`;
  const theirs = JSON.parse(execFileSync('python3', ['-c', script], { input: JSON.stringify(x), encoding: 'utf8' }));
  close(applyFilter(f, Float64Array.from(x), { removeDelay: true }), theirs, 1e-9);
  assert.match(toC(f, 8000), /forwards only/);
  assert.doesNotMatch(toC({ ...f, zeroPhase: false }, 8000), /forwards only/);
});

test('measured pass-band loss and stop-band attenuation of a filter worked by hand', () => {
  // y = (x[n] + x[n−1]) / 2 has gain cos(πf/fs).
  const m = measureBands({ taps: Float64Array.from([0.5, 0.5]) }, 8000, [[0, 1000, 1], [3000, 4000, 0]]);
  close(m.passLossDb, -20 * Math.log10(Math.cos(Math.PI / 8)), 1e-9);
  close(m.stopAttenuationDb, -20 * Math.log10(Math.cos((3 * Math.PI) / 8)), 1e-9);
});

test('group delay stays defined for a very low cutoff at a high sample rate', () => {
  const f = { sos: designIir({ family: 'butter', type: 'lowpass', cutoff: 1, fs: 192000, order: 4 }).sos };
  assert.ok(Array.from(groupDelay(f, [0, 0.5, 1, 100], 192000)).every(Number.isFinite));
});

test('rounding the coefficients keeps the forwards-and-backwards mark', () => {
  const f = { sos: designIir({ family: 'butter', type: 'lowpass', cutoff: 300, fs: 8000, order: 4 }).sos, zeroPhase: true };
  assert.equal(quantiseFilter(f, 16).zeroPhase, true);
  assert.equal(quantiseFilter({ direct: directForm(f.sos), zeroPhase: true }, 16).zeroPhase, true);
});

test('an empty number box is reported by name, never as NaN or as instability', () => {
  const setups = [
    { method: 'iir', family: 'ellip' },
    { method: 'iir', family: 'cheby2', type: 'bandpass', f1: 500, f2: 1500, auto: true, stop1: 300, stop2: 2000 },
    { method: 'firwin', window: 'kaiser' },
    { method: 'firwin', auto: true },
    { method: 'remez' },
  ];
  const fields = ['f1', 'f2', 'order', 'rp', 'rs', 'stop1', 'stop2', 'numtaps', 'beta', 'width', 'stopWeight'];
  for (const setup of setups) {
    for (const field of fields) {
      const settings = { ...defaultFilter(), ...setup, [field]: NaN };
      let message = null;
      try {
        const f = designFilter(settings, 8000);
        const y = applyFilter(f, new Float64Array([1, 0, 0, 0]));
        assert.ok(y.every(Number.isFinite), `${setup.method} with empty ${field} produced a broken filter`);
      } catch (error) {
        if (error.code === 'ERR_ASSERTION') throw error;
        message = error.message;
      }
      assert.doesNotMatch(message ?? '', /NaN|undefined|unstable/, `${setup.method} with empty ${field}: ${message}`);
    }
  }
});

test('a very relaxed Kaiser specification gets the shortest filter instead of an error', () => {
  const f = designFilter({ ...defaultFilter(), method: 'firwin', auto: true, rs: 8, width: 1900, f1: 2000 }, 8000);
  assert.equal(f.taps.length, 3);
});
