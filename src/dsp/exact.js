// Arithmetic with far more digits than a double has, using BigInt. One long
// polynomial with clustered roots needs it: its value near the roots, and even
// whether the roots are inside the unit circle, drown in ordinary rounding.

const view = new DataView(new ArrayBuffer(8));

/** A double as integer × 2^exponent, exactly. */
function split(v) {
  view.setFloat64(0, v);
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  let m = bits & 0xfffffffffffffn;
  if (exponent) m |= 1n << 52n;
  return [bits >> 63n ? -m : m, (exponent || 1) - 1075];
}

/** The values as integers over one shared power of two: value = integer × 2^low. */
function integers(values) {
  const parts = Array.from(values, split);
  const low = Math.min(0, ...parts.filter(([m]) => m).map(([, e]) => e));
  return { list: parts.map(([m, e]) => (m ? m << BigInt(e - low) : 0n)), low };
}

const size = (x) => (x < 0n ? -x : x);
const KEEP = 4000; // bits carried through the stability recursion

/**
 * The Schur-Cohn test, keeping only the leading bits: does every root of c[0]·zⁿ + … + c[n] lie strictly
 * inside the unit circle? Each step removes one degree, and the answer is no as
 * soon as the last coefficient is as large as the first.
 */
function allInside(c) {
  let t = c;
  while (t.length > 1) {
    const first = t[0], last = t[t.length - 1], old = t;
    if (size(last) >= size(first)) return false;
    t = old.slice(0, -1).map((v, i) => first * v - last * old[old.length - 1 - i]);
    const extra = size(t[0]).toString(2).length - KEEP;
    if (extra > 0) t = t.map((v) => v >> BigInt(extra));
  }
  return true;
}

/**
 * The same test with no rounding at all, so that a root exactly on the circle is
 * told apart from one just inside. From the third step on, the new numbers
 * divide exactly by the leading coefficient of two steps before, which keeps
 * them from doubling in length at every step.
 */
export function rootsInside(coefficients) {
  let t = integers(coefficients).list;
  let before = 1n;
  for (let step = 0; t.length > 1; step++) {
    const first = t[0], last = t[t.length - 1], old = t;
    if (size(last) >= size(first)) return false;
    const divisor = step >= 2 ? before : 1n;
    t = old.slice(0, -1).map((v, i) => (first * v - last * old[old.length - 1 - i]) / divisor);
    before = first;
  }
  return true;
}

/** Magnitude of the outermost root, by bisection on "are all roots inside radius r?" */
export function outermostRoot(coefficients) {
  const { list } = integers(coefficients);
  const n = list.length - 1;
  if (n === 0) return 0;
  const inside = (r) => {
    const m = BigInt(Math.round(r * 2 ** 20));
    // The roots of p(r·z), scaled by 2^(20n) to stay whole numbers.
    return allInside(list.map((v, i) => (v * m ** BigInt(n - i)) << BigInt(20 * i)));
  };
  let low = 0, high = 1;
  while (!inside(high)) high *= 2;
  while (high - low > 4e-6) {
    const middle = (low + high) / 2;
    if (inside(middle)) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}

const FRACTION = 200; // bits after the point while adding up a polynomial

function fixed(v) {
  const [m, e] = split(v);
  const shift = e + FRACTION;
  return shift >= 0 ? m << BigInt(shift) : m >> BigInt(-shift);
}

/**
 * Σ c[n]·e^(−jωn) and Σ n·c[n]·e^(−jωn) by Horner's rule.
 * @returns {{re: number, im: number, dre: number, dim: number}}
 */
export function exactPolyAt(c, w) {
  const { list, low } = integers(c);
  const zr = fixed(Math.cos(w)), zi = fixed(-Math.sin(w));
  const bits = BigInt(FRACTION);
  const horner = (terms) => {
    let re = 0n, im = 0n;
    for (let n = terms.length - 1; n >= 0; n--) {
      [re, im] = [((re * zr - im * zi) >> bits) + (terms[n] << bits), (re * zi + im * zr) >> bits];
    }
    const scale = 2 ** (low - FRACTION);
    return [Number(re) * scale, Number(im) * scale];
  };
  const [re, im] = horner(list);
  const [dre, dim] = horner(list.map((v, n) => v * BigInt(n)));
  return { re, im, dre, dim };
}
