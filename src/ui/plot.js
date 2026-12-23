// A line plot with axes and a crosshair readout, drawn on two stacked canvases:
// one for the plot and one for the crosshair, so moving the pointer is cheap.
import { css, fit, logTicks, onResize, short, ticks } from './canvas.js';

const PAD = { left: 46, right: 10, top: 8, bottom: 32 };

/** First index with x[i] >= v, for rising x. */
function lowerBound(x, v) {
  let lo = 0, hi = x.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (x[mid] < v) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export function createPlot(container, label) {
  const base = document.createElement('canvas');
  const over = document.createElement('canvas');
  over.style.cssText = 'position:absolute;inset:0';
  const readout = document.createElement('div');
  readout.className = 'readout';
  readout.hidden = true;
  container.append(base, over, readout);
  container.tabIndex = 0;
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', `${label}. Left and right arrow keys read values.`);

  let spec = null, scale = null, cursor = null;

  function draw() {
    if (!spec || !container.clientWidth) return;
    const { ctx, width, height } = fit(base);
    const w = width - PAD.left - PAD.right, h = height - PAD.top - PAD.bottom;
    const { x, y } = spec;
    const tx = x.log ? Math.log10 : (v) => v;
    const x0 = tx(x.min), x1 = tx(x.max);
    const px = (v) => PAD.left + ((tx(v) - x0) / (x1 - x0 || 1)) * w;
    const py = (v) => PAD.top + h - ((v - y.min) / (y.max - y.min || 1)) * h;
    const unx = (p) => {
      const v = x0 + ((p - PAD.left) / w) * (x1 - x0);
      return x.log ? 10 ** v : v;
    };
    scale = { px, py, unx, w, h, width, height };

    ctx.clearRect(0, 0, width, height);
    ctx.font = '11px system-ui, sans-serif';
    ctx.lineWidth = 1;
    ctx.strokeStyle = css('--grid');
    ctx.fillStyle = css('--muted');
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ticks(y.min, y.max, Math.max(2, Math.floor(h / 36)))) {
      ctx.beginPath();
      ctx.moveTo(PAD.left, py(v));
      ctx.lineTo(width - PAD.right, py(v));
      ctx.stroke();
      ctx.fillText(short(v), PAD.left - 6, py(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const fmt = x.format ?? short;
    for (const v of x.log ? logTicks(x.min, x.max) : ticks(x.min, x.max, Math.max(2, Math.floor(w / 70)))) {
      ctx.beginPath();
      ctx.moveTo(px(v), PAD.top);
      ctx.lineTo(px(v), PAD.top + h);
      ctx.stroke();
      const text = fmt(v), half = ctx.measureText(text).width / 2;
      ctx.fillText(text, Math.min(width - half - 1, px(v)), PAD.top + h + 4);
    }
    ctx.textAlign = 'right';
    ctx.fillText(x.label, width - PAD.right, PAD.top + h + 18);

    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD.left, PAD.top - 2, w, h + 4);
    ctx.clip();

    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = css('--muted');
    for (const m of spec.markers ?? []) {
      ctx.beginPath();
      ctx.moveTo(px(m), PAD.top);
      ctx.lineTo(px(m), PAD.top + h);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    spec.series.forEach((s) => {
      const colour = css(s.colour);
      ctx.strokeStyle = colour;
      ctx.fillStyle = colour;
      ctx.lineWidth = s.width ?? 1.8;
      ctx.lineJoin = 'round';
      const from = Math.max(0, lowerBound(s.x, x.min) - 1);
      const to = Math.min(s.x.length, lowerBound(s.x, x.max) + 1);
      if (spec.stems) {
        for (let i = from; i < to; i++) {
          if (!Number.isFinite(s.y[i])) continue;
          ctx.beginPath();
          ctx.moveTo(px(s.x[i]), py(0));
          ctx.lineTo(px(s.x[i]), py(s.y[i]));
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(px(s.x[i]), py(s.y[i]), to - from > 80 ? 1.5 : 3, 0, 7);
          ctx.fill();
        }
        return;
      }
      ctx.beginPath();
      if (to - from > 2 * w) {
        // More points than pixels: draw the range covered in each pixel column,
        // so no peak is skipped.
        let column = null, lo = Infinity, hi = -Infinity;
        const flush = () => {
          if (column === null || lo > hi) return;
          ctx.lineTo(column + 0.5, py(hi));
          ctx.lineTo(column + 0.5, py(lo));
        };
        for (let i = from; i < to; i++) {
          const c = Math.floor(px(s.x[i]));
          if (c !== column) { flush(); column = c; lo = Infinity; hi = -Infinity; }
          if (s.y[i] < lo) lo = s.y[i];
          if (s.y[i] > hi) hi = s.y[i];
        }
        flush();
        ctx.lineWidth = 1;
      } else {
        let pen = false;
        for (let i = from; i < to; i++) {
          if (!Number.isFinite(s.y[i])) { pen = false; continue; }
          if (pen) ctx.lineTo(px(s.x[i]), py(s.y[i])); else ctx.moveTo(px(s.x[i]), py(s.y[i]));
          pen = true;
        }
      }
      ctx.stroke();
    });
    ctx.restore();
    drawCursor();
  }

  function drawCursor() {
    if (!scale) return;
    const { ctx } = fit(over);
    readout.hidden = true;
    if (cursor === null || !spec) return;
    const at = scale.px(cursor);
    if (at < PAD.left - 0.5 || at > scale.width - PAD.right + 0.5) return;
    ctx.strokeStyle = css('--muted');
    ctx.beginPath();
    ctx.moveTo(at, PAD.top);
    ctx.lineTo(at, PAD.top + scale.h);
    ctx.stroke();
    readout.replaceChildren();
    const head = document.createElement('div');
    head.textContent = `${(spec.x.format ?? short)(cursor)} ${spec.x.unit ?? ''}`;
    readout.append(head);
    for (const s of spec.series) {
      let i = lowerBound(s.x, cursor);
      if (i > 0 && (i === s.x.length || cursor - s.x[i - 1] < s.x[i] - cursor)) i--;
      if (i >= s.x.length) continue;
      const row = document.createElement('div');
      const key = document.createElement('i');
      key.style.background = css(s.colour);
      const value = document.createElement('strong');
      value.textContent = Number.isFinite(s.y[i]) ? s.y[i].toFixed(spec.y.digits ?? 2) : 'undefined';
      row.append(key, value, document.createTextNode(s.name));
      readout.append(row);
    }
    readout.hidden = false;
    const flip = at > scale.width / 2;
    readout.style.left = flip ? '' : `${at + 10}px`;
    readout.style.right = flip ? `${scale.width - at + 10}px` : '';
  }

  const point = (event) => {
    if (!scale) return;
    const p = event.clientX - over.getBoundingClientRect().left;
    cursor = Math.min(spec.x.max, Math.max(spec.x.min, scale.unx(p)));
    drawCursor();
  };
  over.addEventListener('pointermove', point);
  over.addEventListener('pointerdown', point);
  over.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { cursor = null; drawCursor(); } });
  container.addEventListener('blur', () => { cursor = null; drawCursor(); });
  container.addEventListener('keydown', (event) => {
    if (!scale || !['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Escape') cursor = null;
    else {
      const from = cursor === null ? PAD.left + scale.w / 2 : scale.px(cursor);
      const step = (event.shiftKey ? 20 : 2) * (event.key === 'ArrowLeft' ? -1 : 1);
      cursor = Math.min(spec.x.max, Math.max(spec.x.min, scale.unx(from + step)));
    }
    drawCursor();
  });
  onResize(container, draw);

  return {
    /** spec: {series: [{x, y, colour, name}], x: {min, max, label, log}, y: {min, max}} */
    draw(next) { spec = next; draw(); },
  };
}
