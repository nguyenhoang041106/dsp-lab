// What a filter does: frequency response, group delay, impulse and step
// response. A filter is either {taps} (FIR) or {sos} (IIR).
import { directFilter, firFilter, sosFilter, sosFiltFilt } from './filter.js';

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

/** The two roots of z² + a1·z + a2, the poles of one biquad. */
function sectionPoles(a1, a2) {
  const disc = a1 * a1 - 4 * a2;
  if (disc < 0) return [[-a1 / 2, Math.sqrt(-disc) / 2], [-a1 / 2, -Math.sqrt(-disc) / 2]];
  return [[(-a1 + Math.sqrt(disc)) / 2, 0], [(-a1 - Math.sqrt(disc)) / 2, 0]];
}

/**
 * Frequencies worth plotting: an even grid, plus points packed around every
 * pole, where the response can change within a fraction of one grid step. A
 * pole at radius r makes features about (1 − r) radians wide.
 */
export function plotFrequencies(filters, fs, count = 2048) {
  const top = fs / 2;
  const set = new Set();
  for (let i = 0; i < count; i++) set.add((i * top) / (count - 1));
  for (const filter of filters) {
    for (const s of filter?.sos ?? []) {
      for (const [re, im] of sectionPoles(s[4], s[5])) {
        const angle = Math.atan2(im, re);
        const width = Math.abs(1 - Math.hypot(re, im));
        for (const k of [-8, -4, -2, -1, -0.5, -0.25, 0, 0.25, 0.5, 1, 2, 4, 8]) {
          const f = ((angle + k * width) * fs) / (2 * Math.PI);
          if (f >= 0 && f <= top) set.add(f);
        }
      }
      // Zeros on the unit circle: where a notch is deepest.
      if (s[0] && s[2] === s[0]) {
        const f = (Math.acos(Math.max(-1, Math.min(1, -s[1] / (2 * s[0])))) * fs) / (2 * Math.PI);
        set.add(f);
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
    for (const { b, a } of parts) {
      let { re: nr, im: ni } = polyAt(b, w);
      if (a) {
        const d = polyAt(a, w);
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
  const delayOf = (c, w, isZero) => {
    const v = polyAt(c, w);
    const m = v.re * v.re + v.im * v.im;
    const size = c.reduce((s, x) => s + Math.abs(x), 0);
    return isZero && m <= (1e-9 * size) ** 2 ? NaN : (v.dre * v.re + v.dim * v.im) / m;
  };
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / fs;
    let total = 0;
    for (const { b, a } of parts) total += delayOf(b, w, true) - (a ? delayOf(a, w, false) : 0);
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
  const x = new Float64Array(length);
  if (step) x.fill(1, at);
  else x[at] = 1;
  return filter.zeroPhase ? sosFiltFilt(filter.sos, x) : run(filter, x);
}

export const impulseResponse = (filter, length) => respond(filter, length, false);
export const stepResponse = (filter, length) => respond(filter, length, true);
