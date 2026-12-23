// All roots of a polynomial at once, by the Aberth-Ehrlich iteration (Newton's
// method in which the current guesses push each other apart). Used to draw the
// zeros of an FIR filter.
import { abs, add, cx, div, mul, sub } from './complex.js';

/** Coefficients run from the highest power down, as in numpy.roots. */
export function roots(coefficients, maxIterations = 200) {
  const c = Array.from(coefficients);
  const biggest = Math.max(0, ...c.map(Math.abs));
  const tiny = biggest * 1e-14;
  while (c.length && Math.abs(c[0]) <= tiny) c.shift();
  let atZero = 0;
  while (c.length > 1 && Math.abs(c.at(-1)) <= tiny) { c.pop(); atZero++; }
  const zeros = Array.from({ length: atZero }, () => cx(0));
  const degree = c.length - 1;
  if (degree < 1) return zeros;

  // Start on a circle whose radius is the geometric mean of the root sizes.
  const radius = Math.abs(c[degree] / c[0]) ** (1 / degree) || 1;
  const z = Array.from({ length: degree }, (_, k) => {
    const t = (2 * Math.PI * k) / degree + 0.4;
    return cx(radius * Math.cos(t), radius * Math.sin(t));
  });
  const done = new Array(degree).fill(false);
  for (let it = 0; it < maxIterations && !done.every(Boolean); it++) {
    for (let k = 0; k < degree; k++) {
      if (done[k]) continue;
      let p = cx(c[0]), dp = cx(0); // Horner: value and derivative together
      for (let i = 1; i <= degree; i++) {
        dp = add(mul(dp, z[k]), p);
        p = add(mul(p, z[k]), cx(c[i]));
      }
      if (abs(p) === 0) { done[k] = true; continue; }
      const newton = div(p, dp);
      let push = cx(0);
      for (let j = 0; j < degree; j++) if (j !== k) push = add(push, div(cx(1), sub(z[k], z[j])));
      const step = div(newton, sub(cx(1), mul(newton, push)));
      if (!Number.isFinite(step.re) || !Number.isFinite(step.im)) { done[k] = true; continue; }
      z[k] = sub(z[k], step);
      done[k] = abs(step) <= 1e-14 * Math.max(1, abs(z[k]));
    }
  }
  return [...z, ...zeros];
}
