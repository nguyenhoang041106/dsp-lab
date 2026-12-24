// From samples to what is plotted: amplitude spectrum, power density and
// short-time transform.
import { fft, radix2, isPowerOfTwo } from './fft.js';
import { getWindow } from './windows.js';

/**
 * One-sided amplitude spectrum. A sine of amplitude A reads A at its bin.
 * The window shrinks every peak by its average value, so divide by sum(w); the
 * factor 2 puts the negative-frequency half back (not for DC and Nyquist).
 */
export function amplitudeSpectrum(x, fs, { window = 'hann', nfft } = {}) {
  const N = x.length;
  const w = getWindow(window, N);
  const size = Math.max(nfft ?? N, N);
  const block = new Float64Array(size);
  let gain = 0;
  for (let n = 0; n < N; n++) { block[n] = x[n] * w[n]; gain += w[n]; }
  const { re, im } = fft(block);
  const bins = (size >> 1) + 1;
  const freq = new Float64Array(bins), amp = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    freq[k] = (k * fs) / size;
    const twoSided = k === 0 || 2 * k === size ? 1 : 2;
    amp[k] = gain ? (twoSided * Math.hypot(re[k], im[k])) / gain : 0;
  }
  return { freq, amp };
}

/** 20·log10 of an amplitude, never below `floor`. */
export function toDb(values, floor = -160) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] = values[i] > 0 ? Math.max(floor, 20 * Math.log10(values[i])) : floor;
  }
  return out;
}

/**
 * The strongest bin, refined by fitting a parabola through it and its two
 * neighbours (in dB), which places a tone between bins.
 */
export function findPeak({ freq, amp }, fromBin = 1) {
  let k = fromBin;
  for (let i = fromBin + 1; i < amp.length; i++) if (amp[i] > amp[k]) k = i;
  if (k <= 0 || k >= amp.length - 1 || !(amp[k - 1] > 0 && amp[k + 1] > 0)) {
    return { freq: freq[k] ?? 0, amp: amp[k] ?? 0 };
  }
  const [a, b, c] = [amp[k - 1], amp[k], amp[k + 1]].map((v) => Math.log(v));
  const offset = (0.5 * (a - c)) / (a - 2 * b + c || 1);
  return { freq: freq[k] + offset * (freq[1] - freq[0]), amp: Math.exp(b - 0.25 * (a - c) * offset) };
}

/**
 * Welch's estimate of power spectral density (units²/Hz): average the windowed
 * periodograms of overlapping segments. Averaging trades frequency resolution
 * for a steadier estimate.
 */
export function welch(x, fs, { segment = 1024, overlap = segment >> 1, window = 'hann' } = {}) {
  const size = Math.min(segment, x.length);
  const hop = Math.max(1, size - Math.min(overlap, size - 1));
  const w = getWindow(window, size);
  const norm = fs * w.reduce((s, v) => s + v * v, 0);
  const bins = (size >> 1) + 1;
  const psd = new Float64Array(bins);
  let count = 0;
  const block = new Float64Array(size);
  for (let start = 0; start + size <= x.length; start += hop, count++) {
    for (let n = 0; n < size; n++) block[n] = x[start + n] * w[n];
    const { re, im } = fft(block);
    for (let k = 0; k < bins; k++) psd[k] += re[k] ** 2 + im[k] ** 2;
  }
  const freq = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    freq[k] = (k * fs) / size;
    const twoSided = k === 0 || 2 * k === size ? 1 : 2;
    psd[k] = (twoSided * psd[k]) / (norm * (count || 1));
  }
  return { freq, psd };
}

/**
 * Short-time Fourier transform: the amplitude spectrum of successive windowed
 * frames. `data[frame * bins + k]` is the amplitude of bin k in that frame.
 * Frame f is centred on sample f·hop. Near the ends the frame is slid inwards so
 * that it stays inside the signal: a frame half full of zeros would show the
 * sudden start or stop as energy at every frequency.
 */
export function stft(x, fs, { size = 1024, hop = size >> 2, window = 'hann', maxColumns = Infinity } = {}) {
  if (!isPowerOfTwo(size)) throw new Error('stft: frame size must be a power of two');
  const w = getWindow(window, size);
  const gain = w.reduce((s, v) => s + v, 0);
  const bins = (size >> 1) + 1;
  const frames = Math.max(1, Math.floor((x.length - 1) / hop) + 1);
  // A long signal keeps every frame but shows the loudest of each group of them.
  const group = Math.max(1, Math.ceil(frames / maxColumns));
  const columns = Math.ceil(frames / group);
  const data = new Float32Array(columns * bins);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    const start = Math.max(0, Math.min(f * hop - (size >> 1), x.length - size));
    for (let n = 0; n < size; n++) {
      const i = start + n;
      re[n] = i < x.length ? x[i] * w[n] : 0; // short signals are zero-padded
      im[n] = 0;
    }
    radix2(re, im);
    for (let k = 0; k < bins; k++) {
      const twoSided = k === 0 || 2 * k === size ? 1 : 2;
      const at = Math.floor(f / group) * bins + k;
      data[at] = Math.max(data[at], (twoSided * Math.hypot(re[k], im[k])) / gain);
    }
  }
  const step = (group * hop) / fs; // seconds per column
  return { data, frames: columns, bins, binWidth: fs / size, step, time: (f) => f * step };
}

/**
 * Amplitude spectrum averaged (in power) over half-overlapping segments. A
 * steady tone still reads its amplitude, while noise settles to a smooth floor.
 * Signals shorter than a segment are transformed whole, zero-padded.
 */
export function averageSpectrum(x, fs, { segment = 4096, window = 'hann' } = {}) {
  const size = Math.min(segment, x.length);
  const w = getWindow(window, size);
  const gain = w.reduce((s, v) => s + v, 0);
  const bins = (segment >> 1) + 1;
  const freq = Float64Array.from({ length: bins }, (_, k) => (k * fs) / segment);
  const power = new Float64Array(bins);
  const re = new Float64Array(segment), im = new Float64Array(segment);
  const hop = Math.max(1, size >> 1);
  // Half-overlapping blocks, plus one against the end so that nothing is left out.
  const starts = [];
  for (let start = 0; size && start + size <= x.length; start += hop) starts.push(start);
  if (starts.length && starts.at(-1) + size < x.length) starts.push(x.length - size);
  const count = starts.length;
  for (const start of starts) {
    re.fill(0);
    im.fill(0);
    for (let n = 0; n < size; n++) re[n] = x[start + n] * w[n];
    radix2(re, im);
    for (let k = 0; k < bins; k++) power[k] += re[k] * re[k] + im[k] * im[k];
  }
  const amp = new Float64Array(bins);
  for (let k = 0; k < bins; k++) {
    const twoSided = k === 0 || 2 * k === segment ? 1 : 2;
    amp[k] = count && gain ? (twoSided * Math.sqrt(power[k] / count)) / gain : 0;
  }
  return { freq, amp };
}
