// The few complex-number operations that filter design needs.
export const cx = (re, im = 0) => ({ re, im });
export const add = (a, b) => cx(a.re + b.re, a.im + b.im);
export const sub = (a, b) => cx(a.re - b.re, a.im - b.im);
export const mul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const scale = (a, s) => cx(a.re * s, a.im * s);
export const neg = (a) => cx(-a.re, -a.im);
export const conj = (a) => cx(a.re, -a.im);
export const abs = (a) => Math.hypot(a.re, a.im);

export function div(a, b) {
  const d = b.re * b.re + b.im * b.im;
  return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
}

/** The square root with a non-negative real part. */
export function sqrt(a) {
  const m = abs(a);
  if (m === 0) return cx(0, 0);
  // Compute the larger part first, then the other from it, to avoid cancellation.
  if (a.re >= 0) {
    const re = Math.sqrt((m + a.re) / 2);
    return cx(re, a.im / (2 * re));
  }
  const im = Math.sqrt((m - a.re) / 2) * (a.im < 0 ? -1 : 1);
  return cx(a.im / (2 * im), im);
}

export const product = (list) => list.reduce(mul, cx(1, 0));
