// The page: reads the controls, runs the pipeline, draws the results.
import { synthesize } from '../dsp/generate.js';
import { averageSpectrum, findPeak, stft, toDb } from '../dsp/spectrum.js';
import { decodeWav, encodeWav } from '../dsp/wav.js';
import { plotFrequencies, freqResponse, groupDelay, impulseResponse, stepResponse } from '../dsp/response.js';
import { roots } from '../dsp/roots.js';
import { directForm, gainChangeDb, isStable, poleRadius, quantiseFilter } from '../dsp/quantise.js';
import { applyFilter, designFilter, measureBands, specBands } from '../pipeline.js';
import { toC, toJson, toPython } from '../export.js';
import { createPlot } from './plot.js';
import { createSpectrogram } from './spectrogram.js';
import { createPoleZero } from './polezero.js';
import { css, fit, onResize } from './canvas.js';
import * as audio from './audio.js';
import { PRESETS } from './presets.js';

const $ = (id) => document.getElementById(id);
const form = $('filterForm');
const MAX_SECONDS = 20;
const MIN_RATE = 3000, MAX_RATE = 192000;

const state = {
  parts: [], tab: 'make', filterSettings: null,
  designed: null, // the settings the current filter was made from
  playing: null,  // 'x' or 'y' while a sound is on
  x: new Float64Array(0), y: new Float64Array(0), fs: 8000, name: '',
  filter: null, filterRate: 0,
};

const plots = {
  wave: createPlot($('wave'), 'Waveform of input and filtered signal'),
  spectrum: createPlot($('spectrum'), 'Spectrum of input and filtered signal'),
  response: createPlot($('response'), 'Filter response'),
  gramIn: createSpectrogram($('gramIn'), 'Spectrogram of the input'),
  gramOut: createSpectrogram($('gramOut'), 'Spectrogram of the filtered signal'),
  poles: createPoleZero($('polezero')),
};

const rate = (v) => `${v.toLocaleString('en-US').replace(/,/g, ' ')} Hz`;
const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rmsOf = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / (x.length || 1));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------- signal ----------

const PART_TYPES = [
  ['sine', 'Sine'], ['square', 'Square'], ['sawtooth', 'Sawtooth'], ['triangle', 'Triangle'],
  ['chirp', 'Sweep (chirp)'], ['melody', 'Melody'], ['white', 'White noise'], ['pink', 'Pink noise'],
  ['impulse', 'Click (impulse)'],
];
const HAS_FREQ = ['sine', 'square', 'sawtooth', 'triangle', 'chirp'];

function field(label, input) {
  const wrap = document.createElement('label');
  wrap.append(label, input);
  return wrap;
}

function numberInput(value, attributes, onChange) {
  const input = document.createElement('input');
  Object.assign(input, { type: 'number', value, ...attributes });
  input.addEventListener('input', () => {
    if (Number.isFinite(input.valueAsNumber)) onChange(input.valueAsNumber);
  });
  // Leaving the box shows the value that is used, if a limit changed it.
  input.addEventListener('change', () => {
    const used = onChange.used?.();
    if (used !== undefined) input.value = used;
  });
  return input;
}

function renderParts() {
  $('parts').replaceChildren(...state.parts.map((part, index) => {
    const li = document.createElement('li');
    const type = document.createElement('select');
    type.append(...PART_TYPES.map(([value, text]) => new Option(text, value, false, value === part.type)));
    type.addEventListener('change', () => {
      part.type = type.value;
      if (HAS_FREQ.includes(part.type)) part.freq ??= 440;
      if (part.type === 'chirp') part.freq2 ??= state.fs * 0.45;
      renderParts();
      scheduleSignal();
    });
    li.append(field(`Part ${index + 1}`, type));
    const row = document.createElement('div');
    row.className = 'row';
    const set = (key) => {
      const apply = (v) => { part[key] = v; scheduleSignal(); };
      apply.used = () => part[key];
      return apply;
    };
    if (HAS_FREQ.includes(part.type)) {
      row.append(field(part.type === 'chirp' ? 'From (Hz)' : 'Frequency (Hz)',
        numberInput(part.freq, { min: 0, step: 10 }, set('freq'))));
    }
    if (part.type === 'chirp') row.append(field('To (Hz)', numberInput(part.freq2, { min: 0, step: 10 }, set('freq2'))));
    if (part.type === 'impulse') row.append(field('At (s)', numberInput(part.at ?? 0, { min: 0, step: 0.1 }, set('at'))));
    const setAmp = (v) => set('amp')(clamp(v, 0, 1));
    setAmp.used = () => part.amp;
    row.append(field('Amplitude', numberInput(part.amp, { min: 0, max: 1, step: 0.05 }, setAmp)));
    li.append(row);
    if (['square', 'sawtooth', 'triangle'].includes(part.type)) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = Boolean(part.aliased);
      box.addEventListener('change', () => { part.aliased = box.checked; scheduleSignal(); });
      const label = document.createElement('label');
      label.className = 'check';
      label.append(box, 'Aliased (sample the ideal shape)');
      li.append(label);
    }
    if (state.parts.length > 1) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove quiet';
      remove.textContent = `Remove part ${index + 1}`;
      remove.addEventListener('click', () => {
        state.parts.splice(index, 1);
        renderParts();
        scheduleSignal();
      });
      li.append(remove);
    }
    return li;
  }));
  $('addPart').disabled = state.parts.length >= 6;
}

