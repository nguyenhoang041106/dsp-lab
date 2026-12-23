// Spectrogram: time across, frequency up, level as colour.
import { css, fit, onResize, short, ticks } from './canvas.js';

const PAD = { left: 46, right: 10, top: 4, bottom: 18 };
export const FLOOR_DB = -90;

/** 256 colours interpolated along the ramp defined in the stylesheet. */
function colourTable() {
  const stops = [0, 1, 2, 3, 4, 5].map((i) => {
    const hex = css(`--ramp-${i}`).replace('#', '');
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  });
  return Array.from({ length: 256 }, (_, v) => {
    const t = (v / 255) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t));
    return stops[i].map((c, k) => Math.round(c + (t - i) * (stops[i + 1][k] - c)));
  });
}

export function createSpectrogram(container, label) {
  const canvas = document.createElement('canvas');
  const readout = document.createElement('div');
  readout.className = 'readout';
  readout.hidden = true;
  container.append(canvas, readout);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  let data = null, box = null;

  function draw() {
    if (!data || !container.clientWidth) return;
    const { ctx, width, height, ratio } = fit(canvas);
    const { gram, duration, fs } = data;
    const w = width - PAD.left - PAD.right, h = height - PAD.top - PAD.bottom;
    box = { w, h };
    const cols = Math.max(1, Math.round(w * ratio)), rows = Math.max(1, Math.round(h * ratio));
    const image = ctx.createImageData(cols, rows);
    const table = colourTable();
    const { frames, bins } = gram;
    const column = new Float32Array(bins);
    const hopSeconds = gram.time(1) || duration;
    for (let c = 0; c < cols; c++) {
      // The loudest value of every bin among the frames this pixel column covers.
      const first = Math.min(frames - 1, Math.floor(((c / cols) * duration) / hopSeconds));
      const last = Math.min(frames - 1, Math.max(first, Math.ceil((((c + 1) / cols) * duration) / hopSeconds) - 1));
      column.fill(0);
      for (let f = first; f <= last; f++) {
        for (let k = 0; k < bins; k++) {
          const v = gram.data[f * bins + k];
          if (v > column[k]) column[k] = v;
        }
      }
      for (let r = 0; r < rows; r++) {
        const k = Math.round(((rows - 1 - r) / Math.max(1, rows - 1)) * (bins - 1));
        const db = column[k] > 0 ? 20 * Math.log10(column[k]) : FLOOR_DB;
        const level = Math.max(0, Math.min(255, Math.round(((db - FLOOR_DB) / -FLOOR_DB) * 255)));
        const [red, green, blue] = table[level];
        const at = 4 * (r * cols + c);
        image.data[at] = red;
        image.data[at + 1] = green;
        image.data[at + 2] = blue;
        image.data[at + 3] = 255;
      }
    }
    ctx.putImageData(image, Math.round(PAD.left * ratio), Math.round(PAD.top * ratio));

    ctx.fillStyle = css('--muted');
    ctx.strokeStyle = css('--rule');
    ctx.strokeRect(PAD.left, PAD.top, w, h);
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const f of ticks(0, fs / 2, 4)) {
      ctx.fillText(short(f), PAD.left - 6, Math.max(PAD.top + 6, PAD.top + h - (f / (fs / 2)) * h));
    }
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';
    for (const t of ticks(0, duration, Math.max(2, Math.floor(w / 80)))) {
      const at = PAD.left + (t / duration) * w;
      ctx.fillText(`${short(t)}${at > width - 24 ? '' : ' s'}`, Math.min(width - PAD.right - 4, at), PAD.top + h + 4);
    }
  }

  const point = (event) => {
    if (!data || !box) return;
    const rect = canvas.getBoundingClientRect();
    const u = (event.clientX - rect.left - PAD.left) / box.w;
    const v = 1 - (event.clientY - rect.top - PAD.top) / box.h;
    readout.hidden = u < 0 || u > 1 || v < 0 || v > 1;
    if (readout.hidden) return;
    const { gram, duration, fs } = data;
    const f = Math.min(gram.frames - 1, Math.round((u * duration) / (gram.time(1) || duration)));
    const k = Math.round(v * (gram.bins - 1));
    const amp = gram.data[f * gram.bins + k];
    const level = amp > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(amp)) : FLOOR_DB;
    readout.textContent = `${(u * duration).toFixed(2)} s, ${Math.round((v * fs) / 2)} Hz: ${level.toFixed(1)} dB`;
    readout.style.left = u < 0.5 ? `${PAD.left + u * box.w + 10}px` : '';
    readout.style.right = u < 0.5 ? '' : `${PAD.right + (1 - u) * box.w + 10}px`;
  };
  canvas.addEventListener('pointermove', point);
  canvas.addEventListener('pointerdown', point);
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') readout.hidden = true; });
  onResize(container, draw);

  return { draw(next) { data = next; readout.hidden = true; draw(); } };
}
