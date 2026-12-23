// Discrete Fourier transform, written from the definition upwards.
//
//   X[k] = sum over n of x[n] * e^(-2πi k n / N),   k = 0 … N-1
//
// Complex values are kept as two Float64Arrays (real parts, imaginary parts).

/** The definition itself: N outputs, each a sum of N terms, so O(N²). */
export function dft(re, im) {
  const N = re.length;
  const outRe = new Float64Array(N);
  const outIm = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    for (let n = 0; n < N; n++) {
      // Reduce k*n modulo N first so the angle stays small and accurate.
      const angle = (-2 * Math.PI * ((k * n) % N)) / N;
      const c = Math.cos(angle), s = Math.sin(angle);
      const xr = re[n], xi = im ? im[n] : 0;
      outRe[k] += xr * c - xi * s;
      outIm[k] += xr * s + xi * c;
    }
  }
  return { re: outRe, im: outIm };
}

export const isPowerOfTwo = (n) => n > 0 && (n & (n - 1)) === 0;

export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

// Tables of e^(-2πi j / N) for j < N/2, kept per size.
const twiddleCache = new Map();
function twiddles(N) {
  let t = twiddleCache.get(N);
  if (!t) {
    const cos = new Float64Array(N >> 1);
    const sin = new Float64Array(N >> 1);
    for (let j = 0; j < N >> 1; j++) {
      cos[j] = Math.cos((-2 * Math.PI * j) / N);
      sin[j] = Math.sin((-2 * Math.PI * j) / N);
    }
    t = { cos, sin };
    twiddleCache.set(N, t);
  }
  return t;
}

/**
 * Iterative radix-2 Cooley-Tukey, in place. The length must be a power of two.
 *
 * A length-N transform splits into the transforms of the even and odd samples:
 *   X[k]       = E[k] + W^k O[k]
 *   X[k + N/2] = E[k] - W^k O[k],     W = e^(-2πi/N)
 * Putting the input in bit-reversed order lets the splits be undone bottom-up,
 * giving O(N log N) work instead of O(N²).
 */
export function radix2(re, im) {
  const N = re.length;
  if (!isPowerOfTwo(N)) throw new Error(`radix2 needs a power-of-two length, got ${N}`);

  // Bit-reversal permutation: j counts upwards with its bits mirrored.
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }

  const { cos, sin } = twiddles(N);
  for (let size = 2; size <= N; size *= 2) {
    const half = size >> 1;
    const step = N / size; // stride through the twiddle table
    for (let start = 0; start < N; start += size) {
      for (let j = 0; j < half; j++) {
        const a = start + j, b = a + half;
        const wr = cos[j * step], wi = sin[j * step];
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Bluestein's algorithm: a transform of any length, as one convolution.
 *
 * Using k n = (k² + n² - (k-n)²) / 2, the DFT becomes
 *   X[k] = c[k] * sum over n of (x[n] c[n]) * conj(c[k-n]),   c[m] = e^(-πi m² / N)
 * and a convolution can be done with power-of-two FFTs of length M >= 2N-1.
 */
function bluestein(re, im) {
  const N = re.length;
  const M = nextPowerOfTwo(2 * N - 1);
  const chirpRe = new Float64Array(N), chirpIm = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const angle = (-Math.PI * ((n * n) % (2 * N))) / N; // m² mod 2N keeps precision
    chirpRe[n] = Math.cos(angle);
    chirpIm[n] = Math.sin(angle);
  }

  const aRe = new Float64Array(M), aIm = new Float64Array(M);
  const bRe = new Float64Array(M), bIm = new Float64Array(M);
  for (let n = 0; n < N; n++) {
    aRe[n] = re[n] * chirpRe[n] - im[n] * chirpIm[n];
    aIm[n] = re[n] * chirpIm[n] + im[n] * chirpRe[n];
    bRe[n] = chirpRe[n];
    bIm[n] = -chirpIm[n];
    if (n) { bRe[M - n] = bRe[n]; bIm[M - n] = bIm[n]; } // negative indices wrap
  }
  radix2(aRe, aIm);
  radix2(bRe, bIm);
  for (let i = 0; i < M; i++) {
    const r = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    const q = aRe[i] * bIm[i] + aIm[i] * bRe[i];
    aRe[i] = r;
    aIm[i] = -q; // conjugate now, so a forward FFT acts as the inverse
  }
  radix2(aRe, aIm);

  const outRe = new Float64Array(N), outIm = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const r = aRe[k] / M, q = -aIm[k] / M;
    outRe[k] = r * chirpRe[k] - q * chirpIm[k];
    outIm[k] = r * chirpIm[k] + q * chirpRe[k];
  }
  return { re: outRe, im: outIm };
}

/** DFT of any length. The input is not modified; `im` may be left out. */
export function fft(re, im) {
  const N = re.length;
  if (im && im.length !== N) throw new Error('fft: real and imaginary parts differ in length');
  const r = Float64Array.from(re);
  const i = im ? Float64Array.from(im) : new Float64Array(N);
  if (N <= 1) return { re: r, im: i };
  if (!isPowerOfTwo(N)) return bluestein(r, i);
  radix2(r, i);
  return { re: r, im: i };
}

/** Inverse DFT, using ifft(X) = conj(fft(conj(X))) / N. */
export function ifft(re, im) {
  const N = re.length;
  const conj = new Float64Array(N);
  if (im) for (let i = 0; i < N; i++) conj[i] = -im[i];
  const out = fft(re, conj);
  for (let i = 0; i < N; i++) {
    out.re[i] /= N;
    out.im[i] = -out.im[i] / N;
  }
  return out;
}
