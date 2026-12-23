import test from 'node:test';
import assert from 'node:assert/strict';
import { dft, fft, ifft, nextPowerOfTwo } from '../src/dsp/fft.js';
import { close, fixture, near, rng } from './helpers.js';

const ref = fixture('fft');

test('dft of four samples matches the hand calculation', () => {
  // x = [1, 2, 3, 4]: X = [10, -2+2j, -2, -2-2j]
  const { re, im } = dft([1, 2, 3, 4]);
  close(re, [10, -2, -2, -2], 1e-12, 're');
  close(im, [0, 2, 0, -2], 1e-12, 'im');
});

test('fft matches NumPy for power-of-two and other lengths', () => {
  for (const c of ref.fft) {
    const out = fft(c.re, c.im);
    close(out.re, c.outRe, 1e-10, `n=${c.n} re`);
    close(out.im, c.outIm, 1e-10, `n=${c.n} im`);
  }
});

test('fft agrees with the definition on random real input of every length up to 40', () => {
  const r = rng(7);
  for (let n = 1; n <= 40; n++) {
    const x = Array.from({ length: n }, () => r() - 0.5);
    const a = fft(x), b = dft(x);
    close(a.re, b.re, 1e-10, `n=${n} re`);
    close(a.im, b.im, 1e-10, `n=${n} im`);
  }
});

test('ifft undoes fft', () => {
  const r = rng(3);
  for (const n of [1, 16, 100, 1024, 4099]) {
    const x = Array.from({ length: n }, () => r() - 0.5);
    const y = fft(x);
    const back = ifft(y.re, y.im);
    close(back.re, x, 1e-10, `n=${n}`);
    close(back.im, new Array(n).fill(0), 1e-10, `n=${n} imag`);
  }
});

test('energy is the same in time and frequency (Parseval) for a long signal', () => {
  const r = rng(11);
  const x = Array.from({ length: 65536 }, () => r() - 0.5);
  const { re, im } = fft(x);
  const time = x.reduce((s, v) => s + v * v, 0);
  let freq = 0;
  for (let k = 0; k < x.length; k++) freq += re[k] ** 2 + im[k] ** 2;
  near(freq / x.length, time, time * 1e-12, 'energy');
});

test('fft does not change its input', () => {
  const x = Float64Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  fft(x);
  assert.deepEqual(Array.from(x), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('nextPowerOfTwo', () => {
  assert.deepEqual([1, 2, 3, 1000, 1024, 1025].map(nextPowerOfTwo), [1, 2, 4, 1024, 1024, 2048]);
});
