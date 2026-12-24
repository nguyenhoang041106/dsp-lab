// What rounding does to a filter's coefficients: single-precision floats, or
// fixed point as on a microcontroller without a floating-point unit.
//
// Fixed point here: a group of numbers shares one power-of-two scale, chosen so
// that the largest of them just fits a signed word of `bits` bits. The groups
// are the taps of an FIR filter, and the numerator and the denominator of each
// biquad separately (so that a small overall gain does not round to zero).
import { freqResponse, plotFrequencies } from './response.js';
import { outermostRoot, rootsInside } from './exact.js';

export function quantiseValues(values, format) {
  if (format === 'float32') return Float64Array.from(values, Math.fround);
  const bits = format;
  const largest = Math.max(0, ...Array.from(values, Math.abs));
  if (largest === 0) return new Float64Array(values.length);
  const limit = 2 ** (bits - 1) - 1; // largest positive integer in the word
  let step = 2 ** (Math.floor(Math.log2(largest)) - (bits - 2));
  if (Math.round(largest / step) > limit) step *= 2;
  return Float64Array.from(values, (v) => Math.round(v / step) * step);
}

/** A filter of the same shape ({taps}, {sos} or {direct}) with rounded coefficients. */
export function quantiseFilter(filter, format) {
  const q = (v) => quantiseValues(v, format);
  if (filter.zeroPhase) return { ...quantiseFilter({ ...filter, zeroPhase: false }, format), zeroPhase: true };
  if (filter.taps) return { taps: q(filter.taps) };
  if (filter.direct) return { direct: { b: q(filter.direct.b), a: q(filter.direct.a) } };
  return { sos: filter.sos.map((s) => [...q(s.slice(0, 3)), ...q(s.slice(3, 6))]) };
}

const multiply = (a, b) => {
  const out = new Array(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => { out[i + j] += x * y; }));
  return out;
};

/** The sections multiplied out into one numerator and one denominator. */
export function directForm(sos) {
  return {
    b: sos.reduce((acc, s) => multiply(acc, s.slice(0, 3)), [1]),
    a: sos.reduce((acc, s) => multiply(acc, s.slice(3, 6)), [1]),
  };
}

const denominators = (filter) =>
  (filter.taps ? [] : filter.direct ? [filter.direct.a] : filter.sos.map((s) => s.slice(3, 6)));

/** Distance of the outermost pole from the origin: stable only below 1. */
export const poleRadius = (filter) => Math.max(0, ...denominators(filter).map(outermostRoot));

/** Whether every pole is inside the circle, decided exactly for these coefficients. */
export const isStable = (filter) => denominators(filter).every(rootsInside);

/** Largest change in gain (dB) over the frequencies where `full` is above −60 dB. */
export function gainChangeDb(full, rounded, fs) {
  const freqs = plotFrequencies([full, rounded], fs);
  const a = freqResponse(full, freqs, fs), b = freqResponse(rounded, freqs, fs);
  let worst = 0;
  freqs.forEach((_, i) => {
    const before = Math.hypot(a.re[i], a.im[i]);
    if (before > 1e-3) worst = Math.max(worst, Math.abs(20 * Math.log10(Math.hypot(b.re[i], b.im[i]) / before)));
  });
  return worst;
}