function generate() {
  const fs = Number($('fs').value);
  const duration = clamp($('duration').valueAsNumber || 2, 0.05, 10);
  const x = synthesize(state.parts, { fs, duration });
  const count = state.parts.length;
  setSignal(x, fs, `${count} part${count > 1 ? 's' : ''}`);
}

function setSignal(x, fs, name) {
  const same = fs === state.fs && x.length === state.x.length && x.every((v, i) => v === state.x[i]);
  if (!same) audio.stop();
  Object.assign(state, { x, fs, name });
  updateFilter();
}

// ---------- filter ----------

const readers = {
  checkbox: (el) => el.checked,
  number: (el) => el.valueAsNumber,
};

/** Show the fields that apply and copy the settings into every input. */
function syncForm(except) {
  const s = state.filterSettings;
  for (const el of form.elements) {
    if (!el.name || el === except) continue;
    if (el.type === 'checkbox') el.checked = Boolean(s[el.name]);
    else el.value = Number.isNaN(s[el.name]) ? '' : s[el.name];
  }
  for (const el of form.querySelectorAll('[data-show]')) {
    const [key, values] = el.dataset.show.split(':');
    el.hidden = !values.split(',').includes(String(s[key]));
  }
  // "auto" means different things for IIR and FIR-window, so the sections nest.
  const needs = { rp: ['cheby1', 'ellip'], rs: ['cheby2', 'ellip'] };
  for (const el of form.querySelectorAll('[data-ripple]')) {
    el.hidden = !(s.auto || needs[el.dataset.ripple].includes(s.family));
  }
  const band = s.type === 'bandpass' || s.type === 'bandstop';
  const word = s.method === 'iir' && s.auto ? 'pass edge' : 'cutoff';
  form.querySelector('[data-label="f1"]').textContent = band
    ? `Lower ${word}` : word[0].toUpperCase() + word.slice(1);
}

form.addEventListener('input', (event) => {
  const el = event.target;
  if (!el.name) return;
  state.filterSettings[el.name] = (readers[el.type] ?? ((e) => e.value))(el);
  if (el.name === 'type') suggestStopEdges();
  if (el.name === 'auto') suggestStopEdges();
  syncForm(el);
  scheduleFilter();
});
form.addEventListener('submit', (event) => event.preventDefault());

/** Keep the stop edges on the right side of the pass edges when the shape changes. */
function suggestStopEdges() {
  const s = state.filterSettings;
  const top = state.fs / 2;
  const band = s.type === 'bandpass' || s.type === 'bandstop';
  if (band && !(s.f2 > s.f1)) s.f2 = Math.round(Math.min(top * 0.9, s.f1 * 2));
  const good = {
    lowpass: s.stop1 > s.f1, highpass: s.stop1 < s.f1,
    bandpass: s.stop1 < s.f1 && s.stop2 > s.f2,
    bandstop: s.stop1 > s.f1 && s.stop2 < s.f2 && s.stop1 < s.stop2,
  }[s.type];
  if (good) return;
  const r = Math.round;
  [s.stop1, s.stop2] = {
    lowpass: [r(Math.min(top * 0.95, s.f1 * 1.4)), s.stop2],
    highpass: [r(s.f1 * 0.6), s.stop2],
    bandpass: [r(s.f1 * 0.7), r(Math.min(top * 0.95, s.f2 * 1.3))],
    bandstop: [r(s.f1 + (s.f2 - s.f1) * 0.25), r(s.f2 - (s.f2 - s.f1) * 0.25)],
  }[s.type];
}

