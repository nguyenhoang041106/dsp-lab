// The Parks-McClellan algorithm: the symmetric FIR filter whose largest weighted
// error over the chosen bands is as small as possible.
//
// The amplitude of a symmetric filter is a polynomial in x = cos ω of degree L
// (times cos(ω/2) when the length is even). The alternation theorem says the
// best polynomial is the one whose weighted error W·(D − A) reaches the same
// size, with alternating sign, at L + 2 frequencies or more. The Remez exchange
// finds those frequencies by repeating:
//   1. guess L + 2 frequencies;
//   2. solve for the error size δ that alternates exactly on them, and
//      interpolate the polynomial through those points;
//   3. look for where the error is now largest, and take those as the new guess.
// When the largest error equals |δ| there is nothing left to improve.

function checkSpec({ numtaps, bands, desired, weight, fs }) {
  if (!Number.isInteger(numtaps) || numtaps < 3) throw new Error('numtaps must be 3 or more');
  if (!bands.length || desired.length !== bands.length || weight.length !== bands.length) {
    throw new Error('Give one desired value and one weight for each band');
  }
  let last = -1;
  bands.forEach(([lo, hi], b) => {
    if (!(lo >= 0 && hi <= fs / 2 && lo < hi && lo > last)) {
      throw new Error(`Bands must rise, not overlap and stay within 0 … ${fs / 2} Hz`);
    }
    if (!(weight[b] > 0)) throw new Error('Weights must be positive');
    last = hi;
  });
  if (numtaps % 2 === 0 && desired.at(-1) !== 0 && bands.at(-1)[1] >= fs / 2) {
    throw new Error('This filter needs an odd number of taps (an even one is zero at Nyquist)');
  }
}

/** Barycentric weights 1/∏(x_k − x_j), rescaled to avoid overflow. */
function baryWeights(x) {
  const logs = new Float64Array(x.length), signs = new Float64Array(x.length);
  for (let k = 0; k < x.length; k++) {
    let log = 0, sign = 1;
    for (let j = 0; j < x.length; j++) {
      if (j === k) continue;
      const d = x[k] - x[j];
      log -= Math.log(Math.abs(d));
      if (d < 0) sign = -sign;
    }
    logs[k] = log;
    signs[k] = sign;
  }
  const top = Math.max(...logs);
  return logs.map((v, k) => signs[k] * Math.exp(v - top));
}

/** Value at x of the polynomial through (nodes[i], values[i]). */
function interpolate(x, nodes, weights, values) {
  let num = 0, den = 0;
  for (let i = 0; i < nodes.length; i++) {
    const d = x - nodes[i];
    if (Math.abs(d) < 1e-14) return values[i];
    const q = weights[i] / d;
    num += q * values[i];
    den += q;
  }
  return num / den;
}

/** Keep `count` local peaks of the error that alternate in sign. */
function pickExtrema(error, edges, count) {
  const peaks = [];
  for (let i = 0; i < error.length; i++) {
    const s = Math.sign(error[i]) || 1;
    const before = edges.first.has(i) ? -Infinity : s * error[i - 1];
    const after = edges.last.has(i) ? -Infinity : s * error[i + 1];
    if (s * error[i] >= before && s * error[i] > after) peaks.push(i);
  }
  // Neighbouring peaks of the same sign: keep the larger.
  const alternating = [];
  for (const i of peaks) {
    const last = alternating.at(-1);
    if (last !== undefined && Math.sign(error[last]) === Math.sign(error[i])) {
      if (Math.abs(error[i]) > Math.abs(error[last])) alternating[alternating.length - 1] = i;
    } else alternating.push(i);
  }
  // Too many: drop the weakest, keeping the alternation.
  while (alternating.length > count) {
    let weakest = 0;
    for (let j = 1; j < alternating.length; j++) {
      if (Math.abs(error[alternating[j]]) < Math.abs(error[alternating[weakest]])) weakest = j;
    }
    const atEnd = weakest === 0 || weakest === alternating.length - 1;
    if (atEnd) alternating.splice(weakest, 1);
    else if (alternating.length - count === 1) {
      // Only one to drop: take whichever end is weaker.
      const first = Math.abs(error[alternating[0]]), end = Math.abs(error[alternating.at(-1)]);
      if (first < end) alternating.shift(); else alternating.pop();
    } else {
      const left = Math.abs(error[alternating[weakest - 1]]);
      const right = Math.abs(error[alternating[weakest + 1]]);
      alternating.splice(left < right ? weakest - 1 : weakest, 2);
    }
  }
  return alternating;
}

