// IIR design the classical way:
//   1. take an analog lowpass prototype with its edge at 1 rad/s;
//   2. move it to the wanted band by substituting for s;
//   3. map the s-plane to the z-plane with the bilinear transform;
//   4. group the poles and zeros into second-order sections (biquads).
// Filters are described by their zeros, poles and gain throughout, because
// multiplying them out into long polynomials loses accuracy quickly.
import { abs, add, conj, cx, div, mul, neg, product, scale, sqrt, sub } from './complex.js';
import { asn, cd, degreeEquation, ellipticK, sn } from './elliptic.js';
import { FILTER_TYPES } from './fir.js';

export const IIR_FAMILIES = ['butter', 'cheby1', 'cheby2', 'ellip'];
export const MAX_ORDER = 24;
// Beyond these, double precision cannot show the difference (or the filter is useless).
export const MAX_RIPPLE_DB = 20;
export const MAX_ATTENUATION_DB = 200;

function checkRipple(rp) {
  if (!(rp > 0 && rp <= MAX_RIPPLE_DB)) throw new Error(`Pass-band ripple must be above 0 and at most ${MAX_RIPPLE_DB} dB`);
}
function checkAttenuation(rs) {
  if (!(rs > 0 && rs <= MAX_ATTENUATION_DB)) {
    throw new Error(`Stop-band attenuation must be above 0 and at most ${MAX_ATTENUATION_DB} dB`);
  }
}

const realPart = (z) => z.re;
const negProduct = (list) => product(list.map(neg));

// ---------- analog lowpass prototypes ----------

/** Butterworth: |H|² = 1/(1 + ω^2N). Poles evenly spaced on a half circle. */
function butterworth(N) {
  const p = [];
  for (let m = -N + 1; m < N; m += 2) {
    const t = (Math.PI * m) / (2 * N);
    p.push(cx(-Math.cos(t), -Math.sin(t)));
  }
  return { z: [], p, k: 1 };
}

/** Chebyshev I: equal ripple of rp dB in the pass band. Poles on an ellipse. */
function chebyshev1(N, rp) {
  const eps = Math.sqrt(10 ** (rp / 10) - 1);
  const mu = Math.asinh(1 / eps) / N;
  const p = [];
  for (let m = -N + 1; m < N; m += 2) {
    const t = (Math.PI * m) / (2 * N);
    p.push(cx(-Math.sinh(mu) * Math.cos(t), -Math.cosh(mu) * Math.sin(t)));
  }
  let k = negProduct(p).re;
  if (N % 2 === 0) k /= Math.sqrt(1 + eps * eps);
  return { z: [], p, k };
}

/** Chebyshev II: flat pass band, stop band never above -rs dB (edge at 1). */
function chebyshev2(N, rs) {
  const eps = 1 / Math.sqrt(10 ** (rs / 10) - 1);
  const mu = Math.asinh(1 / eps) / N;
  const z = [], p = [];
  for (let m = -N + 1; m < N; m += 2) {
    const t = (Math.PI * m) / (2 * N);
    if (m !== 0) z.push(cx(0, 1 / Math.sin(t)));
    // Invert the Chebyshev I pole positions.
    p.push(div(cx(1), cx(-Math.sinh(mu) * Math.cos(t), -Math.cosh(mu) * Math.sin(t))));
  }
  const k = div(negProduct(p), negProduct(z)).re;
  return { z, p, k };
}

/** Elliptic (Cauer): equal ripple in both bands, the sharpest for its order. */
function elliptic(N, rp, rs) {
  const epsPass = Math.sqrt(10 ** (rp / 10) - 1);
  const epsStop = Math.sqrt(10 ** (rs / 10) - 1);
  const k1 = epsPass / epsStop;
  if (N === 1) return { z: [], p: [cx(-1 / epsPass)], k: 1 / epsPass };
  const { k, complement } = degreeEquation(N, k1);
  const v0 = mul(cx(0, -1 / N), asn(cx(0, 1 / epsPass), k1));
  const z = [], p = [];
  for (let i = 1; i <= Math.floor(N / 2); i++) {
    const u = (2 * i - 1) / N;
    const zero = cx(0, 1 / (k * cd(cx(u), k, complement).re));
    const pole = mul(cx(0, 1), cd(sub(cx(u), mul(cx(0, 1), v0)), k, complement));
    z.push(zero, conj(zero));
    p.push(pole, conj(pole));
  }
  if (N % 2) p.push(cx(mul(cx(0, 1), sn(mul(cx(0, 1), v0), k, complement)).re));
  const h0 = N % 2 ? 1 : 1 / Math.sqrt(1 + epsPass * epsPass);
  const gain = h0 * div(negProduct(p), negProduct(z)).re;
  return { z, p, k: gain };
}

