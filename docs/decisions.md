# Decisions

Each entry says what was chosen and why. Newest entries are at the bottom.
The build ran unattended on 24 December 2026, so these choices were made
without approval and any of them can be changed.

## Shape of the project

- **Plain JavaScript ES modules, no framework, no build step, no runtime dependencies.** The FFT and the filter design are the point of the project, so they have to be readable. The same files run in the browser and in Node tests. This also matches `circuit-lab`.
- **`src/dsp/` knows nothing about the page.** It takes arrays and returns arrays, so it can be tested on its own. `src/ui/` draws and handles input.
- **SciPy is the referee, not a dependency.** `tools/make_fixtures.py` writes SciPy's answers to `test/fixtures/`, so `npm test` needs only Node.
- **Repository `nguyenhoang041106/dsp-lab` was not reachable** (not found, or no access) when the build started, so everything was built in a local repository and nothing was pushed.
- **Commits are not signed.** The build machine signs commits with its own key by default. That was switched off for this repository so that the commits carry only the author's name, like the earlier repositories.

## FFT and windows

- **Three transforms.** `dft` is the definition (O(N²)) and serves as the reference inside the tests. `radix2` is the usual fast case. `bluestein` handles every other length, so a recording never has to be padded or cut just to be transformed.
- **Twiddle factors are computed with `cos` and `sin` and cached**, not built up by repeated multiplication, which accumulates rounding error.

## Signals and spectra

- **Square, sawtooth and triangle are band-limited** (summed from their Fourier series). A naively sampled square wave contains false tones (aliases), which would be blamed on the filter under test. The naive version is still offered, to show aliasing on purpose.
- **Noise is seeded**, so the same settings always give the same signal and a result can be reproduced.
- **Spectrum values are real amplitudes:** a sine of amplitude 1 reads 0 dB whatever the window, so plots can be compared between settings.
- **Own WAV reader** instead of the browser's decoder for `.wav`, because the browser resamples to the sound card's rate. Other formats still go through the browser.

## FIR design

- **Two methods:** the window method, because it is short and easy to explain, and Parks-McClellan, because it is what engineering tools use when the ripple matters.
- **Only symmetric (linear-phase) filters, types I and II.** Differentiators and Hilbert transformers (types III and IV) are left out; the four usual filter shapes do not need them.
- **Parks-McClellan uses a grid density of 32**, twice SciPy's default, and barycentric weights rescaled through logarithms so that long filters do not overflow.
- **Even lengths are refused for highpass and bandstop** instead of being silently lengthened, and the error says why.