/** A dense grid over the bands, holding the target and weight at each point. */
function makeGrid({ bands, desired, weight, fs, gridDensity = 64 }, L, even) {
  const step = Math.PI / (gridDensity * (L + 1));
  const omega = [], D = [], W = [], ranges = [];
  const edges = { first: new Set(), last: new Set() };
  bands.forEach(([lo, hi], b) => {
    const from = (2 * Math.PI * lo) / fs;
    let to = (2 * Math.PI * hi) / fs;
    if (even) to = Math.min(to, Math.PI - step); // cos(ω/2) is zero at ω = π
    const n = Math.max(1, Math.ceil((to - from) / step));
    const start = omega.length;
    edges.first.add(start);
    for (let i = 0; i <= n; i++) {
      const w = from + ((to - from) * i) / n;
      const q = even ? Math.cos(w / 2) : 1;
      omega.push(w);
      D.push(desired[b] / q);
      W.push(weight[b] * q);
    }
    edges.last.add(omega.length - 1);
    ranges.push([start, omega.length - 1]);
  });
  return { omega, x: omega.map(Math.cos), D, W, edges, ranges };
}

/** Run the exchange from a given set of starting grid points. */
function exchange({ x, D, W, edges }, start, maxIterations) {
  const count = start.length;
  let chosen = start;
  let nodes, weights, values, delta = 0, converged = false, iterations = 0;
  const error = new Float64Array(x.length);

  while (iterations < maxIterations && !converged) {
    iterations++;
    nodes = chosen.map((i) => x[i]);
    weights = baryWeights(nodes);
    let num = 0, den = 0, sign = 1;
    for (let k = 0; k < count; k++) {
      num += weights[k] * D[chosen[k]];
      den += (sign * weights[k]) / W[chosen[k]];
      sign = -sign;
    }
    delta = num / den;
    values = chosen.map((i, k) => D[i] - ((k % 2 ? -1 : 1) * delta) / W[i]);

    let largest = 0;
    for (let i = 0; i < x.length; i++) {
      error[i] = W[i] * (D[i] - interpolate(x[i], nodes, weights, values));
      largest = Math.max(largest, Math.abs(error[i]));
    }
    const next = pickExtrema(error, edges, count);
    const unchanged = next.length === count && next.every((v, k) => v === chosen[k]);
    converged = unchanged || largest - Math.abs(delta) <= 1e-7 * Math.abs(delta) + 1e-13;
    if (!converged) {
      if (next.length < count) break; // lost the alternation: give up, report not converged
      chosen = next;
    }
  }
  return { chosen, nodes, weights, values, delta, converged, iterations };
}

/** Grid points spread evenly over all the bands. */
const evenStart = (grid, count) =>
  Array.from({ length: count }, (_, k) => Math.round((k * (grid.x.length - 1)) / (count - 1)));

/**
 * At least two points in every band and the rest shared by width. A band much
 * narrower than the others gets none from an even spread, and then the first
 * solution has no reason to pass anything there.
 */
function bandedStart(grid, count) {
  const sizes = grid.ranges.map(([first, last]) => last - first + 1);
  const total = sizes.reduce((s, v) => s + v, 0);
  const share = sizes.map((n) => Math.max(Math.min(2, n), Math.floor((count * n) / total)));
  const sum = () => share.reduce((s, v) => s + v, 0);
  while (sum() > count) share[share.indexOf(Math.max(...share))]--;
  const spare = () => sizes.map((n, b) => n - share[b]);
  while (sum() < count) share[spare().indexOf(Math.max(...spare()))]++;
  return grid.ranges.flatMap(([first, last], b) =>
    Array.from({ length: share[b] }, (_, k) => first + Math.round((k * (last - first)) / Math.max(1, share[b] - 1))));
}