// ---------- frequency transformations (substitutions for s) ----------

/** s → s/w: lowpass with its edge moved to w. */
function toLowpass({ z, p, k }, w) {
  return { z: z.map((v) => scale(v, w)), p: p.map((v) => scale(v, w)), k: k * w ** (p.length - z.length) };
}

/** s → w/s: highpass. */
function toHighpass({ z, p, k }, w) {
  const flip = (v) => div(cx(w), v);
  const zeros = z.map(flip);
  for (let i = z.length; i < p.length; i++) zeros.push(cx(0));
  return { z: zeros, p: p.map(flip), k: k * realPart(div(negProduct(z), negProduct(p))) };
}

/** Each root r becomes the two solutions of s² - 2rs + w0² = 0. */
const split = (roots, w0) => roots.flatMap((r) => {
  const d = sqrt(sub(mul(r, r), cx(w0 * w0)));
  return [add(r, d), sub(r, d)];
});

/** s → (s² + w0²)/(bw·s): bandpass of centre w0 and width bw. */
function toBandpass({ z, p, k }, w0, bw) {
  const degree = p.length - z.length;
  const zeros = split(z.map((v) => scale(v, bw / 2)), w0);
  for (let i = 0; i < degree; i++) zeros.push(cx(0));
  return { z: zeros, p: split(p.map((v) => scale(v, bw / 2)), w0), k: k * bw ** degree };
}

/** s → (bw·s)/(s² + w0²): bandstop. */
function toBandstop({ z, p, k }, w0, bw) {
  const degree = p.length - z.length;
  const flip = (v) => div(cx(bw / 2), v);
  const zeros = split(z.map(flip), w0);
  for (let i = 0; i < degree; i++) zeros.push(cx(0, w0), cx(0, -w0));
  return { z: zeros, p: split(p.map(flip), w0), k: k * realPart(div(negProduct(z), negProduct(p))) };
}

// ---------- bilinear transform ----------

/**
 * s = 2·fs·(z − 1)/(z + 1). The left half of the s-plane lands inside the unit
 * circle, so stable stays stable. Zeros at infinity land at z = −1 (Nyquist).
 */
function bilinear({ z, p, k }, fs) {
  const c = cx(2 * fs);
  const map = (v) => div(add(c, v), sub(c, v));
  const zeros = z.map(map);
  for (let i = z.length; i < p.length; i++) zeros.push(cx(-1));
  const gain = k * div(product(z.map((v) => sub(c, v))), product(p.map((v) => sub(c, v)))).re;
  return { z: zeros, p: p.map(map), k: gain };
}

// ---------- second-order sections ----------

const isReal = (v) => Math.abs(v.im) <= 1e-9 * Math.max(1, abs(v));

/** One entry per conjugate pair (its upper member) and one per real root. */
function halfPlane(list) {
  return {
    pairs: list.filter((v) => !isReal(v) && v.im > 0),
    reals: list.filter(isReal).map((v) => v.re),
  };
}

function takeNearest(list, distance) {
  let best = 0;
  for (let i = 1; i < list.length; i++) if (distance(list[i]) < distance(list[best])) best = i;
  return list.splice(best, 1)[0];
}

/** Coefficients [1, c1, c2] of (1 − r1·z⁻¹)(1 − r2·z⁻¹). */
const quadratic = (r1, r2) => [1, -(r1.re + r2.re), mul(r1, r2).re];

/**
 * Pair each pole pair with the nearest zeros, starting with the poles closest to
 * the unit circle (the sharpest resonances), and run those sections last. That
 * keeps the signal inside each section from growing large.
 * @returns rows [b0, b1, b2, 1, a1, a2]
 */
