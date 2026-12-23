// Poles (×) and zeros (○) against the unit circle.
import { css, fit, onResize } from './canvas.js';

export function createPoleZero(container) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  container.append(canvas);
  let data = { z: [], p: [] };

  function draw() {
    if (!container.clientWidth) return;
    const { ctx, width, height } = fit(canvas);
    ctx.clearRect(0, 0, width, height);
    const sizes = [...data.z, ...data.p].map((v) => Math.max(Math.abs(v.re), Math.abs(v.im)));
    const reach = Math.min(2, Math.max(1.15, ...sizes.map((s) => s * 1.08)));
    const unit = Math.min(width, height) / 2 / reach;
    const X = (v) => width / 2 + v * unit, Y = (v) => height / 2 - v * unit;
    ctx.strokeStyle = css('--grid');
    ctx.beginPath();
    ctx.moveTo(X(-reach), Y(0));
    ctx.lineTo(X(reach), Y(0));
    ctx.moveTo(X(0), Y(-reach));
    ctx.lineTo(X(0), Y(reach));
    ctx.stroke();
    ctx.strokeStyle = css('--muted');
    ctx.beginPath();
    ctx.arc(X(0), Y(0), unit, 0, 2 * Math.PI);
    ctx.stroke();

    ctx.strokeStyle = css('--ink');
    ctx.lineWidth = 1.5;
    let outside = 0;
    const visible = (v) => {
      const ok = Math.abs(X(v.re) - width / 2) < width / 2 && Math.abs(Y(v.im) - height / 2) < height / 2;
      if (!ok) outside++;
      return ok;
    };
    const stacked = []; // zeros that sit on top of one another, with a count
    for (const v of data.z.filter(visible)) {
      const there = stacked.find((s) => Math.hypot(s.re - v.re, s.im - v.im) < 0.02);
      if (there) there.count++; else stacked.push({ ...v, count: 1 });
    }
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = css('--muted');
    for (const v of stacked) {
      ctx.beginPath();
      ctx.arc(X(v.re), Y(v.im), 3.5, 0, 2 * Math.PI);
      ctx.stroke();
      if (v.count > 1) ctx.fillText(String(v.count), X(v.re) + 5, Y(v.im) - 5);
    }
    for (const v of data.p.filter(visible)) {
      ctx.beginPath();
      ctx.moveTo(X(v.re) - 4, Y(v.im) - 4);
      ctx.lineTo(X(v.re) + 4, Y(v.im) + 4);
      ctx.moveTo(X(v.re) + 4, Y(v.im) - 4);
      ctx.lineTo(X(v.re) - 4, Y(v.im) + 4);
      ctx.stroke();
    }
    ctx.fillStyle = css('--muted');
    ctx.font = '11px system-ui, sans-serif';
    if (outside) ctx.fillText(`${outside} zeros outside the view`, 4, height - 4);
    if (data.note) ctx.fillText(data.note, 4, 12);
    canvas.setAttribute('aria-label', `Pole-zero plot: ${data.p.length} poles, ${data.z.length} zeros`);
  }
  onResize(container, draw);

  return { draw(next) { data = next; draw(); } };
}
