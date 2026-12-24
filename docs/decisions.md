# Decisions

Each entry says what was chosen and why. Newest entries are at the bottom.
The build ran unattended on 24 December 2026, so these choices were made
without approval and any of them can be changed.

## Shape of the project

- **Plain JavaScript ES modules, no framework, no build step, no runtime dependencies.** The FFT and the filter design are the point of the project, so they have to be readable. The same files run in the browser and in Node tests. This also matches `circuit-lab`.
- **`src/dsp/` knows nothing about the page.** It takes arrays and returns arrays, so it can be tested on its own. `src/ui/` draws and handles input.
- **SciPy is the referee, not a dependency.** `tools/make_fixtures.py` writes SciPy's answers to `test/fixtures/`, so `npm test` needs only Node.
- **Repository `nguyenhoang041106/dsp-lab` was not reachable** (not found, or no access) when the build started, so everything was built in a local repository. It was pushed later the same day, after approval; GitHub's initial commit was merged into the history, not overwritten.
- **Commits are not signed.** The build machine signs commits with its own key by default. That was switched off for this repository so that the commits carry only the author's name, like the earlier repositories.

## FFT and windows

- **Three transforms.** `dft` is the definition (O(N²)) and serves as the reference inside the tests. `radix2` is the usual fast case. `bluestein` handles every other length, so the transform is complete. The page itself only transforms power-of-two blocks.
- **Twiddle factors are computed with `cos` and `sin` and cached**, not built up by repeated multiplication, which accumulates rounding error.

## Signals and spectra

- **Square, sawtooth and triangle are band-limited** (summed from their Fourier series). A naively sampled square wave contains false tones (aliases), which would be blamed on the filter under test. The naive version is still offered, to show aliasing on purpose.
- **Noise is seeded**, so the same settings always give the same signal and a result can be reproduced.
- **Spectrum values are real amplitudes:** a sine of amplitude 1 reads 0 dB when it falls exactly on a bin, whatever the window. Between bins it reads low (up to 3.9 dB rectangular, 1.4 dB Hann, almost nothing flat top), so flat top is offered for reading heights.
- **Own WAV reader** instead of the browser's decoder for `.wav`, because the browser resamples to the sound card's rate. Other formats still go through the browser.

## FIR design

- **Two methods:** the window method, because it is short and easy to explain, and Parks-McClellan, because it is what engineering tools use when the ripple matters.
- **Only symmetric (linear-phase) filters, types I and II.** Differentiators and Hilbert transformers (types III and IV) are left out; the four usual filter shapes do not need them.
- **Parks-McClellan uses a dense grid** (density 64; see the cross-check section below) and barycentric weights rescaled through logarithms, so that long filters do not overflow.
- **An even number of taps cannot make a highpass or bandstop.** The design functions refuse it; the page adds one tap and says so.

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

- **A tests workflow and a Pages workflow are included** (`.github/workflows/`), as in `circuit-lab`. Publishing the site is started by hand, so a push does not update it.
- **The first runs on GitHub failed on a Python setup fault, not in the lab.** NumPy was installed after the test that needs it, and `pip` installs for the runner's user account, which one test hid by starting Python with `-I`. Both are fixed; the actions were also moved to versions that run on Node 24.

## Rounding study (first improvement after the core)

- **Why this one:** it is the step between designing a filter and running it on a microcontroller, and it can be checked exactly.
- **Coefficients only.** Simulating fixed-point arithmetic (rounding of products, overflow, limit cycles) depends on the processor and the code structure, so it is named as not done.
- **One power-of-two scale per group** (FIR taps; each biquad's numerator and denominator separately). One scale for a whole section would round a small overall gain to zero and make the result look worse than a real implementation.
- **Stability is decided exactly, not by finding roots.** The Schur-Cohn test runs on the coefficients as whole numbers (BigInt), so a pole exactly on the circle counts as unstable and one just inside does not. An earlier version called a pole within 1e-7 of the circle unstable, and the second review showed wrong verdicts for one long polynomial.
- **It changes the response plot only**, not the sound or the exported code, and the page says so.

## Review by a second agent

A fresh agent that had not seen the work reviewed the finished core and tried
to break it. Its findings were reproduced, given a failing test and then
fixed (`test/hard.test.js`, `test/display.test.js`, `test/e2e/run.mjs`).

The maths:

- **Long Parks-McClellan designs could return nonsense** without saying so. The result is now checked against its own ripple and refused if it does not hold.
- **High-attenuation elliptic filters were wrong** because a number very close to 1 was rounded to 1. The calculation now carries its difference from 1. Ripple is limited to 20 dB and attenuation to 200 dB.
- **The automatic bandstop order was higher than needed.** The pass edges are now moved to where the order is lowest.
- **Very low square, sawtooth and triangle waves took seconds to build.** Above 256 harmonics one period is made with an inverse FFT and read as a table.
- **The averaged spectrum ignored the last part of a signal.** One more block is now placed against the end.

The page:

- **The spectrogram skipped most of a long signal.** Every frame is now computed, and each column shows the loudest of its frames.
- **Very narrow filters were missing from the response plot.** Frequencies are packed around each pole, for the plot, the small drawing and the measured figures.
- **With the delay removed, an IIR filter's plots still showed one forward pass.** They now show both passes.
- **A looping sound kept the old filter, the microphone could stay open after leaving its tab, and empty number boxes produced "NaN" or a false instability message.** All fixed.
- **The browser tests passed with charts left blank or controls disconnected.** They now read the drawings and the sound, and were checked by breaking the page on purpose.

Where SciPy and the lab differ on purpose: SciPy's search for the bandstop
pass edges can stop short, so it sometimes asks for one order more than needed.
In 30,000 random bandstop estimates up to order 24 the lab asked for less in
three, the lowest at about 47 dB of attenuation, and SciPy's own frequency
response shows each of those filters meeting its specification. The lab never
asked for more.

A second fresh agent then reviewed the fixed version. It found:

- **Wrong stability verdicts for one long polynomial**, which is what led to the exact test above.
- **A crash** with the delay removed and the filter run as one polynomial.
- **A freeze** of many seconds when several very low sawtooth parts were added.
- **Parks-McClellan refusing a bandpass it could design**, when the middle band was very narrow.
- **A missing warning** when rounding changed a very narrow filter.
- **A number check in the tests that could not fail** for single values.
- **Page faults:** playback stopped by itself after the length was typed, delay removal was half applied while a setting was invalid, and the delay-free click response was numbered from the wrong end.
- **Controls that could be disconnected without any test noticing.** Each such breakage it made was repeated afterwards and is now caught.

Each defect has a test that was seen to fail before the fix
(`test/second-review.test.js`, `test/e2e/run.mjs`). The fixes from this second
round have not been reviewed by another agent.
