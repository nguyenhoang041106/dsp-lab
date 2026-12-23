// Small shared helpers for drawing on canvases.

/** Match the canvas to its box at the screen's pixel density. */
export function fit(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return { ctx, width, height, ratio };
}

export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Round tick positions covering [min, max] with about `count` steps. */
export function ticks(min, max, count = 5) {
  if (!(max > min)) return [min];
  const rough = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough) * power;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  return out;
}

export function logTicks(min, max) {
  const out = [];
  for (let p = Math.floor(Math.log10(min)); p <= Math.log10(max); p++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** p;
      if (v >= min && v <= max) out.push(v);
    }
  }
  return out;
}

export const short = (v) => {
  if (Math.abs(v) >= 1000) return `${+(v / 1000).toFixed(2)}k`;
  return String(+v.toPrecision(Math.abs(v) >= 100 ? 3 : Math.abs(v) >= 1 ? 3 : 2));
};

/** Redraw when the element changes size or the colour scheme changes. */
export function onResize(element, draw) {
  let width = 0, height = 0;
  new ResizeObserver(() => {
    if (element.clientWidth !== width || element.clientHeight !== height) {
      width = element.clientWidth;
      height = element.clientHeight;
      draw();
    }
  }).observe(element);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
}
