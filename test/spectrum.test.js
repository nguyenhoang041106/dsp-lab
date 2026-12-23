import test from 'node:test';
import assert from 'node:assert/strict';
import { amplitudeSpectrum, findPeak, stft, toDb, welch } from '../src/dsp/spectrum.js';
import { chirp, tone, whiteNoise } from '../src/dsp/generate.js';
import { close, fixture, near } from './helpers.js';

const fs = 8000;

test('a sine on a bin reads its true amplitude with every window', () => {
  const x = tone('sine', { freq: 1000, amp: 0.7, fs, length: 1024 });
  for (const window of ['boxcar', 'hann', 'hamming', 'blackman', 'blackmanharris', 'flattop']) {
    const s = amplitudeSpectrum(x, fs, { window });
    near(s.amp[128], 0.7, 1e-3, window); // 1000 Hz is bin 128
    near(s.freq[128], 1000, 1e-9);
  }
});

test('DC and Nyquist are not doubled', () => {
  const dc = amplitudeSpectrum(new Array(64).fill(0.3), fs, { window: 'hann' });
  near(dc.amp[0], 0.3, 1e-9, 'dc');
  const ny = amplitudeSpectrum(Array.from({ length: 64 }, (_, n) => (n % 2 ? -0.4 : 0.4)), fs,
    { window: 'boxcar' });
  near(ny.amp[32], 0.4, 1e-9, 'nyquist');
});

test('findPeak places a tone between bins to a tenth of a bin', () => {
  const x = tone('sine', { freq: 1234.5, amp: 0.5, fs, length: 4096 });
  const peak = findPeak(amplitudeSpectrum(x, fs, { window: 'hann' }));
  near(peak.freq, 1234.5, 0.1 * (fs / 4096), 'frequency');
  near(peak.amp, 0.5, 0.02, 'amplitude');
});

test('welch matches scipy.signal.welch', () => {
  for (const c of fixture('spectrum').welch) {
    const p = welch(c.x, c.fs, { segment: c.segment, overlap: c.overlap, window: c.window });
    close(p.freq, c.freq, 1e-9, 'freq');
    close(p.psd, c.psd, 1e-12, 'psd');
  }
});

test('the area under the Welch density is the variance of white noise', () => {
  const x = whiteNoise({ amp: 0.5, length: 200000, seed: 9 });
  const { freq, psd } = welch(x, fs, { segment: 1024, overlap: 512, window: 'hann' });
  near(psd.reduce((s, v) => s + v, 0) * (freq[1] - freq[0]), 0.25, 0.005);
});

test('the spectrogram of a chirp follows the sweep', () => {
  const x = chirp({ f0: 200, f1: 3000, amp: 1, fs, length: fs * 2 });
  const s = stft(x, fs, { size: 512, hop: 128, window: 'hann' });
  assert.equal(s.bins, 257);
  assert.equal(s.data.length, s.frames * s.bins);
  for (let f = 5; f < s.frames - 5; f += 10) {
    let best = 0;
    for (let k = 1; k < s.bins; k++) if (s.data[f * s.bins + k] > s.data[f * s.bins + best]) best = k;
    const expected = 200 + (2800 * s.time(f)) / 2;
    near(best * s.binWidth, expected, 2 * s.binWidth, `frame ${f}`);
  }
});

test('stft of a signal shorter than one frame still gives a frame', () => {
  const s = stft([1, 2, 3], fs, { size: 256, hop: 64 });
  assert.equal(s.frames, 1);
});

test('toDb', () => {
  close(toDb([1, 0.5, 0, 10], -100), [0, -6.020599913279624, -100, 20], 1e-9);
});

test('the edge frames of a steady tone show no false broadband energy', () => {
  // A frame hanging past the end of the signal sees an abrupt step, which
  // smears across all frequencies and looks like something the signal contains.
  const x = tone('sine', { freq: 500, amp: 1, fs, length: 8000 });
  const s = stft(x, fs, { size: 256, hop: 64 });
  const farBin = 96; // 3000 Hz
  for (const f of [0, 1, s.frames >> 1, s.frames - 2, s.frames - 1]) {
    assert.ok(s.data[f * s.bins + farBin] < 1e-4, `frame ${f}: ${s.data[f * s.bins + farBin]}`);
  }
});