function updateFilter() {
  const s = state.filterSettings;
  let message = '';
  try {
    state.filter = designFilter(s, state.fs);
    state.filterRate = state.fs;
    state.designed = { ...s };
  } catch (error) {
    message = error.message;
    // A filter designed for another sample rate would be wrong here.
    if (state.filterRate !== state.fs) state.filter = null;
    // The last filter stays, but removing the delay is still up to the box.
    if (state.filter?.kind === 'iir') state.filter = { ...state.filter, zeroPhase: s.removeDelay };
    if (state.filter) state.designed = { ...state.designed, removeDelay: s.removeDelay };
    message += state.filter ? ' The plots still show the last filter that worked.' : ' No filter is applied.';
  }
  $('filterError').textContent = message;
  $('filterNotes').textContent = state.filter?.notes.join(' ') ?? '';
  $('playNote').textContent = '';
  const heard = state.y;
  state.y = applyFilter(state.filter, state.x, { removeDelay: state.designed?.removeDelay });
  if (!state.y.every(Number.isFinite)) {
    state.y = new Float64Array(state.x.length);
    $('filterError').textContent = 'This filter is numerically unstable at these settings. Lower the order.';
  }
  render();
  // A sound that is still on follows the filter.
  if (state.playing === 'y' && (heard.length !== state.y.length || heard.some((v, i) => v !== state.y[i]))) start('y');
}

// ---------- drawing ----------

function drawWave() {
  const { x, y, fs } = state;
  const duration = x.length / fs;
  const chosen = Number($('span').value);
  const span = chosen && chosen < duration ? chosen : duration;
  const start = (duration - span) * (Number($('position').value) / 1000);
  $('position').disabled = span === duration;
  const time = Float64Array.from({ length: x.length }, (_, n) => n / fs);
  const top = Math.max(0.05, peakOf(x), peakOf(y)) * 1.08;
  plots.wave.draw({
    series: [
      { x: time, y: x, colour: '--input', name: 'Input', width: 2.2 },
      { x: time, y, colour: '--output', name: 'Filtered', width: 1.5 },
    ],
    x: { min: start, max: start + span, label: 'seconds', unit: 's', format: (v) => String(+v.toFixed(4)) },
    y: { min: -top, max: top, digits: 3 },
  });
}

function spectra() {
  const options = { segment: Number($('specSize').value), window: $('specWindow').value };
  return { input: averageSpectrum(state.x, state.fs, options), output: averageSpectrum(state.y, state.fs, options) };
}

function drawSpectrum() {
  const { input, output } = spectra();
  const inDb = toDb(input.amp, -180), outDb = toDb(output.amp, -180);
  const top = Math.max(0, ...inDb, ...outDb);
  const log = $('logFreq').checked;
  plots.spectrum.draw({
    series: [
      { x: input.freq, y: inDb, colour: '--input', name: 'Input', width: 2 },
      { x: output.freq, y: outDb, colour: '--output', name: 'Filtered', width: 1.4 },
    ],
    x: { min: log ? Math.max(10, input.freq[1]) : 0, max: state.fs / 2, log, label: 'Hz', unit: 'Hz' },
    y: { min: -120, max: Math.ceil((top + 3) / 10) * 10, digits: 1 },
  });
  drawPeaks(input, inDb, outDb);
}

