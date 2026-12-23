// Running signals through filters.
import { nextPowerOfTwo, radix2 } from './fft.js';

/** y[n] = Σ h[k]·x[n−k], all len(x) + len(h) − 1 outputs. */
export function convolve(x, h) {
  const y = new Float64Array(x.length + h.length - 1);
  for (let n = 0; n < x.length; n++) {
    for (let k = 0; k < h.length; k++) y[n + k] += x[n] * h[k];
  }
  return y;
}

/**
 * The same result through the FFT, by overlap-add: convolution in time is
 * multiplication in frequency, so cut x into blocks, filter each with one
 * multiplication of transforms, and add the overlapping tails.
 */
export function fftConvolve(x, h) {
  const out = new Float64Array(x.length + h.length - 1);
  const N = nextPowerOfTwo(Math.max(64, 4 * h.length));
  const block = N - h.length + 1;
  const hRe = new Float64Array(N), hIm = new Float64Array(N);
  hRe.set(h);
  radix2(hRe, hIm);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let start = 0; start < x.length; start += block) {
    re.fill(0);
    im.fill(0);
    for (let n = 0; n < block && start + n < x.length; n++) re[n] = x[start + n];
    radix2(re, im);
    for (let k = 0; k < N; k++) {
      const r = re[k] * hRe[k] - im[k] * hIm[k];
      const q = re[k] * hIm[k] + im[k] * hRe[k];
      re[k] = r;
      im[k] = -q; // inverse transform by conjugating twice
    }
    radix2(re, im);
    for (let n = 0; n < N && start + n < out.length; n++) out[start + n] += re[n] / N;
  }
  return out;
}

/** Causal FIR filtering: the output is as long as the input. */
export function firFilter(h, x) {
  if (!x.length) return new Float64Array(0);
  const full = h.length > 64 && x.length > 64 ? fftConvolve(x, h) : convolve(x, h);
  return full.slice(0, x.length);
}

/**
 * A cascade of biquads in transposed direct form II, which needs two state
 * values per section:
 *   y = b0·x + s1,   s1 = b1·x − a1·y + s2,   s2 = b2·x − a2·y
 * `state` (one [s1, s2] per section) is used and updated if given.
 */
export function sosFilter(sos, x, state) {
  const y = Float64Array.from(x);
  sos.forEach(([b0, b1, b2, , a1, a2], i) => {
    let s1 = state ? state[i][0] : 0;
    let s2 = state ? state[i][1] : 0;
    for (let n = 0; n < y.length; n++) {
      const input = y[n];
      const output = b0 * input + s1;
      s1 = b1 * input - a1 * output + s2;
      s2 = b2 * input - a2 * output;
      y[n] = output;
    }
    if (state) { state[i][0] = s1; state[i][1] = s2; }
  });
  return y;
}

/**
 * The same equation with one long numerator and denominator (a[0] = 1). Used to
 * show why high-order filters are not run this way.
 */
export function directFilter({ b, a }, x) {
  const y = new Float64Array(x.length);
  for (let n = 0; n < x.length; n++) {
    let v = 0;
    for (let k = 0; k < b.length && k <= n; k++) v += b[k] * x[n - k];
    for (let k = 1; k < a.length && k <= n; k++) v -= a[k] * y[n - k];
    y[n] = v;
  }
  return y;
}

/** The state each section settles into for a constant input of 1. */
function steadyState(sos) {
  let level = 1;
  return sos.map(([b0, b1, b2, , a1, a2]) => {
    const gain = (b0 + b1 + b2) / (1 + a1 + a2);
    const s2 = b2 - a2 * gain;
    const s1 = b1 - a1 * gain + s2;
    const state = [s1 * level, s2 * level];
    level *= gain;
    return state;
  });
}

/**
 * Zero-phase filtering: forwards, then backwards, so the two delays cancel (and
 * the magnitude response is applied twice). The ends are extended by point
 * reflection and the states started as if settled, to limit start-up transients.
 * Needs the whole signal, so it cannot run in real time.
 */
export function sosFiltFilt(sos, x) {
  const trailing = Math.min(sos.filter((s) => s[2] === 0).length, sos.filter((s) => s[5] === 0).length);
  const pad = Math.min(3 * (2 * sos.length + 1 - trailing), x.length - 1);
  if (x.length === 0) return new Float64Array(0);
  const n = x.length;
  const ext = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) {
    ext[i] = 2 * x[0] - x[pad - i];
    ext[pad + n + i] = 2 * x[n - 1] - x[n - 2 - i];
  }
  ext.set(x, pad);
  const zi = steadyState(sos);
  const run = (signal) => sosFilter(sos, signal, zi.map(([a, b]) => [a * signal[0], b * signal[0]]));
  const forward = run(ext);
  const backward = run(forward.reverse()).reverse();
  return backward.slice(pad, pad + n);
}
