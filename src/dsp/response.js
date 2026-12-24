// What a filter does: frequency response, group delay, impulse and step
// response. A filter is either {taps} (FIR) or {sos} (IIR).
import { directFilter, firFilter, sosFilter, sosFiltFilt } from './filter.js';
import { exactPolyAt } from './exact.js';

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
  // One long numerator and denominator, which plain doubles cannot add up reliably.
  if (filter.direct) return [{ ...filter.direct, at: exactPolyAt }];
  return filter.sos.map((s) => ({ b: s.slice(0, 3), a: s.slice(3, 6) }));
};

/** The two roots of c0·z² + c1·z + c2, or fewer if it is not a quadratic. */
function sectionRoots(c0, c1, c2) {
  if (!c0) return c1 ? [[-c2 / c1, 0]] : [];
  const a1 = c1 / c0, a2 = c2 / c0;
  const disc = a1 * a1 - 4 * a2;
  if (disc < 0) return [[-a1 / 2, Math.sqrt(-disc) / 2], [-a1 / 2, -Math.sqrt(-disc) / 2]];
  return [[(-a1 + Math.sqrt(disc)) / 2, 0], [(-a1 - Math.sqrt(disc)) / 2, 0]];
}

/**
 * Frequencies worth plotting: an even grid, plus points packed around every
 * pole and zero, where the response can change within a fraction of one grid
 * step. A root at radius r makes features about |1 − r| radians wide.
 */
export function plotFrequencies(filters, fs, count = 2048) {
  const top = fs / 2;
  const set = new Set();
  for (let i = 0; i < count; i++) set.add((i * top) / (count - 1));
  for (const filter of filters) {
    for (const s of filter?.sos ?? []) {
      for (const [re, im] of [...sectionRoots(s[0], s[1], s[2]), ...sectionRoots(s[3], s[4], s[5])]) {
        const angle = Math.atan2(im, re);
        const width = Math.abs(1 - Math.hypot(re, im));
        for (const k of [-8, -4, -2, -1, -0.5, -0.25, 0, 0.25, 0.5, 1, 2, 4, 8]) {
          const f = ((angle + k * width) * fs) / (2 * Math.PI);
          if (f >= 0 && f <= top) set.add(f);
        }
      }
    }
  }
  return Float64Array.from(set).sort();
}

/**
 * H(e^jω) at the given frequencies in Hz. A filter marked zeroPhase is run
 * forwards and then backwards, which makes the response |H|² with no phase.
 */
export function freqResponse(filter, freqs, fs) {
  const re = new Float64Array(freqs.length), im = new Float64Array(freqs.length);
  const parts = factors(filter);
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / fs;
    let hr = 1, hi = 0;
    for (const { b, a, at = polyAt } of parts) {
      let { re: nr, im: ni } = at(b, w);
      if (a) {
        const d = at(a, w);
        const m = d.re * d.re + d.im * d.im;
        [nr, ni] = [(nr * d.re + ni * d.im) / m, (ni * d.re - nr * d.im) / m];
      }
      [hr, hi] = [hr * nr - hi * ni, hr * ni + hi * nr];
    }
    re[i] = filter.zeroPhase ? hr * hr + hi * hi : hr;
    im[i] = filter.zeroPhase ? 0 : hi;
  }
  return { re, im };
}

/**
 * Group delay in samples, −dφ/dω. For a polynomial C it is
 * Re(Σ n·c[n]·e^(−jωn) / C); numerators add and denominators subtract.
 * Where the gain is zero the phase is undefined, and the result is NaN.
 */
export function groupDelay(filter, freqs, fs) {
  const out = new Float64Array(freqs.length);
  if (filter.zeroPhase) return out;
  const parts = factors(filter);
  // A numerator that vanishes is a zero on the circle. A small denominator is
  // only a sharp pole, so it is never treated as undefined.
  const delayOf = (at, c, w, isZero) => {
    const v = at(c, w);
    const m = v.re * v.re + v.im * v.im;
    const size = c.reduce((s, x) => s + Math.abs(x), 0);
    return isZero && m <= (1e-9 * size) ** 2 ? NaN : (v.dre * v.re + v.dim * v.im) / m;
  };
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / fs;
    let total = 0;
    for (const { b, a, at = polyAt } of parts) total += delayOf(at, b, w, true) - (a ? delayOf(at, a, w, false) : 0);
    out[i] = total;
  }
  return out;
}

function run(filter, x) {
  if (filter.taps) return firFilter(filter.taps, x);
  return filter.direct ? directFilter(filter.direct, x) : sosFilter(filter.sos, x);
}

/** With zeroPhase the output starts before the input does, so the input sits in the middle. */
function respond(filter, length, step) {
  const at = filter.zeroPhase ? Math.floor((length - 1) / 2) : 0;
  // One long polynomial is run both ways by hand, over a longer stretch so that
  // the backward pass has settled by the time it reaches the part that is kept.
  const byHand = filter.zeroPhase && filter.direct;
  const x = new Float64Array(byHand ? 2 * length : length);
  if (step) x.fill(1, at);
  else x[at] = 1;
  if (byHand) return run(filter, run(filter, x).reverse()).reverse().slice(0, length);
  return filter.zeroPhase ? sosFiltFilt(filter.sos, x) : run(filter, x);
}

export const impulseResponse = (filter, length) => respond(filter, length, false);
export const stepResponse = (filter, length) => respond(filter, length, true);
