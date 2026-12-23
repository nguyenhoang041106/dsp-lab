import test from 'node:test';
import assert from 'node:assert/strict';
import { chirp, pinkNoise, synthesize, tone, whiteNoise } from '../src/dsp/generate.js';
import { fft } from '../src/dsp/fft.js';
import { close, fixture, near } from './helpers.js';

const fs = 8000;
// Amplitude of each bin for a block exactly one second long, so bin k is k Hz.
const bins = (x) => {
  const { re, im } = fft(x);
  return Array.from({ length: x.length / 2 }, (_, k) => (2 * Math.hypot(re[k], im[k])) / x.length);
};

test('a sine tone has the asked amplitude, frequency and phase', () => {
  close(tone('sine', { freq: 2, amp: 3, fs: 8, length: 4 }), [0, 3, 0, -3], 1e-12);
  close(tone('sine', { freq: 2, amp: 1, fs: 8, length: 2, phase: Math.PI / 2 }), [1, 0], 1e-12);
});

test('band-limited square wave has only odd harmonics below Nyquist, at 4/(πk)', () => {
  const x = tone('square', { freq: 1100, amp: 1, fs, length: fs });
  const a = bins(x);
  near(a[1100], 4 / Math.PI, 1e-9, 'fundamental');
  near(a[3300], 4 / (3 * Math.PI), 1e-9, 'third');
  for (let k = 0; k < a.length; k++) if (k !== 1100 && k !== 3300) near(a[k], 0, 1e-9, `bin ${k}`);
});

test('a naive square wave shows aliases that the band-limited one does not', () => {
  const x = tone('square', { freq: 1100, amp: 1, fs, length: fs, aliased: true });
  const a = bins(x);
  // The 5th harmonic, 5500 Hz, folds back to 8000 - 5500 = 2500 Hz.
  assert.ok(a[2500] > 0.1, `expected an alias at 2500 Hz, got ${a[2500]}`);
});

test('band-limited sawtooth and triangle have the textbook harmonic sizes', () => {
  const saw = bins(tone('sawtooth', { freq: 500, amp: 1, fs, length: fs }));
  for (let k = 1; k <= 7; k++) near(saw[500 * k], 2 / (Math.PI * k), 1e-9, `saw ${k}`);
  const tri = bins(tone('triangle', { freq: 500, amp: 1, fs, length: fs }));
  for (let k = 1; k <= 7; k += 2) near(tri[500 * k], 8 / (Math.PI * k) ** 2, 1e-9, `tri ${k}`);
  near(tri[1000], 0, 1e-9, 'no even harmonics');
});

test('linear and logarithmic chirps match scipy.signal.chirp', () => {
  for (const c of fixture('spectrum').chirps) {
    const x = chirp({ f0: c.f0, f1: c.f1, amp: 1, fs: c.fs, length: c.values.length,
      method: c.method });
    close(x, c.values, 1e-9, c.method);
  }
});

test('white noise repeats for the same seed and has the asked standard deviation', () => {
  const a = whiteNoise({ amp: 0.5, length: 100000, seed: 4 });
  assert.deepEqual(a, whiteNoise({ amp: 0.5, length: 100000, seed: 4 }));
  assert.notDeepEqual(a, whiteNoise({ amp: 0.5, length: 100000, seed: 5 }));
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  const std = Math.sqrt(a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length);
  near(mean, 0, 0.01, 'mean');
  near(std, 0.5, 0.01, 'std');
});

test('pink noise falls by 3 dB per octave', () => {
  const x = pinkNoise({ amp: 0.2, length: 65536, seed: 2 });
  const { re, im } = fft(x);
  const bandPower = (lo, hi) => {
    let p = 0;
    for (let k = lo; k < hi; k++) p += re[k] ** 2 + im[k] ** 2;
    return p / (hi - lo); // average power per bin
  };
  const drop = 10 * Math.log10(bandPower(512, 1024) / bandPower(4096, 8192));
  near(drop, 9.03, 0.5, 'three octaves'); // 3 dB × 3
  near(Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length), 0.2, 1e-9, 'rms');
});

test('synthesize adds its parts', () => {
  const parts = [{ type: 'sine', freq: 100, amp: 0.5 }, { type: 'sine', freq: 300, amp: 0.25 }];
  const x = synthesize(parts, { fs, duration: 1 });
  assert.equal(x.length, fs);
  const a = bins(x);
  near(a[100], 0.5, 1e-9);
  near(a[300], 0.25, 1e-9);
});

test('the melody is a run of notes at their equal-tempered pitches', () => {
  const rate = 8000;
  const x = synthesize([{ type: 'melody', amp: 0.5 }], { fs: rate, duration: 2 });
  const pitch = (from) => {
    const block = x.slice(from, from + 2000);
    let crossings = 0;
    for (let i = 1; i < block.length; i++) if (block[i - 1] < 0 && block[i] >= 0) crossings++;
    return (crossings * rate) / block.length;
  };
  near(pitch(0), 261.63, 4, 'first note is middle C');
  near(pitch(rate * 0.25), 329.63, 6, "second note is E");
  assert.ok(Math.max(...x.map(Math.abs)) <= 0.5 + 1e-12);
});
