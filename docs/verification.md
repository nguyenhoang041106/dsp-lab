# How the results were checked

The rule was to test against answers that did not come from the code under test.

## Answers worked out independently

| What | Checked against |
|---|---|
| FFT | a hand calculation, the DFT definition, `numpy.fft` |
| Windows, spectrum, density, sweep | `scipy.signal` values, textbook harmonic sizes, a sine of known amplitude |
| WAV files | files written by SciPy, a hand-built 24-bit file |
| Window-method FIR, Kaiser estimate | `firwin`, `kaiserord` |
| Parks-McClellan | `remez`, and a direct test of the alternation theorem |
| IIR design and order estimates | SciPy zeros, poles, gain and response, `buttord` and its siblings, textbook gains at the edges, tabulated elliptic integrals |
| Filtering, group delay, roots | `lfilter`, `sosfilt`, `sosfiltfilt`, `group_delay`, `numpy.roots` |
| Exported C and Python | compiled with `gcc -Wall -Wextra -Werror` (or run), output compared with the lab's |
| Rounded filters | hand-worked fixed-point values; stability verdict and outermost pole radius of one long polynomial against `mpmath.polyroots` (below) |
| The page | Google Chrome at 1360 and 390 px wide |
| Playback | an analyser tapped onto the speaker output |
| Recording | a fake microphone playing a 1234 Hz tone |

## Random cross-check against SciPy

`npm run crosscheck` draws random designs and compares. Results for seeds 1 to 8 with numpy 2.5.3 and scipy 1.18.1:

| Group | Cases per seed | Worst over eight seeds | Limit | Meaning |
|---|---|---|---|---|
| FFT | 300 | 2.0e-15 | 1e-11 | largest error / largest bin |
| Window-method FIR | 600 | 2.4e-15 | 1e-10 | largest tap error / largest tap |
| Parks-McClellan | 300 | 4.4e-03 | 1e-2 | extra ripple over SciPy, as a fraction |
| IIR | 1500 | 6.7e-08 | 1e-6 | largest difference in frequency response |
| Order estimate | 600 | 2.7e-16 | 1e-8 | cutoff error / sample rate, order must match |
| Bandstop order estimate | 400 | 4.5e-06 | 1e-4 | cutoff error / sample rate (see below) |

No case was over its limit. Parks-McClellan cases where SciPy gives up, or where the ripple is near the limit of double precision, are skipped. For bandstop orders the lab may ask for less than SciPy does; that passes only if a filter SciPy builds at the lab's order meets the specification.

## Stability of one long polynomial

`python3 tools/stability.py --cases 400 --seed N` (needs `mpmath`) builds filters as one polynomial, at full precision and rounded, and compares the lab's verdict and outermost pole radius with roots found by `mpmath` at high precision. Seeds 1 to 8 gave 3,216 polynomials, 774 of them unstable: no wrong verdicts, none that `mpmath` failed to solve, and a largest radius difference of 1.9e-6.

Ordinary root finding in double precision is not a usable reference here: on these polynomials it can put poles on the wrong side of the circle.

Earlier runs of these checks and the two reviews by a second agent found real defects in the Parks-McClellan, elliptic and bandstop-order code. They are described in [decisions.md](decisions.md) and have regression tests.

The random ranges are those in `tools/crosscheck.py`. Designs outside them have not been compared.

## On GitHub

On 24 December 2026 the tests workflow passed on `ubuntu-latest` (108 unit tests, 29 browser tests, cross-check within limits). The published page was opened in Chrome at desktop and 375 px widths, with no console errors and no sideways scrolling.

## Not checked

- **By ear.** The sound tests measure the signal sent to the speakers. Nobody has listened.
- **A real microphone.** Recording was tested with Chrome's fake device.
- **A physical phone.** Phone width and touch were emulated in desktop Chrome.
- **Other browsers.** Firefox and Safari have not been tried.
- **Screen readers.** The waveform, spectrum and response charts can be read with the keyboard; the spectrograms and the pole-zero drawing cannot. No screen reader was used.
