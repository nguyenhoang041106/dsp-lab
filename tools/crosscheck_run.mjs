// Runs the JavaScript DSP code on cases read from stdin (used by crosscheck.py).
import { readFileSync } from 'node:fs';
import { fft } from '../src/dsp/fft.js';
import { firWindow } from '../src/dsp/fir.js';
import { remez } from '../src/dsp/remez.js';
import { designIir, iirOrder } from '../src/dsp/iir.js';
import { freqResponse } from '../src/dsp/response.js';

const run = {
  fft: (c) => { const o = fft(c.re, c.im); return { re: [...o.re], im: [...o.im] }; },
  firwin: (c) => ({ taps: [...firWindow(c)] }),
  remez: (c) => { const o = remez(c); return { taps: [...o.taps], converged: o.converged }; },
  iir: (c) => {
    const d = designIir(c);
    const h = freqResponse(d, c.freq, c.fs);
    return { re: [...h.re], im: [...h.im],
      maxPole: Math.max(...d.zpk.p.map((p) => Math.hypot(p.re, p.im))) };
  },
  order: (c) => iirOrder(c),
};

const cases = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map((c) => {
  try { return run[c.kind](c); } catch (e) { return { error: e.message }; }
})));
