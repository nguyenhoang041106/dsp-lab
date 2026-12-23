// What a filter does: frequency response, group delay, impulse and step
// response. A filter is either {taps} (FIR) or {sos} (IIR).
import { directFilter, firFilter, sosFilter } from './filter.js';

/** Σ c[n]·e^(−jωn), and the same sum weighted by n (needed for group delay). */
function polyAt(c, w) {
  let re = 0, im = 0, dre = 0, dim = 0;
  for (let n = 0; n < c.length; n++) {
    const r = c[n] * Math.cos(w * n), i = -c[n] * Math.sin(w * n);
    re += r; im += i;
    dre += n * r; dim += n * i;
  }
  return { re, im, dre, dim };
}

/** The filter as a list of numerator/denominator pairs multiplied together. */
const factors = (filter) => {
  if (filter.taps) return [{ b: filter.taps }];
  if (filter.direct) return [filter.direct]; // one long numerator and denominator
  return filter.sos.map((s) => ({ b: s.slice(0, 3), a: s.slice(3, 6) }));
};

/** H(e^jω) at the given frequencies in Hz. */
export function freqResponse(filter, freqs, fs) {
  const re = new Float64Array(freqs.length), im = new Float64Array(freqs.length);
  const parts = factors(filter);
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / fs;
    let hr = 1, hi = 0;
    for (const { b, a } of parts) {
      let { re: nr, im: ni } = polyAt(b, w);
      if (a) {
        const d = polyAt(a, w);
        const m = d.re * d.re + d.im * d.im;
        [nr, ni] = [(nr * d.re + ni * d.im) / m, (ni * d.re - nr * d.im) / m];
      }
      [hr, hi] = [hr * nr - hi * ni, hr * ni + hi * nr];
    }
    re[i] = hr;
    im[i] = hi;
  }
  return { re, im };
}

/**
 * Group delay in samples, −dφ/dω. For a polynomial C it is
 * Re(Σ n·c[n]·e^(−jωn) / C); numerators add and denominators subtract.
 * Where the gain is zero the phase is undefined, and the result is NaN.
 */
export function groupDelay(filter, freqs, fs) {
  const parts = factors(filter);
  const out = new Float64Array(freqs.length);
  const delayOf = (c, w) => {
    const v = polyAt(c, w);
    const m = v.re * v.re + v.im * v.im;
    const size = c.reduce((s, x) => s + Math.abs(x), 0);
    return m <= (1e-9 * size) ** 2 ? NaN : (v.dre * v.re + v.dim * v.im) / m;
  };
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / fs;
    let total = 0;
    for (const { b, a } of parts) total += delayOf(b, w) - (a ? delayOf(a, w) : 0);
    out[i] = total;
  }
  return out;
}

function run(filter, x) {
  if (filter.taps) return firFilter(filter.taps, x);
  return filter.direct ? directFilter(filter.direct, x) : sosFilter(filter.sos, x);
}

export function impulseResponse(filter, length) {
  const x = new Float64Array(length);
  x[0] = 1;
  return run(filter, x);
}

export function stepResponse(filter, length) {
  return run(filter, new Float64Array(length).fill(1));
}
