// Test signals.
//
// Square, sawtooth and triangle waves are built from their Fourier series and
// stop below half the sample rate (band-limited). The "aliased" versions sample
// the ideal shape directly, so their upper harmonics fold back into the band:
// useful for showing what aliasing sounds like.
import { fft, ifft, nextPowerOfTwo } from './fft.js';

const TAU = 2 * Math.PI;

export const WAVE_TYPES = ['sine', 'square', 'sawtooth', 'triangle'];

/** Ideal shape as a function of position in the cycle, 0 ≤ u < 1. */
const IDEAL = {
  square: (u) => (u < 0.5 ? 1 : -1),
  sawtooth: (u) => 2 * ((u + 0.5) % 1) - 1,
  triangle: (u) => (u < 0.25 ? 4 * u : u < 0.75 ? 2 - 4 * u : 4 * u - 4),
};

// Size of harmonic k (of sin(k θ)) in each Fourier series.
const HARMONIC = {
  square: (k) => (k % 2 ? 4 / (Math.PI * k) : 0),
  sawtooth: (k) => ((k % 2 ? 2 : -2) / (Math.PI * k)),
  triangle: (k) => (k % 2 ? ((k % 4 === 1 ? 8 : -8) / (Math.PI * k) ** 2) : 0),
};

/**
 * @param {'sine'|'square'|'sawtooth'|'triangle'} type
 * @param {{freq: number, amp: number, fs: number, length: number,
 *          phase?: number, aliased?: boolean}} options  phase is in radians
 */
export function tone(type, { freq, amp = 1, fs, length, phase = 0, aliased = false }) {
  const x = new Float64Array(length);
  if (type === 'sine') {
    for (let n = 0; n < length; n++) x[n] = amp * Math.sin((TAU * freq * n) / fs + phase);
    return x;
  }
  if (!IDEAL[type]) throw new Error(`Unknown wave type: ${type}`);
  if (aliased) {
    for (let n = 0; n < length; n++) {
      const cycles = (freq * n) / fs + phase / TAU;
      // The small offset stops rounding from landing on the wrong side of a jump.
      x[n] = amp * IDEAL[type](((cycles + 1e-9) % 1 + 1) % 1);
    }
    return x;
  }
  if (freq === 0) return x;
  // Every harmonic below Nyquist.
  let count = Math.ceil(fs / 2 / Math.abs(freq)) - 1;
  if (count <= DIRECT_HARMONICS && count * length <= DIRECT_WORK) {
    for (let k = 1; k <= count; k++) {
      const a = amp * HARMONIC[type](k);
      if (a === 0) continue;
      for (let n = 0; n < length; n++) x[n] += a * Math.sin(k * ((TAU * freq * n) / fs + phase));
    }
    return x;
  }
  // A low note or a long signal is too much work to add up harmonic by harmonic.
  // Build one cycle with an inverse FFT and read it with linear interpolation.
  const table = cycleTable(type, Math.min(count, MAX_HARMONICS));
  const N = table.length - 1;
  for (let n = 0; n < length; n++) {
    const cycles = (freq * n) / fs + phase / TAU;
    const at = (cycles - Math.floor(cycles)) * N;
    const i = Math.min(N - 1, Math.floor(at));
    x[n] = amp * (table[i] + (at - i) * (table[i + 1] - table[i]));
  }
  return x;
}

const DIRECT_HARMONICS = 256;
const DIRECT_WORK = 5e6; // sine evaluations worth doing one by one
const MAX_HARMONICS = 16384;

/** One period of the band-limited wave, with the first sample repeated at the end. */
function cycleTable(type, count) {
  const N = 2 ** 18;
  const im = new Float64Array(N);
  for (let k = 1; k <= count; k++) {
    // These two bins together make HARMONIC(k)·sin(2πkj/N) after the inverse FFT.
    im[k] = -HARMONIC[type](k) * (N / 2);
    im[N - k] = -im[k];
  }
  const { re } = ifft(new Float64Array(N), im);
  const table = new Float64Array(N + 1);
  table.set(re);
  table[N] = re[0];
  return table;
}