function drawPeaks(input, inDb, outDb) {
  const top = Math.max(...inDb);
  const found = [];
  for (let k = 1; k < inDb.length - 1; k++) {
    if (inDb[k] > inDb[k - 1] && inDb[k] >= inDb[k + 1] && inDb[k] > Math.max(top - 50, -80)) found.push(k);
  }
  found.sort((a, b) => inDb[b] - inDb[a]);
  const chosen = [];
  for (const k of found) {
    if (chosen.every((c) => Math.abs(c - k) > 4)) chosen.push(k);
    if (chosen.length === 6) break;
  }
  chosen.sort((a, b) => a - b);
  const rows = chosen.map((k) => {
    const around = { freq: input.freq.subarray(k - 1, k + 2), amp: input.amp.subarray(k - 1, k + 2) };
    const { freq } = findPeak(around, 1);
    const tr = document.createElement('tr');
    const change = outDb[k] - inDb[k];
    for (const text of [freq.toFixed(1), inDb[k].toFixed(1), outDb[k].toFixed(1), `${change > 0 ? '+' : ''}${change.toFixed(1)}`]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  });
  $('peaks').tBodies[0].replaceChildren(...rows);
}

function drawSpectrograms() {
  const size = Number($('frame').value);
  const duration = state.x.length / state.fs;
  for (const [plot, signal] of [[plots.gramIn, state.x], [plots.gramOut, state.y]]) {
    plot.draw({ gram: stft(signal, state.fs, { size, maxColumns: 1500 }), duration, fs: state.fs });
  }
}

/** Samples of the impulse response until it has decayed to about a thousandth. */
function responseLength(filter) {
  if (filter.taps) return filter.taps.length + 10;
  const radius = Math.max(...filter.zpk.p.map((p) => Math.hypot(p.re, p.im)));
  return clamp(Math.ceil(Math.log(0.001) / Math.log(radius || 0.5)), 30, 3000);
}

function cutoffs() {
  const s = state.designed;
  if (!state.filter) return [];
  return s.type === 'bandpass' || s.type === 'bandstop' ? [s.f1, s.f2] : [s.f1];
}

/**
 * The filter with rounded coefficients (or as one polynomial), to draw over the
 * full-precision one. Null when neither is asked for, or when it is unstable.
 */
function roundedFilter() {
  const { filter, fs } = state;
  const format = $('precision').value;
  const direct = Boolean(filter?.sos) && $('direct').checked;
  $('directRow').hidden = !filter?.sos;
  const note = $('precisionNote');
  note.hidden = !filter || (!format && !direct);
  if (note.hidden) return null;

  let rounded = direct ? { direct: directForm(filter.sos), zeroPhase: filter.zeroPhase } : filter;
  if (format) rounded = quantiseFilter(rounded, format === 'float32' ? format : Number(format));
  const name = !format ? 'As one polynomial'
    : `Rounded to ${format === 'float32' ? 'float32' : `${format}-bit fixed point`}${direct ? ', as one polynomial' : ''}`;
  const radius = poleRadius(rounded);
  const only = ' Only this plot uses them; the sound and the exported code keep full precision.';
  if (!isStable(rounded)) {
    note.textContent = `${name}: unstable. A pole is on or outside the unit circle (radius ${radius.toFixed(4)}), so this filter would not work.${only}`;
    return null;
  }
  const change = gainChangeDb(filter, rounded, fs);
  const moved = change < 0.001 ? 'less than 0.001' : change > 60 ? 'more than 60' : `up to ${change.toFixed(3)}`;
  note.textContent = `${name}: gain moves by ${moved} dB where it is above −60 dB`
    + `${rounded.taps ? '' : `; outermost pole at radius ${radius.toFixed(4)}`}.${only}`;
  return rounded;
}

function drawResponse() {
  const { filter, fs } = state;
  const view = $('view').value;
  const rounded = roundedFilter();
  $('roundedLegend').hidden = !rounded;
  if (!filter) {
    plots.response.draw({ series: [], x: { min: 0, max: fs / 2, label: 'Hz' }, y: { min: -100, max: 10 } });
    return;
  }
  const line = (x, y, name) => ({ x, y, colour: '--output', name, width: 1.8 });
  const over = (x, y) => ({ x, y, colour: '--ink', name: 'Rounded', width: 1 });
  if (view === 'impulse' || view === 'step') {
    const length = responseLength(filter);
    const respond = view === 'impulse' ? impulseResponse : stepResponse;
    const y = respond(filter, length);
    const other = rounded ? respond(rounded, length) : [];
    const first = filter.zeroPhase ? -Math.floor((length - 1) / 2) : 0; // the input arrives at sample 0
    const n = Float64Array.from({ length }, (_, i) => i + first);
    const lo = Math.min(0, ...y, ...other), hi = Math.max(0, ...y, ...other);
    const pad = (hi - lo || 1) * 0.08;
    plots.response.draw({
      series: [line(n, y, view === 'impulse' ? 'h[n]' : 'step'), ...(rounded ? [over(n, other)] : [])],
      stems: !rounded && length <= 220,
      x: { min: first - 0.5, max: first + length - 0.5, label: 'sample' },
      y: { min: lo - pad, max: hi + pad, digits: 4 },
    });
    return;
  }
  const freqs = plotFrequencies([filter, rounded], fs);
  const curve = (f) => {
    if (view === 'delay') return groupDelay(f, freqs, fs);
    const h = freqResponse(f, freqs, fs);
    if (view === 'magnitude') return toDb(h.re.map((v, i) => Math.hypot(v, h.im[i])), -200);
    let turns = 0, last = 0;
    return freqs.map((_, i) => {
      let angle = Math.atan2(h.im[i], h.re[i]);
      if (i && angle + turns - last > Math.PI) turns -= 2 * Math.PI;
      if (i && angle + turns - last < -Math.PI) turns += 2 * Math.PI;
      last = angle + turns;
      return (last * 180) / Math.PI;
    });
  };
  const y = curve(filter);
  let range;
  if (view === 'delay') {
    // Ignore the extreme spikes next to zeros when choosing the scale.
    const sorted = Array.from(y).filter(Number.isFinite).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
    const hi = sorted[Math.floor(sorted.length * 0.99)] ?? 1;
    range = { min: Math.min(0, lo * 1.15), max: Math.max(1, hi * 1.15), digits: 2 };
  } else if (view === 'phase') {
    range = { min: Math.min(...y) - 10, max: Math.max(...y) + 10, digits: 1 };
  } else {
    const asked = state.designed.rs || 40;
    const floor = -Math.max(80, Math.ceil((asked + 30) / 20) * 20);
    range = { min: floor, max: Math.max(5, ...y) + 3, digits: 2 };
  }
  const name = view === 'delay' ? 'samples' : view === 'phase' ? 'degrees' : 'dB';
  plots.response.draw({
    series: [line(freqs, y, name), ...(rounded ? [over(freqs, curve(rounded))] : [])],
    markers: cutoffs(),
    x: { min: 0, max: fs / 2, label: 'Hz', unit: 'Hz' },
    y: range,
  });
}

function drawPoles() {
  const { filter } = state;
  if (!filter) return plots.poles.draw({ z: [], p: [] });
  if (filter.zpk) return plots.poles.draw(filter.zpk);
  // An FIR filter's poles all sit at the origin; its zeros are the roots of the taps.
  if (filter.taps.length > 201) return plots.poles.draw({ z: [], p: [], note: 'Zeros are not drawn above 201 taps' });
  const z = roots(filter.taps);
  return plots.poles.draw({ z, p: [{ re: 0, im: 0 }] });
}

function measuredText() {
  const { filter, fs, designed } = state;
  if (!filter) return '';
  const bands = specBands(designed, fs);
  if (bands) {
    const m = measureBands(filter, fs, bands);
    return `Measured: the pass band loses at most ${m.passLossDb.toFixed(3)} dB, and the stop band is at least ${m.stopAttenuationDb.toFixed(1)} dB down.`;
  }
  const h = freqResponse(filter, cutoffs(), fs);
  const at = cutoffs().map((f, i) => `${(20 * Math.log10(Math.hypot(h.re[i], h.im[i]))).toFixed(2)} dB at ${f} Hz`);
  return `Measured gain: ${at.join(' and ')}.`;
}

function exportText() {
  const { filter, fs } = state;
  if (!filter) return 'No filter is applied.';
  return { c: toC, python: toPython, json: toJson }[$('exportFormat').value](filter, fs);
}

function drawMini() {
  const canvas = $('mini');
  if (!canvas.clientWidth) return;
  const { ctx, width, height } = fit(canvas);
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = css('--rule');
  ctx.beginPath();
  ctx.moveTo(0, height - 0.5);
  ctx.lineTo(width, height - 0.5);
  ctx.stroke();
  const freqs = plotFrequencies([state.filter], state.fs);
  const h = state.filter ? freqResponse(state.filter, freqs, state.fs) : null;
  // The highest and lowest gain in every pixel column, so that nothing narrow is lost.
  const columns = Math.max(2, Math.round(width));
  const low = new Array(columns).fill(Infinity), high = new Array(columns).fill(-Infinity);
  freqs.forEach((f, i) => {
    const column = Math.min(columns - 1, Math.floor((f / (state.fs / 2)) * columns));
    const mag = h ? Math.hypot(h.re[i], h.im[i]) : 1;
    const db = clamp(20 * Math.log10(mag || 1e-9), -60, 3);
    low[column] = Math.min(low[column], db);
    high[column] = Math.max(high[column], db);
  });
  const up = (db) => 2 + ((3 - db) / 63) * (height - 3);
  ctx.strokeStyle = css('--ink');
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let c = 0; c < columns; c++) {
    if (!(high[c] >= low[c])) continue;
    if (c) ctx.lineTo(c, up(high[c])); else ctx.moveTo(c, up(high[c]));
    if (low[c] < high[c]) ctx.lineTo(c, up(low[c]));
  }
  ctx.stroke();
}
onResize($('mini'), drawMini);

