// Window functions. A window tapers a block of samples before an FFT (to reduce
// leakage into far-away bins) or an ideal filter's impulse response (to reduce
// ripple).
//
// "Symmetric" windows end as they begin and are used for filter design.
// "Periodic" windows are one sample short of a full period and are used for
// spectrum analysis. A periodic window of length N is the first N samples of a
// symmetric window of length N+1.

/** Modified Bessel function of the first kind, order zero, by its power series. */
export function besselI0(x) {
  const q = (x * x) / 4;
  let term = 1, sum = 1;
  for (let k = 1; k < 500; k++) {
    term *= q / (k * k);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return sum;
}

// Sum-of-cosines windows: w[n] = a0 - a1 cos(t) + a2 cos(2t) - …, t = 2πn/(L-1)
const COSINE_TERMS = {
  boxcar: [1],
  hann: [0.5, 0.5],
  hamming: [0.54, 0.46],
  blackman: [0.42, 0.5, 0.08],
  blackmanharris: [0.35875, 0.48829, 0.14128, 0.01168],
  flattop: [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368],
};

export const WINDOW_NAMES = [...Object.keys(COSINE_TERMS), 'triang', 'kaiser'];

/**
 * @param {string} name    one of WINDOW_NAMES
 * @param {number} length  number of samples
 * @param {{beta?: number, symmetric?: boolean}} [options] beta applies to Kaiser
 * @returns {Float64Array}
 */
export function getWindow(name, length, { beta = 8.6, symmetric = false } = {}) {
  if (!WINDOW_NAMES.includes(name)) throw new Error(`Unknown window: ${name}`);
  if (length <= 1) return new Float64Array(Math.max(length, 0)).fill(1);
  const L = symmetric ? length : length + 1; // periodic: build one longer, drop the last
  const w = new Float64Array(length);
  for (let n = 0; n < length; n++) {
    if (name === 'kaiser') {
      const r = (2 * n) / (L - 1) - 1; // runs from -1 to 1
      w[n] = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / besselI0(beta);
    } else if (name === 'triang') {
      const half = Math.floor((L + 1) / 2);
      const m = Math.min(n + 1, L - n);
      w[n] = L % 2 ? m / half : (2 * m - 1) / L;
    } else {
      const t = (2 * Math.PI * n) / (L - 1);
      let v = 0, sign = 1;
      COSINE_TERMS[name].forEach((a, j) => { v += sign * a * Math.cos(j * t); sign = -sign; });
      w[n] = v;
    }
  }
  return w;
}
