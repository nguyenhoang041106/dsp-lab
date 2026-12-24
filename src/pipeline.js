// From the settings on the page to a designed filter and its output. No DOM
// here, so all of it is tested in Node.
import { firWindow, kaiserOrder } from './dsp/fir.js';
import { remez } from './dsp/remez.js';
import { designIir, iirOrder, MAX_ORDER } from './dsp/iir.js';
import { firFilter, sosFilter, sosFiltFilt } from './dsp/filter.js';
import { freqResponse, plotFrequencies } from './dsp/response.js';

export const MAX_TAPS = 1001;
export const MAX_REMEZ_TAPS = 501;

const FAMILY_NAMES = { butter: 'Butterworth', cheby1: 'Chebyshev I', cheby2: 'Chebyshev II', ellip: 'Elliptic' };

export function defaultFilter() {
  return {
    method: 'iir',        // none | iir | firwin | remez
    type: 'lowpass',
    f1: 1000,             // cutoff, or lower cutoff (Hz)
    f2: 2000,             // upper cutoff for band filters
    family: 'butter',
    order: 6,
    rp: 1,                // pass-band ripple, dB
    rs: 40,               // stop-band attenuation, dB
    auto: false,          // choose the order from a specification
    stop1: 1500,          // stop edge(s) for that specification
    stop2: 2600,
    numtaps: 101,
    window: 'hamming',
    beta: 8.6,
    width: 400,           // transition width for Parks-McClellan and Kaiser
    stopWeight: 1,
  };
}

const isBand = (type) => type === 'bandpass' || type === 'bandstop';
const cutoffOf = (s) => (isBand(s.type) ? [s.f1, s.f2] : s.f1);

/** An empty number box arrives as NaN; say which one it is. */
function need(value, ok, message) {
  if (!(Number.isFinite(value) && ok(value))) throw new Error(message);
}

function checkFrequencies(s, fs) {
  const list = [cutoffOf(s)].flat();
  if (!list.every((f) => Number.isFinite(f) && f > 0 && f < fs / 2)) {
    throw new Error(`Cutoff frequencies must lie between 0 and ${fs / 2} Hz (half the sample rate)`);
  }
  if (isBand(s.type) && !(s.f1 < s.f2)) throw new Error('The lower cutoff must be below the upper one');
}

/** Bands [from, to, wanted gain] around the cutoffs, each transition `width` wide. */
function transitionBands(s, fs) {
  const half = s.width / 2;
  if (!(s.width > 0)) throw new Error('The transition width must be above 0 Hz');
  const cuts = [cutoffOf(s)].flat();
  const edges = [0, ...cuts.flatMap((f) => [f - half, f + half]), fs / 2];
  for (let i = 1; i < edges.length; i++) {
    if (!(edges[i] > edges[i - 1])) {
      throw new Error(`A ${s.width} Hz transition does not fit around these cutoffs; make it narrower`);
    }
  }
  const gains = { lowpass: [1, 0], highpass: [0, 1], bandpass: [0, 1, 0], bandstop: [1, 0, 1] }[s.type];
  return gains.map((gain, b) => [edges[2 * b], edges[2 * b + 1], gain]);
}

/**
 * The bands the settings actually promise something about, or null if they
 * promise nothing (a plain cutoff-and-order design).
 */
export function specBands(s, fs) {
  if (s.method === 'remez' || (s.method === 'firwin' && s.auto)) return transitionBands(s, fs);
  if (s.method === 'iir' && s.auto) {
    const n = fs / 2;
    return {
      lowpass: [[0, s.f1, 1], [s.stop1, n, 0]],
      highpass: [[0, s.stop1, 0], [s.f1, n, 1]],
      bandpass: [[0, s.stop1, 0], [s.f1, s.f2, 1], [s.stop2, n, 0]],
      bandstop: [[0, s.f1, 1], [s.stop1, s.stop2, 0], [s.f2, n, 1]],
    }[s.type];
  }
  return null;
}