function summaries() {
  const { x, y, fs, filter, designed: s, name } = state;
  $('inputSummary').textContent = `${name}: ${(x.length / fs).toFixed(2)} s at ${rate(fs)}, peak ${peakOf(x).toFixed(2)}`;
  let text = 'No filter: the output is the input.';
  if (filter) {
    let delay = '';
    if (filter.kind === 'fir') {
      const samples = (filter.taps.length - 1) / 2;
      delay = s.removeDelay ? ', delay removed' : `, delay ${samples} samples (${((1000 * samples) / fs).toFixed(1)} ms)`;
    } else if (s.removeDelay) delay = ', run forwards and backwards';
    text = `${filter.label}${delay}`;
  }
  $('filterSummary').textContent = text;
  const before = rmsOf(x), after = rmsOf(y);
  const change = before > 0 && after > 0 ? 20 * Math.log10(after / before) : null;
  $('outputSummary').textContent = `peak ${peakOf(y).toFixed(2)}`
    + (change === null ? '' : `, level ${change > 0 ? '+' : ''}${change.toFixed(1)} dB against the input`);
}

function render() {
  summaries();
  drawMini();
  drawWave();
  drawSpectrum();
  drawSpectrograms();
  drawResponse();
  drawPoles();
  $('measured').textContent = measuredText();
  $('coefficients').textContent = exportText();
}