/** Stretch the answer of a shorter filter into a starting set for a longer one. */
function stretchedStart(grid, count, shorter) {
  const perBand = grid.ranges.map((_, b) => shorter.frequencies.filter((f) => f.band === b).map((f) => f.w));
  const total = shorter.frequencies.length;
  const chosen = new Set();
  let done = 0, before = 0;
  grid.ranges.forEach(([first, last], b) => {
    const known = perBand[b];
    done += known.length;
    const upTo = Math.round((count * done) / total);
    const n = upTo - before;
    before = upTo;
    for (let i = 0; i < n && known.length; i++) {
      const t = n === 1 ? 0 : (i * (known.length - 1)) / (n - 1);
      const j = Math.floor(t);
      const w = known[j] + (t - j) * ((known[j + 1] ?? known[j]) - known[j]);
      const span = grid.omega[last] - grid.omega[first];
      const at = first + Math.round(((w - grid.omega[first]) / (span || 1)) * (last - first));
      chosen.add(Math.max(first, Math.min(last, at)));
    }
  });
  // Rounding can land two points on one grid index: fill up from unused ones.
  for (let i = 0; chosen.size < count && i < grid.x.length; i++) chosen.add(i);
  return [...chosen].sort((a, b) => a - b);
}

/**
 * Solve for degree L. The starting frequencies matter: evenly spaced ones can
 * make δ vanish into round-off on demanding designs. So first solve the problem
 * at half the degree (recursively) and stretch its answer; fall back to an even
 * spread if that does not converge.
 */
function solve(spec, L, even) {
  const grid = makeGrid(spec, L, even);
  const count = L + 2;
  if (grid.x.length < count) throw new Error('The bands are too narrow for this many taps');
  const limit = spec.maxIterations ?? 60;
  let result;
  if (L > 12) {
    const shorter = solve(spec, Math.floor(L / 2), even);
    if (shorter.converged) result = exchange(grid, stretchedStart(grid, count, shorter), limit);
  }
  if (!result?.converged) {
    const plain = exchange(grid, evenStart(grid, count), limit);
    if (!result || plain.converged) result = plain;
  }
  if (!result.converged) {
    const banded = exchange(grid, bandedStart(grid, count), limit);
    if (banded.converged) result = banded;
  }
  result.frequencies = result.chosen.map((i) => ({
    w: grid.omega[i],
    band: grid.ranges.findIndex(([first, last]) => i >= first && i <= last),
  }));
  return result;
}

/** Largest weighted error of the finished taps over the grid. */
function worstError({ omega, D, W }, taps, even) {
  const M = (taps.length - 1) / 2;
  let worst = 0;
  omega.forEach((w, i) => {
    let amplitude = 0;
    for (let n = 0; n < taps.length; n++) amplitude += taps[n] * Math.cos(w * (n - M));
    // The grid holds D and W divided and multiplied by cos(ω/2) for even lengths.
    const q = even ? Math.cos(w / 2) : 1;
    worst = Math.max(worst, Math.abs((W[i] / q) * (D[i] * q - amplitude)));
  });
  return worst;
}

/**
 * @param {{numtaps: number, bands: number[][], desired: number[], weight: number[],
 *          fs: number, gridDensity?: number, maxIterations?: number}} spec
 *        bands are [from, to] pairs in Hz
 * @returns {{taps: Float64Array, ripple: number, iterations: number, converged: boolean}}
 */
export function remez(spec) {
  const { numtaps } = spec;
  checkSpec(spec);
  const even = numtaps % 2 === 0;
  const L = even ? numtaps / 2 - 1 : (numtaps - 1) / 2;
  const { nodes, weights, values, delta, converged, iterations } = solve(spec, L, even);

  // Sample the amplitude at numtaps points round the circle, then transform back.
  const A = (w) => interpolate(Math.cos(w), nodes, weights, values) * (even ? Math.cos(w / 2) : 1);
  const half = Math.floor((numtaps - 1) / 2);
  const samples = Array.from({ length: half + 1 }, (_, k) => A((2 * Math.PI * k) / numtaps));
  const M = (numtaps - 1) / 2;
  const taps = new Float64Array(numtaps);
  for (let n = 0; n < numtaps; n++) {
    let v = samples[0];
    for (let k = 1; k <= half; k++) v += 2 * samples[k] * Math.cos((2 * Math.PI * k * (n - M)) / numtaps);
    taps[n] = v / numtaps;
  }
  // Do the coefficients really do what the exchange promised? Far beyond double
  // precision they do not, and the result must not be used.
  const ripple = Math.abs(delta);
  const sound = worstError(makeGrid(spec, L, even), taps, even) <= 1.5 * ripple + 1e-6;
  return { taps, ripple, iterations, converged, sound };
}