export function toSections({ z, p, k }) {
  const zeros = z.slice(), poles = p.slice();
  // An odd order is padded with a pole and a zero at the origin, which cancel.
  if (poles.length % 2) { poles.push(cx(0)); zeros.push(cx(0)); }
  const Z = halfPlane(zeros), P = halfPlane(poles);
  const sections = [];
  const nearCircle = (v) => Math.abs(1 - abs(v));
  while (P.pairs.length || P.reals.length) {
    const realBest = P.reals.length ? Math.min(...P.reals.map((v) => Math.abs(1 - Math.abs(v)))) : Infinity;
    const pairBest = P.pairs.length ? Math.min(...P.pairs.map(nearCircle)) : Infinity;
    let p1, p2;
    if (pairBest <= realBest) {
      p1 = takeNearest(P.pairs, nearCircle);
      p2 = conj(p1);
    } else {
      p1 = cx(takeNearest(P.reals, (v) => Math.abs(1 - Math.abs(v))));
      p2 = cx(takeNearest(P.reals, (v) => Math.abs(1 - Math.abs(v))));
    }
    const distance = (v) => abs(sub(v, p1));
    const pairDistance = Z.pairs.length ? Math.min(...Z.pairs.map(distance)) : Infinity;
    const realDistance = Z.reals.length ? Math.min(...Z.reals.map((v) => distance(cx(v)))) : Infinity;
    let z1, z2;
    if (pairDistance <= realDistance) {
      z1 = takeNearest(Z.pairs, distance);
      z2 = conj(z1);
    } else {
      z1 = cx(takeNearest(Z.reals, (v) => distance(cx(v))));
      z2 = cx(takeNearest(Z.reals, (v) => distance(cx(v))));
    }
    sections.push([...quadratic(z1, z2), ...quadratic(p1, p2)]);
  }
  sections.reverse();
  for (let i = 0; i < 3; i++) sections[0][i] *= k;
  return sections;
}

// ---------- the public functions ----------

function normalisedEdges(type, cutoff, fs) {
  if (!FILTER_TYPES.includes(type)) throw new Error(`Unknown filter type: ${type}`);
  const two = type === 'bandpass' || type === 'bandstop';
  const edges = (two ? Array.from(cutoff) : [cutoff]).map((f) => f / (fs / 2));
  if (edges.length !== (two ? 2 : 1) || !edges.every((f) => f > 0 && f < 1)) {
    throw new Error(`Cutoff frequencies must lie between 0 and ${fs / 2} Hz (half the sample rate)`);
  }
  if (two && !(edges[0] < edges[1])) throw new Error('The lower cutoff must be below the upper one');
  return edges;
}

/**
 * The bilinear transform squeezes the whole analog axis into 0 … Nyquist, so
 * design the analog filter for this "pre-warped" edge and it lands where asked.
 */
const prewarp = (w) => 4 * Math.tan((Math.PI * w) / 2); // for a design rate of 2

/**
 * @param {{family: string, type: string, cutoff: number|number[], fs: number,
 *          order: number, rp?: number, rs?: number}} spec
 *   cutoff is the -3 dB point (butter), pass-band edge (cheby1, ellip) or
 *   stop-band edge (cheby2), in Hz
 */
export function designIir({ family, type, cutoff, fs, order, rp = 1, rs = 40 }) {
  if (!IIR_FAMILIES.includes(family)) throw new Error(`Unknown filter family: ${family}`);
  if (!Number.isInteger(order) || order < 1 || order > MAX_ORDER) {
    throw new Error(`The order must be a whole number from 1 to ${MAX_ORDER}`);
  }
  if (family === 'cheby1' || family === 'ellip') checkRipple(rp);
  if (family === 'cheby2' || family === 'ellip') checkAttenuation(rs);
  if (family === 'ellip' && !(rs > rp)) throw new Error('The stop-band attenuation must exceed the pass-band ripple');
  const w = normalisedEdges(type, cutoff, fs).map(prewarp);

  let analog = family === 'butter' ? butterworth(order)
    : family === 'cheby1' ? chebyshev1(order, rp)
      : family === 'cheby2' ? chebyshev2(order, rs)
        : elliptic(order, rp, rs);
  if (type === 'lowpass') analog = toLowpass(analog, w[0]);
  else if (type === 'highpass') analog = toHighpass(analog, w[0]);
  else {
    const w0 = Math.sqrt(w[0] * w[1]), bw = w[1] - w[0];
    analog = (type === 'bandpass' ? toBandpass : toBandstop)(analog, w0, bw);
  }
  const zpk = bilinear(analog, 2);
  return { sos: toSections(zpk), zpk };
}

/**
 * The lowest order meeting a specification: at most rp dB of loss up to the
 * pass edge and at least rs dB from the stop edge on. The result may exceed
 * MAX_ORDER, which the caller has to check.
 * @returns {{order: number, cutoff: number|number[]}} cutoff to give designIir
 */