/**
 * A sine whose frequency moves from f0 to f1 over the whole signal.
 * The phase is the integral of the instantaneous frequency.
 */
export function chirp({ f0, f1, amp = 1, fs, length, method = 'linear' }) {
  const T = length / fs;
  const x = new Float64Array(length);
  const log = method === 'logarithmic' && f0 > 0 && f1 > 0 && f0 !== f1;
  for (let n = 0; n < length; n++) {
    const t = n / fs;
    const cycles = log
      ? ((f0 * T) / Math.log(f1 / f0)) * ((f1 / f0) ** (t / T) - 1)
      : f0 * t + ((f1 - f0) * t * t) / (2 * T);
    x[n] = amp * Math.sin(TAU * cycles);
  }
  return x;
}

/** Seeded uniform generator (mulberry32), so a "random" signal can be repeated. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian white noise with standard deviation `amp` (Box-Muller transform). */
export function whiteNoise({ amp = 1, length, seed = 1 }) {
  const next = random(seed);
  const x = new Float64Array(length);
  for (let n = 0; n < length; n += 2) {
    const r = Math.sqrt(-2 * Math.log(1 - next()));
    const t = TAU * next();
    x[n] = amp * r * Math.cos(t);
    if (n + 1 < length) x[n + 1] = amp * r * Math.sin(t);
  }
  return x;
}

/** Noise whose power falls as 1/f, with RMS value `amp`. */
export function pinkNoise({ amp = 1, length, seed = 1 }) {
  if (length < 2) return new Float64Array(length);
  const N = nextPowerOfTwo(length);
  const { re, im } = fft(whiteNoise({ length: N, seed }));
  re[0] = im[0] = 0; // no DC
  for (let k = 1; k < N; k++) {
    const g = 1 / Math.sqrt(Math.min(k, N - k)); // power 1/f means amplitude 1/√f
    re[k] *= g;
    im[k] *= g;
  }
  const x = ifft(re, im).re.slice(0, length);
  const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / length);
  for (let n = 0; n < length; n++) x[n] *= amp / rms;
  return x;
}

const NOTES = [0, 4, 7, 12, 7, 4, 2, 5, 9, 14, 9, 5]; // semitones above middle C

/** A repeating run of quarter-second notes, faded in and out to avoid clicks. */
function melody({ amp, fs, length }) {
  const x = new Float64Array(length);
  const each = Math.round(fs / 4);
  let phase = 0;
  for (let n = 0; n < length; n++) {
    const note = Math.floor(n / each);
    const freq = 261.626 * 2 ** (NOTES[note % NOTES.length] / 12);
    const into = n - note * each;
    const fade = Math.min(1, into / (fs / 200), (each - into) / (fs / 50));
    phase += (TAU * freq) / fs;
    x[n] = amp * fade * Math.sin(phase);
  }
  return x;
}

/** Add up a list of parts such as {type: 'sine', freq: 440, amp: 0.5}. */
export function synthesize(parts, { fs, duration }) {
  const length = Math.max(1, Math.round(fs * duration));
  const out = new Float64Array(length);
  parts.forEach((part, index) => {
    const amp = part.amp ?? 0.5;
    let x;
    if (part.type === 'chirp') {
      x = chirp({ f0: part.freq, f1: part.freq2, amp, fs, length, method: part.method });
    } else if (part.type === 'melody') {
      x = melody({ amp, fs, length });
    } else if (part.type === 'white') {
      x = whiteNoise({ amp, length, seed: part.seed ?? index + 1 });
    } else if (part.type === 'pink') {
      x = pinkNoise({ amp, length, seed: part.seed ?? index + 1 });
    } else if (part.type === 'impulse') {
      x = new Float64Array(length);
      x[Math.min(length - 1, Math.round((part.at ?? 0) * fs))] = amp;
    } else {
      x = tone(part.type, { freq: part.freq, amp, fs, length, aliased: part.aliased });
    }
    for (let n = 0; n < length; n++) out[n] += x[n];
  });
  return out;
}
