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
- **Parks-McClellan uses a dense grid** (density 64; see the cross-check section below) and barycentric weights rescaled through logarithms, so that long filters do not overflow.
- **Even lengths are refused for highpass and bandstop** instead of being silently lengthened, and the error says why.

## IIR design

- **Analog prototype, frequency substitution, bilinear transform, biquads.** It is the textbook route and the one SciPy follows, so every stage can be explained and compared.
- **Filters are kept as zeros, poles and gain**, and run as second-order sections. Expanding a high-order filter into one long polynomial loses the poles to rounding.
- **Elliptic filters use Landen's transformation** (Orfanidis's notes), which needs only a short loop, not a special-function library.
- **Sections are compared with SciPy by their response**, not coefficient by coefficient, because more than one pairing of poles and zeros is correct.
- **Orders are limited to 24** (48 poles for bandpass). Higher orders are a sign the specification should change or an FIR filter should be used.

## What the randomised cross-check changed

- **Parks-McClellan grid density went from 32 to 64.** A peak midway between grid points was 2 % above what the exchange saw.
- **The starting frequencies now come from a half-length solution.** With the denser grid, evenly spaced starts made the first error size collapse to round-off on some deep designs (about 4 in 300). A start crowded towards the band edges was tried first and was much worse (56 in 300), so it was dropped.

## The page

- **Laid out as the signal chain** `x[n] → H(z) → y[n]`, so the two play buttons sit where their signals are. The filter block draws the shape of its own response.
- **Blue is always the input and orange always the filtered signal.** The pair comes from a palette checked for colour-blind separation. The spectrogram uses one hue from pale to dark.
- **Own canvas plots**, about 200 lines, instead of a chart library: no dependency, and dense signals are drawn as the range covered in each pixel column so that no peak is skipped.
- **The spectrum view is averaged over blocks** by default. A single long FFT of noise is unreadably ragged.
- **Spectrogram frames near the ends are slid inwards** instead of padded with zeros, which showed a false broadband flash at the end of every signal.
- **Both sides are turned down by the same amount** when either would clip, so their loudness can still be compared.
- **Recording switches off echo cancellation, noise suppression and automatic gain**, which would otherwise filter the signal before the lab sees it. Recordings stop at 20 s and never leave the page.
- **A filter that cannot be designed leaves the last working one in place** and says so, so the plots do not blank while a number is half typed.

## Automation

- **A tests workflow and a Pages workflow are included** (`.github/workflows/`), as in `circuit-lab`. Neither has run: nothing was pushed. Publishing the site is started by hand.

## Rounding study (first improvement after the core)

- **Why this one:** it is the step between designing a filter and running it on a microcontroller, and it can be checked exactly.
- **Coefficients only.** Simulating fixed-point arithmetic (rounding of products, overflow, limit cycles) depends on the processor and the code structure, so it is named as not done.
- **One power-of-two scale per group** (FIR taps; each biquad's numerator and denominator separately). One scale for a whole section would round a small overall gain to zero and make the result look worse than a real implementation.
- **A pole within 1e-7 of the unit circle counts as unstable.** One rounded design put a pole exactly on the circle, where the last digit of the root finder decided the verdict.
- **It changes the response plot only**, not the sound or the exported code, and the page says so.