export function iirOrder({ family, type, passEdge, stopEdge, fs, rp, rs }) {
  if (!IIR_FAMILIES.includes(family)) throw new Error(`Unknown filter family: ${family}`);
  checkRipple(rp);
  checkAttenuation(rs);
  if (!(rs > rp)) throw new Error('The stop-band attenuation must exceed the pass-band ripple');
  const wp = normalisedEdges(type, passEdge, fs);
  const ws = normalisedEdges(type, stopEdge, fs);
  const ordered = {
    lowpass: () => wp[0] < ws[0],
    highpass: () => ws[0] < wp[0],
    bandpass: () => ws[0] < wp[0] && wp[1] < ws[1],
    bandstop: () => wp[0] < ws[0] && ws[1] < wp[1],
  }[type]();
  if (!ordered) throw new Error(`The stop edge is on the wrong side of the pass edge for a ${type} filter`);
  const tan = (w) => Math.tan((Math.PI * w) / 2);
  const P = wp.map(tan), S = ws.map(tan);
  const gPass = 10 ** (rp / 10) - 1, gStop = 10 ** (rs / 10) - 1;
  // For a bandstop the pass edges may move towards the stop band (the pass band
  // only gets wider). Move each to where the needed order is smallest, as SciPy does.
  if (type === 'bandstop') {
    const need = (i) => (edge) => {
      const moved = P.slice();
      moved[i] = edge;
      return exactOrder(family, selectivity(type, moved, S), gPass, gStop);
    };
    P[0] = minimise(need(0), P[0], S[0] - 1e-12);
    P[1] = minimise(need(1), S[1] + 1e-12, P[1]);
  }
  // How far away the stop band is, measured on the lowpass prototype.
  const nat = selectivity(type, P, S);
  const order = Math.max(1, Math.ceil(exactOrder(family, nat, gPass, gStop)));

  let edges = P;
  if (family === 'butter') {
    // Put the -3 dB point where the pass-band specification is met exactly.
    const w0 = gPass ** (-1 / (2 * order));
    if (type === 'lowpass') edges = [w0 * P[0]];
    else if (type === 'highpass') edges = [P[0] / w0];
    else if (type === 'bandpass') edges = bandEdges(w0, P);
    else edges = bandEdges(1 / w0, P);
  } else if (family === 'cheby2') {
    const f = 1 / Math.cosh(Math.acosh(Math.sqrt(gStop / gPass)) / order);
    if (type === 'lowpass') edges = [P[0] / f];
    else if (type === 'highpass') edges = [P[0] * f];
    else edges = bandEdges(type === 'bandpass' ? 1 / f : f, P);
  }
  const hz = edges.map((v) => (2 / Math.PI) * Math.atan(v) * (fs / 2));
  return { order, cutoff: hz.length === 1 ? hz[0] : hz };
}

function selectivity(type, P, S) {
  const ratios = {
    lowpass: () => [S[0] / P[0]],
    highpass: () => [P[0] / S[0]],
    bandpass: () => S.map((s) => (s * s - P[0] * P[1]) / (s * (P[0] - P[1]))),
    bandstop: () => S.map((s) => (s * (P[0] - P[1])) / (s * s - P[0] * P[1])),
  }[type]();
  return Math.min(...ratios.map(Math.abs));
}

/** The order (not yet rounded up) that a lowpass prototype needs. */
function exactOrder(family, nat, gPass, gStop) {
  if (family === 'butter') return Math.log(gStop / gPass) / (2 * Math.log(nat));
  if (family !== 'ellip') return Math.acosh(Math.sqrt(gStop / gPass)) / Math.acosh(nat);
  const k = 1 / nat, k1 = Math.sqrt(gPass / gStop);
  const comp = (v) => Math.sqrt((1 - v) * (1 + v));
  return (ellipticK(k) * ellipticK(comp(k1), k1)) / (ellipticK(comp(k), k) * ellipticK(k1));
}

/** Golden-section search for the minimum of a function with one dip in [a, b]. */
function minimise(f, a, b) {
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 80; i++) {
    const c = b - g * (b - a), d = a + g * (b - a);
    if (f(c) < f(d)) b = d; else a = c;
  }
  return (a + b) / 2;
}

/** Scale the width of the pass band by `f`, keeping its geometric centre. */
function bandEdges(f, [lo, hi]) {
  const half = (f * (hi - lo)) / 2;
  const root = Math.sqrt(half * half + lo * hi);
  return [root - half, root + half];
}