/** Worst loss in the pass bands and least attenuation in the stop bands, in dB. */
export function measureBands(filter, fs, bands) {
  let low = Infinity, high = -Infinity, leak = 0;
  const nearPoles = plotFrequencies([filter], fs, 2);
  for (const [from, to, gain] of bands) {
    const freqs = Array.from({ length: 2001 }, (_, i) => from + ((to - from) * i) / 2000)
      .concat(Array.from(nearPoles).filter((f) => f > from && f < to));
    const h = freqResponse(filter, freqs, fs);
    for (let i = 0; i < freqs.length; i++) {
      const mag = Math.hypot(h.re[i], h.im[i]);
      if (gain) { low = Math.min(low, mag); high = Math.max(high, mag); }
      else leak = Math.max(leak, mag);
    }
  }
  return {
    passLossDb: -20 * Math.log10(low),
    passPeakDb: 20 * Math.log10(high),
    stopAttenuationDb: -20 * Math.log10(leak),
  };
}

/**
 * At extreme orders rounding spoils the design. Check the filter against the
 * figure it was designed to: ripple in the pass band, or for Chebyshev II the
 * attenuation in the stop band.
 */
function precisionNotes(d, s, cutoff, fs) {
  if (d.zpk.p.some((p) => Math.hypot(p.re, p.im) >= 1 - 1e-12)) {
    throw new Error('This filter is numerically unstable: a pole reaches the unit circle. Lower the order.');
  }
  const [a, b] = [cutoff].flat();
  const n = fs / 2;
  const inside = { lowpass: [[0, a]], highpass: [[a, n]], bandpass: [[a, b]], bandstop: [[0, a], [b, n]] };
  const outside = { lowpass: [[a, n]], highpass: [[0, a]], bandpass: [[0, a], [b, n]], bandstop: [[a, b]] };
  const bands = s.family === 'cheby2' ? outside[s.type].map((x) => [...x, 0]) : inside[s.type].map((x) => [...x, 1]);
  const m = measureBands(d, fs, bands);
  const advice = 'At this order double precision is not enough; lower the order.';
  if (s.family === 'cheby2') {
    return m.stopAttenuationDb >= s.rs - 0.1 ? []
      : [`The stop band is only ${m.stopAttenuationDb.toFixed(1)} dB down instead of ${s.rs} dB. ${advice}`];
  }
  const allowed = s.family === 'butter' ? 10 * Math.log10(2) : s.rp;
  return m.passLossDb <= allowed + Math.max(0.05, 0.02 * allowed) && m.passPeakDb <= 0.05 ? []
    : [`The pass band loses ${m.passLossDb.toFixed(2)} dB where it should lose at most ${allowed.toFixed(2)} dB. ${advice}`];
}

/**
 * @returns null for "no filter", otherwise
 *   {taps} or {sos, zpk}, plus {kind: 'fir'|'iir', label, notes}
 */
