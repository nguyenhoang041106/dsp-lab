// FIR design by the window method.
//
// The ideal lowpass filter with cutoff fc has the impulse response
//   h[n] = 2·(fc/fs) · sinc(2·(fc/fs)·n)
// which is infinitely long and starts before time zero. Shift it so that it is
// centred on (numtaps-1)/2, cut it to numtaps samples, and taper the cut ends
// with a window to reduce the ripple that truncation causes. Other filter types
// are sums and differences of lowpass responses.
import { getWindow } from './windows.js';

export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'bandstop'];

const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

/** Pass bands as fractions of Nyquist, after checking the cutoffs. */
function passBands(type, cutoff, fs) {
  if (!FILTER_TYPES.includes(type)) throw new Error(`Unknown filter type: ${type}`);
  const two = type === 'bandpass' || type === 'bandstop';
  const edges = (two ? Array.from(cutoff) : [cutoff]).map((f) => f / (fs / 2));
  if (edges.length !== (two ? 2 : 1) || !edges.every((f) => f > 0 && f < 1)) {
    throw new Error(`Cutoff frequencies must lie between 0 and ${fs / 2} Hz (half the sample rate)`);
  }
  if (two && !(edges[0] < edges[1])) throw new Error('The lower cutoff must be below the upper one');
  const [a, b] = edges;
  return {
    lowpass: [[0, a]],
    highpass: [[a, 1]],
    bandpass: [[a, b]],
    bandstop: [[0, a], [b, 1]],
  }[type];
}

/**
 * @param {{type: string, cutoff: number|number[], fs: number, numtaps: number,
 *          window?: string, beta?: number}} spec  cutoff is the half-gain point
 * @returns {Float64Array} the filter's coefficients (its impulse response)
 */
export function firWindow({ type, cutoff, fs, numtaps, window = 'hamming', beta }) {
  const bands = passBands(type, cutoff, fs);
  if (!Number.isInteger(numtaps) || numtaps < 2) throw new Error('numtaps must be 2 or more');
  if (numtaps % 2 === 0 && bands.at(-1)[1] === 1) {
    throw new Error(`A ${type} filter needs an odd number of taps (an even one is zero at Nyquist)`);
  }
  const w = getWindow(window, numtaps, { beta, symmetric: true });
  const h = new Float64Array(numtaps);
  const M = (numtaps - 1) / 2;
  for (let n = 0; n < numtaps; n++) {
    const m = n - M;
    let v = 0;
    for (const [left, right] of bands) v += right * sinc(right * m) - left * sinc(left * m);
    h[n] = v * w[n];
  }
  // Scale so that the gain is exactly 1 in the middle of the first pass band
  // (at 0 Hz for a lowpass, at Nyquist for a highpass).
  const [left, right] = bands[0];
  const at = left === 0 ? 0 : right === 1 ? 1 : (left + right) / 2;
  let gain = 0;
  for (let n = 0; n < numtaps; n++) gain += h[n] * Math.cos(Math.PI * (n - M) * at);
  for (let n = 0; n < numtaps; n++) h[n] /= gain;
  return h;
}

/**
 * Kaiser's formulas: how many taps, and which window beta, give a stop band
 * `attenuationDb` down with a transition `widthHz` wide.
 */
export function kaiserOrder(attenuationDb, widthHz, fs) {
  const A = Math.abs(attenuationDb);
  if (A < 8) throw new Error('Attenuation must be at least 8 dB for this estimate');
  const beta = A > 50 ? 0.1102 * (A - 8.7)
    : A > 21 ? 0.5842 * (A - 21) ** 0.4 + 0.07886 * (A - 21)
      : 0;
  const numtaps = Math.ceil((A - 7.95) / (2.285 * Math.PI * (widthHz / (fs / 2))) + 1);
  return { numtaps, beta };
}
