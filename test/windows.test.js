import test from 'node:test';
import assert from 'node:assert/strict';
import { getWindow, besselI0 } from '../src/dsp/windows.js';
import { close, fixture, near } from './helpers.js';

test('every window matches scipy.signal.get_window', () => {
  for (const c of fixture('fft').windows) {
    const w = getWindow(c.name, c.n, { beta: c.beta ?? undefined, symmetric: c.symmetric });
    close(w, c.values, 1e-12, `${c.name} n=${c.n} sym=${c.symmetric}`);
  }
});

test('Bessel I0 matches tabulated values', () => {
  // Abramowitz & Stegun table 9.8
  near(besselI0(0), 1, 1e-15);
  near(besselI0(1), 1.2660658777520083, 1e-14);
  near(besselI0(5), 27.239871823604442, 1e-10);
});

test('an unknown window name is rejected', () => {
  assert.throws(() => getWindow('nope', 8), /unknown window/i);
});
