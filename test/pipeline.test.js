import test from 'node:test';
import assert from 'node:assert/strict';
import { applyFilter, defaultFilter, designFilter, measureBands, specBands } from '../src/pipeline.js';
import { averageSpectrum } from '../src/dsp/spectrum.js';
import { tone } from '../src/dsp/generate.js';
import { close, near, rng } from './helpers.js';

const fs = 8000;
const make = (change = {}) => ({ ...defaultFilter(), ...change });
const rms = (x) => {
  assert.ok(x.length > 0, "nothing to measure");
  return Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
};
const steady = (y) => y.slice(2000, y.length - 2000);

test('no filter means no design and an untouched signal', () => {
  const f = designFilter(make({ method: 'none' }), fs);
  assert.equal(f, null);
  close(applyFilter(f, [1, 2, 3]), [1, 2, 3], 0);
});

test('every method keeps a tone in the pass band and removes one in the stop band', () => {
  const low = tone('sine', { freq: 300, amp: 1, fs, length: 8000 });
  const high = tone('sine', { freq: 2500, amp: 1, fs, length: 8000 });
  for (const method of ['iir', 'firwin', 'remez']) {
    for (const type of ['lowpass', 'highpass']) {
      const f = designFilter(make({ method, type, f1: 1000, order: 8, numtaps: 101, width: 400 }), fs);
      const [kept, gone] = type === 'lowpass' ? [low, high] : [high, low];
      near(rms(steady(applyFilter(f, kept))), Math.SQRT1_2, 0.08, `${method} ${type} pass`);
      assert.ok(rms(steady(applyFilter(f, gone))) < 0.01, `${method} ${type} stop`);
    }
    for (const type of ['bandpass', 'bandstop']) {
      const f = designFilter(make({ method, type, f1: 1800, f2: 3200, order: 6, numtaps: 101, width: 400 }), fs);
      const [kept, gone] = type === 'bandpass' ? [high, low] : [low, high];
      near(rms(steady(applyFilter(f, kept))), Math.SQRT1_2, 0.08, `${method} ${type} pass`);
      assert.ok(rms(steady(applyFilter(f, gone))) < 0.02, `${method} ${type} stop`);
    }
  }
});

test('an even number of taps is raised to odd where it has to be, and says so', () => {
  const f = designFilter(make({ method: 'firwin', type: 'highpass', numtaps: 64 }), fs);
  assert.equal(f.taps.length, 65);
  assert.match(f.notes.join(' '), /65/);
});

test('removing the delay lines the output up with the input', () => {
  const x = tone('sine', { freq: 100, amp: 1, fs, length: 8000 });
  for (const method of ['firwin', 'remez', 'iir']) {
    const f = designFilter(make({ method, f1: 1000, numtaps: 101, order: 4 }), fs);
    const late = applyFilter(f, x);
    const aligned = applyFilter(f, x, { removeDelay: true });
    assert.equal(aligned.length, x.length);
    assert.ok(rms(steady(x.map((v, i) => v - late[i]))) > 0.1, `${method} should be late`);
    assert.ok(rms(steady(x.map((v, i) => v - aligned[i]))) < 0.02, `${method} should line up`);
  }
});

test('designing from a specification meets it, and the measurement agrees', () => {
  const spec = { rp: 1, rs: 50, f1: 1000, stop1: 1300 };
  for (const family of ['butter', 'cheby1', 'cheby2', 'ellip']) {
    const settings = make({ method: 'iir', family, auto: true, ...spec });
    const f = designFilter(settings, fs);
    const m = measureBands(f, fs, specBands(settings, fs));
    assert.ok(m.passLossDb <= 1 + 1e-6, `${family} pass loss ${m.passLossDb}`);
    assert.ok(m.stopAttenuationDb >= 50 - 1e-6, `${family} attenuation ${m.stopAttenuationDb}`);
  }
  const kaiser = make({ method: 'firwin', auto: true, rs: 60, f1: 1000, width: 300 });
  const f = designFilter(kaiser, fs);
  const m = measureBands(f, fs, specBands(kaiser, fs));
  assert.ok(m.stopAttenuationDb > 58, `kaiser gave ${m.stopAttenuationDb}`);
});

test('a specification that needs too high an order says so', () => {
  const s = make({ method: 'iir', family: 'butter', auto: true, f1: 1000, stop1: 1010, rp: 0.5, rs: 80 });
  assert.throws(() => designFilter(s, fs), /order \d+/);
});

test('Parks-McClellan transitions that do not fit are explained', () => {
  assert.throws(() => designFilter(make({ method: 'remez', f1: 100, width: 400 }), fs), /transition/i);
});

test('empty and non-numeric settings are refused, not turned into NaN', () => {
  assert.throws(() => designFilter(make({ method: 'iir', f1: NaN }), fs), /frequenc/i);
  assert.throws(() => designFilter(make({ method: 'firwin', numtaps: NaN }), fs), /taps/i);
  assert.throws(() => designFilter(make({ method: 'iir', order: NaN }), fs), /order/i);
});

test('averaged spectrum reads a tone at its true amplitude, long or short', () => {
  for (const length of [100, 1024, 50000]) {
    const x = tone('sine', { freq: 1000, amp: 0.5, fs, length });
    const s = averageSpectrum(x, fs, { segment: 1024 });
    near(Math.max(...s.amp), 0.5, 0.02, `length ${length}`);
  }
  const r = rng(3);
  const noise = Array.from({ length: 50000 }, () => r() - 0.5);
  const s = averageSpectrum(noise, fs, { segment: 1024 });
  const mid = s.amp.slice(20, 480);
  assert.ok(Math.max(...mid) / Math.min(...mid) < 2, 'averaging should flatten white noise');
});