const debounce = (fn, ms) => {
  let timer;
  return () => { clearTimeout(timer); timer = setTimeout(fn, ms); };
};
const scheduleSignal = debounce(generate, 150);
const scheduleFilter = debounce(updateFilter, 150);

// ---------- playback and files ----------

/** One scale for both sides, so that loudness stays comparable. */
function headroom() {
  const peak = Math.max(peakOf(state.x), peakOf(state.y));
  return peak > 0.98 ? 0.98 / peak : 1;
}

const scaled = (x, k) => (k === 1 ? x : x.map((v) => v * k));

const headroomNote = (k) => {
  $('playNote').textContent = k < 1 ? `Both signals are turned down by ${(-20 * Math.log10(k)).toFixed(1)} dB to avoid clipping.` : '';
};

async function start(which) {
  const k = headroom();
  headroomNote(k);
  try {
    await audio.play(scaled(state[which], k), state.fs, {
      loop: $('loop').checked,
      done: () => { state.playing = null; $('stop').disabled = true; },
    });
    state.playing = which;
    $('stop').disabled = false;
  } catch (error) {
    $('playNote').textContent = `Could not play: ${error.message}`;
  }
}

function save(which, filename) {
  const k = headroom();
  headroomNote(k);
  const blob = new Blob([encodeWav(scaled(state[which], k), state.fs)], { type: 'audio/wav' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

$('playIn').addEventListener('click', () => start('x'));
$('playOut').addEventListener('click', () => start('y'));
$('stop').addEventListener('click', () => audio.stop());
$('saveIn').addEventListener('click', () => save('x', 'input.wav'));
$('saveOut').addEventListener('click', () => save('y', 'filtered.wav'));
$('volume').addEventListener('input', (e) => audio.setVolume(e.target.value / 100));
$('loop').addEventListener('change', (e) => audio.setLoop(e.target.checked));
audio.setVolume($('volume').value / 100);

let recording = null;
let request = 0; // goes up whenever a pending request for the microphone is given up
async function stopRecording() {
  request++;
  if (!recording) return;
  const session = recording;
  recording = null;
  $('record').textContent = 'Start recording';
  $('level').value = 0;
  const { samples, fs } = session.stop();
  if (samples.length < 32) {
    $('recordNote').textContent = 'Nothing was recorded.';
    return;
  }
  $('recordNote').textContent = `Recorded ${(samples.length / fs).toFixed(1)} s.`;
  setSignal(samples, fs, 'Recording');
}

$('record').addEventListener('click', async () => {
  if (recording) return stopRecording();
  $('record').disabled = true;
  audio.stop();
  const mine = ++request;
  try {
    const session = await audio.record({
      maxSeconds: MAX_SECONDS,
      onLevel: (v) => { $('level').value = v; },
      onFull: stopRecording,
    });
    if (mine !== request) session.stop(); // the user moved on while the browser was asking
    else {
      recording = session;
      $('record').textContent = 'Stop recording';
      $('recordNote').textContent = 'Recording…';
    }
  } catch (error) {
    $('recordNote').textContent = error.name === 'NotAllowedError'
      ? 'Microphone access was refused. Allow it in the browser’s site settings and try again.'
      : `Could not record: ${error.message}`;
  }
  $('record').disabled = false;
});

$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  if (!file) return;
  $('fileNote').textContent = 'Reading…';
  try {
    if (file.size > 50e6) throw new Error('The file is larger than 50 MB');
    const bytes = await file.arrayBuffer();
    let samples, fs;
    const head = new TextDecoder().decode(bytes.slice(0, 4));
    if (head === 'RIFF') {
      const wav = decodeWav(bytes);
      [samples, fs] = [wav.channels[0], wav.sampleRate];
    } else ({ samples, fs } = await audio.decodeCompressed(bytes));
    if (fs < MIN_RATE || fs > MAX_RATE) throw new Error(`Sample rates from ${MIN_RATE} to ${MAX_RATE} Hz are supported`);
    if (samples.length < 2) throw new Error('The file holds no audio');
    const limit = Math.floor(MAX_SECONDS * fs);
    const cut = samples.length > limit;
    setSignal(cut ? samples.slice(0, limit) : samples, fs, file.name);
    $('fileNote').textContent = `Loaded ${file.name} (first channel${cut ? `, first ${MAX_SECONDS} s` : ''}).`;
  } catch (error) {
    $('fileNote').textContent = `Could not open this file: ${error.message || 'the browser cannot decode it'}.`;
  }
  $('file').value = '';
});

// ---------- other controls ----------

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => {
    state.tab = button.dataset.tab;
    if (state.tab !== 'record') stopRecording();
    for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', String(b === button));
    for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== state.tab;
    if (state.tab === 'make') generate();
  });
}
$('addPart').addEventListener('click', () => {
  state.parts.push({ type: 'sine', freq: 440, amp: 0.3 });
  renderParts();
  generate();
});
$('fs').addEventListener('change', generate);
$('duration').addEventListener('input', () => { if ($('duration').valueAsNumber >= 0.05) scheduleSignal(); });
$('duration').addEventListener('change', () => {
  const used = clamp($('duration').valueAsNumber || 2, 0.05, 10);
  if (used === $('duration').valueAsNumber) return; // already in use
  $('duration').value = used;
  scheduleSignal();
});
for (const id of ['span', 'position']) $(id).addEventListener('input', drawWave);
for (const id of ['specWindow', 'specSize', 'logFreq']) $(id).addEventListener('change', drawSpectrum);
$('frame').addEventListener('change', drawSpectrograms);
for (const id of ['view', 'precision', 'direct']) $(id).addEventListener('change', drawResponse);
$('exportFormat').addEventListener('change', () => { $('coefficients').textContent = exportText(); $('copyNote').textContent = ''; });
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(exportText());
    $('copyNote').textContent = 'Copied.';
  } catch {
    $('copyNote').textContent = 'The browser did not allow copying. Select the text below instead.';
  }
});

function load(preset) {
  state.parts = preset.parts.map((p) => ({ ...p }));
  state.filterSettings = { ...preset.filter };
  $('fs').value = String(preset.fs);
  $('duration').value = String(preset.duration);
  $('span').value = String(preset.span);
  $('lesson').textContent = preset.lesson;
  document.querySelector('[data-tab="make"]').click();
  renderParts();
  syncForm();
  generate();
}

$('preset').append(...PRESETS.map((p) => new Option(p.name, p.id)));
$('preset').addEventListener('change', () => load(PRESETS.find((p) => p.id === $('preset').value)));

// On a phone the settings start folded away, so the plots are near the top.
if (matchMedia('(max-width: 820px)').matches) {
  $('sourcePanel').open = false;
  $('filterPanel').open = false;
}
state.parts = PRESETS[0].parts.map((p) => ({ ...p }));
load(PRESETS.find((p) => p.id === location.hash.slice(1)) ?? PRESETS[0]);
$('preset').value = PRESETS.find((p) => p.id === location.hash.slice(1))?.id ?? PRESETS[0].id;
