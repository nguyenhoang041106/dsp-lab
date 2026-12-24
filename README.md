# DSP lab

A signal processing lab that runs in the browser. Make or record a signal, look at its waveform, spectrum and spectrogram, design an FIR or IIR filter, and hear what it does. The FFT and the filter design are written from first principles in plain JavaScript and compared with SciPy.

![The lab showing two tones and a lowpass filter](docs/images/desktop.png)

**Live demo:** https://nguyenhoang041106.github.io/dsp-lab/

## Run it

    node tools/serve.mjs 8080        # then open http://127.0.0.1:8080/

Running it needs no install and no build step, only Node for the small local server. The page uses JavaScript modules, so opening `index.html` straight from disk does not work. Recording needs `localhost` or HTTPS.

## What you can do

- **Signals:** sine, band-limited square, sawtooth and triangle, sweep, melody, white and pink noise, clicks, mixed in any combination. Or record from the microphone (up to 20 s), or open an audio file.
- **Views:** waveform, averaged amplitude spectrum with a table of the strongest tones, spectrograms of input and output.
- **Filters:** FIR by the window method or Parks-McClellan; IIR Butterworth, Chebyshev I and II, or elliptic; lowpass, highpass, bandpass and bandstop. Give a cutoff and a size, or a specification and let the lab choose the size.
- **Filter views:** gain, phase, group delay, impulse and step response, poles and zeros.
- **Rounding study:** see what float32 or 8 to 24-bit fixed-point coefficients do to a filter, and why IIR filters are run as biquads.
- **Take it away:** play either side, save it as WAV, or copy the coefficients as C, Python or JSON.

Eight built-in examples each show one idea. Start with the list at the top right.

## Test it

    npm test                 # unit tests, compared with saved SciPy results
    npm install              # once, for the browser tests
    npm run e2e              # drives the page in Google Chrome
    npm run crosscheck       # thousands of random cases against SciPy (needs python3, numpy, scipy)
    python3 tools/stability.py   # exact stability test against mpmath (needs mpmath)

`npm run fixtures` regenerates the saved SciPy results.

## Read more

- [How it works](docs/how-it-works.md), with likely interview questions
- [How the results were checked](docs/verification.md)
- [Decisions](docs/decisions.md)

## What it does not do

No real-time filtering of the live microphone, no differentiators or Hilbert transformers, no simulation of fixed-point arithmetic (only the coefficients are rounded), no adaptive filters, and no multirate processing. Stereo files are read as their first channel. It is a learning tool, not a replacement for SciPy or MATLAB.
