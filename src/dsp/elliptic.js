// Jacobi elliptic functions by Landen's transformation, after S. J. Orfanidis,
// "Lecture Notes on Elliptic Filter Design". Arguments are measured in quarter
// periods: sn(u, k) here means sn(u·K, k), so sn(1, k) = 1.
import { add, cx, div, mul, scale, sqrt, sub } from './complex.js';

/**
 * Each step maps the modulus k to a much smaller one; after a few steps it is
 * so near zero that the elliptic functions are just sine and cosine.
 */
const complementOf = (k) => Math.sqrt((1 - k) * (1 + k)); // k' = √(1 − k²)

// A modulus very near 1 rounds to exactly 1 and loses all information, so
// callers that know the complement k' pass it in alongside k.
function landen(k, complement = complementOf(k)) {
  const moduli = [];
  while (k > 1e-15 && moduli.length < 30) {
    k = (k / (1 + complement)) ** 2;
    moduli.push(k);
    complement = complementOf(k);
  }
  return moduli;
}

/** Complete elliptic integral of the first kind, K(k). */
export function ellipticK(k, complement) {
  return landen(k, complement).reduce((K, v) => K * (1 + v), Math.PI / 2);
}

/** Climb back up the Landen sequence, starting from a circular function. */
function ascend(w, moduli) {
  for (let n = moduli.length - 1; n >= 0; n--) {
    const v = moduli[n];
    w = div(scale(w, 1 + v), add(cx(1), scale(mul(w, w), v)));
  }
  return w;
}

const csin = ({ re, im }) => cx(Math.sin(re) * Math.cosh(im), Math.cos(re) * Math.sinh(im));
const ccos = ({ re, im }) => cx(Math.cos(re) * Math.cosh(im), -Math.sin(re) * Math.sinh(im));

export const sn = (u, k, complement) => ascend(csin(scale(u, Math.PI / 2)), landen(k, complement));
export const cd = (u, k, complement) => ascend(ccos(scale(u, Math.PI / 2)), landen(k, complement));

/** The inverse of sn: the u with sn(u, k) = w. */
export function asn(w, k) {
  let previous = k;
  for (const v of landen(k)) {
    const root = sqrt(sub(cx(1), scale(mul(w, w), previous * previous)));
    w = div(scale(w, 2), scale(add(cx(1), root), 1 + v));
    previous = v;
  }
  // asin(w) = -i·ln(i·w + sqrt(1 - w²))
  const root = sqrt(sub(cx(1), mul(w, w)));
  const s = add(cx(-w.im, w.re), root);
  return scale(cx(Math.atan2(s.im, s.re), -Math.log(Math.hypot(s.re, s.im))), 2 / Math.PI);
}

/**
 * The degree equation: given the filter order and the ripple ratio k1, find the
 * modulus k that fixes where the pass band ends and the stop band begins.
 * @returns {{k: number, complement: number}}
 */
export function degreeEquation(order, k1) {
  const k1c = complementOf(k1);
  let complement = k1c ** order;
  for (let i = 1; i <= Math.floor(order / 2); i++) {
    complement *= sn(cx((2 * i - 1) / order), k1c, k1).re ** 4;
  }
  return { k: complementOf(complement), complement };
}
