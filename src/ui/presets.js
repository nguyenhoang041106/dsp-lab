// Guided examples: a signal, a filter and what to look for.
import { defaultFilter } from '../pipeline.js';

const preset = (id, name, lesson, fs, duration, parts, filter, span = 0.02) =>
  ({ id, name, lesson, fs, duration, parts, filter: { ...defaultFilter(), removeDelay: false, ...filter }, span });

const sine = (freq, amp) => ({ type: 'sine', freq, amp });

export const PRESETS = [
  preset('tones', 'Two tones and a little noise',
    'A 300 Hz tone you want and a 2500 Hz tone you do not. Play both sides, then raise the order and watch the second peak sink further.',
    8000, 2, [sine(300, 0.5), sine(2500, 0.3), { type: 'white', amp: 0.02 }],
    { method: 'iir', family: 'butter', f1: 1000, order: 6 }),
  preset('hum', 'Mains hum under a melody',
    'Vietnam’s mains runs at 50 Hz, and hum brings harmonics with it. A sharp highpass below the lowest note removes the 50 and 150 Hz here. Hum higher up, among the notes, would need narrow bandstop filters instead.',
    8000, 6, [{ type: 'melody', amp: 0.4 }, sine(50, 0.3), sine(150, 0.12)],
    { method: 'iir', family: 'ellip', type: 'highpass', f1: 210, order: 6, rp: 0.5, rs: 60 }, 0.1),
  preset('noise', 'A tone buried in noise',
    'You can hardly hear the 600 Hz tone. A narrow bandpass lets through only the noise near it. Narrow the band and listen again; with 501 taps it cannot get much narrower than 20 Hz.',
    8000, 3, [sine(600, 0.12), { type: 'white', amp: 0.25 }],
    { method: 'firwin', type: 'bandpass', f1: 560, f2: 640, numtaps: 501 }),
  preset('chirp', 'A sweep through a lowpass',
    'The frequency climbs steadily. In the lower spectrogram the line fades out where the filter’s stop band begins.',
    8000, 4, [{ type: 'chirp', freq: 50, freq2: 3900, amp: 0.6 }],
    { method: 'iir', family: 'ellip', f1: 1500, order: 6, rp: 0.5, rs: 60 }, 0),
  preset('sharp', 'Two tones close together',
    'Tones at 900 and 1200 Hz. Compare the four families at the same order: which one separates them best, and what does it cost in group delay? The cutoff means the half-power point for Butterworth, the end of the pass-band ripple for Chebyshev I and elliptic, and the start of the stop band for Chebyshev II.',
    8000, 2, [sine(900, 0.4), sine(1200, 0.4)],
    { method: 'iir', family: 'ellip', f1: 1000, order: 5, rp: 0.5, rs: 50 }),
  preset('delay', 'Delay and phase',
    'A linear-phase FIR filter delays every frequency equally, so the square wave is late but keeps its shape. Switch to an elliptic IIR filter and compare.',
    8000, 2, [{ type: 'square', freq: 125, amp: 0.5 }],
    { method: 'firwin', f1: 1500, numtaps: 101 }),
  preset('clicks', 'Clicks make a filter ring',
    'A click contains every frequency, so what comes out is the filter’s impulse response. A narrow band rings for longer.',
    8000, 1.5, [{ type: 'impulse', amp: 1, at: 0.01 }, { type: 'impulse', amp: 1, at: 0.6 }],
    { method: 'iir', family: 'cheby1', type: 'bandpass', f1: 950, f2: 1050, order: 3, rp: 1 }, 0.1),
  preset('alias', 'Aliasing',
    'A square wave sampled without band-limiting. The harmonics above 4000 Hz fold back as false tones. Untick “aliased” and listen to the difference.',
    8000, 2, [{ type: 'square', freq: 1100, amp: 0.4, aliased: true }],
    { method: 'none' }),
];