export function designFilter(s, fs) {
  if (s.method === 'none') return null;
  checkFrequencies(s, fs);
  const notes = [];

  if (s.method === 'iir') {
    if (s.auto) {
      for (const edge of isBand(s.type) ? [s.stop1, s.stop2] : [s.stop1]) {
        need(edge, (f) => f > 0 && f < fs / 2, `Stop edges must lie between 0 and ${fs / 2} Hz`);
      }
    } else {
      need(s.order, (n) => Number.isInteger(n) && n >= 1 && n <= MAX_ORDER, `The order must be a whole number from 1 to ${MAX_ORDER}`);
    }
    if (s.auto || s.family === 'cheby1' || s.family === 'ellip') need(s.rp, (v) => v > 0, 'The pass-band ripple must be a number of dB above 0');
    if (s.auto || s.family === 'cheby2' || s.family === 'ellip') need(s.rs, (v) => v > 0, 'The stop attenuation must be a number of dB above 0');
    let { order } = s;
    let cutoff = cutoffOf(s);
    if (s.auto) {
      const stopEdge = isBand(s.type) ? [s.stop1, s.stop2] : s.stop1;
      const needed = iirOrder({ family: s.family, type: s.type, passEdge: cutoff, stopEdge, fs, rp: s.rp, rs: s.rs });
      if (!Number.isFinite(needed.order)) {
        throw new Error('No order meets this: the pass-band ripple is too small to compute with. Ask for a larger one.');
      }
      if (needed.order > MAX_ORDER) {
        throw new Error(`This specification needs order ${needed.order}, above the limit of ${MAX_ORDER}. `
          + 'Widen the gap between pass and stop edges, or ask for less attenuation.');
      }
      ({ order, cutoff } = needed);
    }
    const d = designIir({ family: s.family, type: s.type, cutoff, fs, order, rp: s.rp, rs: s.rs });
    notes.push(...precisionNotes(d, s, cutoff, fs));
    // Removing an IIR filter's delay means running it forwards then backwards.
    return { kind: 'iir', ...d, order, notes, zeroPhase: Boolean(s.removeDelay), label: `${FAMILY_NAMES[s.family]} ${s.type}, order ${order}` };
  }

  let { numtaps, window, beta } = s;
  const kaiser = s.method === 'firwin' && s.auto;
  if (kaiser) {
    transitionBands(s, fs); // checks that the transition fits
    need(s.rs, (v) => v >= 8 && v <= 200, 'The stop attenuation must be between 8 and 200 dB');
    ({ numtaps, beta } = kaiserOrder(s.rs, s.width, fs));
    numtaps = Math.max(3, numtaps);
    window = 'kaiser';
  } else if (s.method === 'firwin' && window === 'kaiser') {
    need(beta, (v) => v >= 0 && v <= 20, 'The Kaiser beta must be between 0 and 20');
  }
  const limit = s.method === 'remez' ? MAX_REMEZ_TAPS : MAX_TAPS;
  if (!Number.isInteger(numtaps) || numtaps < 3 || numtaps > limit) {
    throw new Error(kaiser
      ? `This specification needs ${numtaps} taps, above the limit of ${limit}. Widen the transition.`
      : `The number of taps must be a whole number from 3 to ${limit}`);
  }
  if (numtaps % 2 === 0 && (s.type === 'highpass' || s.type === 'bandstop')) {
    notes.push(`Used ${numtaps + 1} taps: an even number cannot pass Nyquist.`);
    numtaps += 1;
  }

  if (s.method === 'firwin') {
    const taps = firWindow({ type: s.type, cutoff: cutoffOf(s), fs, numtaps, window, beta });
    return { kind: 'fir', taps, notes, label: `${window} window ${s.type}, ${numtaps} taps` };
  }
  if (s.method === 'remez') {
    const bands = transitionBands(s, fs);
    if (!(s.stopWeight >= 1e-3 && s.stopWeight <= 1e3)) throw new Error('The stop-band weight must be between 0.001 and 1000');
    const r = remez({
      numtaps, fs,
      bands: bands.map(([lo, hi]) => [lo, hi]),
      desired: bands.map((b) => b[2]),
      weight: bands.map((b) => (b[2] ? 1 : s.stopWeight)),
    });
    if (!r.sound) {
      throw new Error(`Parks-McClellan could not compute a sound ${numtaps}-tap filter for this transition, `
        + 'usually because the ripple is too small for double precision. Use fewer taps or a narrower transition.');
    }
    if (!r.converged) notes.push('The exchange did not converge; the filter may not be optimal. Try fewer taps.');
    return { kind: 'fir', taps: r.taps, notes, label: `Parks-McClellan ${s.type}, ${numtaps} taps` };
  }
  throw new Error(`Unknown design method: ${s.method}`);
}

/**
 * Filter a signal. With removeDelay, an FIR output is shifted back by half the
 * filter length and an IIR filter is run forwards then backwards.
 */
export function applyFilter(filter, x, { removeDelay = false } = {}) {
  if (!filter) return Float64Array.from(x);
  if (filter.kind === 'iir') return removeDelay ? sosFiltFilt(filter.sos, x) : sosFilter(filter.sos, x);
  if (!removeDelay) return firFilter(filter.taps, x);
  const delay = Math.floor((filter.taps.length - 1) / 2);
  const padded = new Float64Array(x.length + delay);
  padded.set(x);
  return firFilter(filter.taps, padded).slice(delay);
}
