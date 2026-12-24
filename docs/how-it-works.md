# How DSP lab works

## The idea in one paragraph

Sound is a list of numbers, taken `fs` times a second (the sample rate). A filter makes a new list from the old one using only multiplications, additions and a little memory. The Fourier transform shows which frequencies a list contains. The lab does three things: makes or records a list, runs it through a filter you design, and shows both lists as waves and as frequencies.

## Sampling, in one minute

With `fs` samples a second, the highest frequency you can represent is `fs/2`, the **Nyquist frequency**. Anything higher is not lost: it shows up as a false lower frequency, called an **alias**. At 8000 samples a second, a 5000 Hz sine gives exactly the same samples as a 3000 Hz sine (apart from the sign). This is why a real recorder has a lowpass filter before the converter.

A square wave is a sum of sines that goes on forever. Sampling one naively therefore creates aliases. The lab builds square, sawtooth and triangle waves by adding only the sines below Nyquist (`src/dsp/generate.js`). The "Aliasing" example shows what happens without that care.

## The Fourier transform

The **discrete Fourier transform** asks, for each of N frequencies, how much the signal looks like a rotating complex number at that frequency:

    X[k] = sum over n of x[n] · e^(−2πi·k·n/N)

`dft` in `src/dsp/fft.js` is exactly this formula. It takes N² steps.

The **FFT** (fast Fourier transform) gets the same answer in about N·log2(N) steps. Split the signal into its even and odd samples, transform each half, and combine:

    X[k]       = E[k] + W·O[k]
    X[k + N/2] = E[k] − W·O[k]          W = e^(−2πi·k/N)

One multiplication serves two outputs (this pair is the **butterfly**). Apply the split again to each half until the pieces have length 1. The code does this without recursion: it first reorders the input by reversing the bits of each index, then combines pieces of length 2, 4, 8 and so on. For 4096 samples that is about 25 thousand butterflies instead of 17 million sums.

That only works when N is a power of two. For other lengths, **Bluestein's algorithm** rewrites the transform as a convolution and does the convolution with larger power-of-two FFTs.

## Windows and the spectrum

The transform treats a block as if it repeats forever. If a tone does not fit a whole number of times, there is a jump where the end meets the start, and the tone's energy **leaks** over all frequencies. Multiplying the block by a **window** that fades out at both ends reduces the jump. The price is a wider peak. Hann is the everyday choice; flat top measures heights accurately; rectangular (no window) gives the narrowest peak and the worst leakage.

The lab divides by the sum of the window and doubles the positive frequencies, so that a sine of amplitude 1 reads 0 dB when its frequency falls exactly on one of the transform's frequencies. Halfway between two of them it reads low: 3.9 dB with no window, 1.4 dB with Hann, almost nothing with flat top (this is **scalloping loss**). The lab cuts the signal into half-overlapping blocks and averages their power, which makes noise look smooth.

A **spectrogram** is the same thing done block by block and drawn side by side: time across, frequency up, darker or brighter for louder. Long blocks separate close frequencies; short blocks show when something happened. You cannot have both.

## Filters

A digital filter is:

    y[n] = b0·x[n] + b1·x[n−1] + …  −  a1·y[n−1] − a2·y[n−2] − …

- **FIR** (finite impulse response): only the `b` terms. A click in gives a click response that ends. It is always stable and can delay all frequencies equally.
- **IIR** (infinite impulse response): also feeds its own output back. It reaches a sharp cutoff with far fewer numbers, but delays different frequencies differently, and can be unstable if designed badly.

The **frequency response** is what the filter does to a sine of each frequency: a gain and a phase shift. **Group delay** is how many samples late a small group of nearby frequencies comes out.

**Poles and zeros** are the roots of the two polynomials. A zero on the unit circle removes that frequency completely. A pole near the circle boosts frequencies near it. The filter is stable when every pole is inside the circle.

## FIR by the window method (`src/dsp/fir.js`)

The perfect lowpass has the impulse response `sin(…)/…` (a **sinc**). It is infinitely long and starts before time zero. So: cut out `numtaps` values around its centre, multiply by a window so the cut ends fade out, and scale to gain 1 in the pass band. Highpass, bandpass and bandstop are sums and differences of lowpasses.

More taps give a steeper edge. The window sets how quiet the stop band can be: Hamming about 53 dB, Blackman about 74 dB, and Kaiser has a knob (beta). **Kaiser's formulas** estimate the taps and beta needed for a chosen attenuation and transition width.

The coefficients are symmetric, so the delay is the same at every frequency: `(numtaps − 1)/2` samples.

## FIR by Parks-McClellan (`src/dsp/remez.js`)

The window method is not the best possible filter of its length. Parks-McClellan finds the one whose **largest** error is smallest.

For an odd number of taps, the gain of a symmetric filter is a polynomial in `cos(ω)` (for an even number, the same times `cos(ω/2)`). The **alternation theorem** says the best polynomial is the one whose weighted error reaches the same maximum, alternately above and below the target, at enough points. The **Remez exchange** finds those points:

1. Guess the points.
2. Solve for the error size that alternates on exactly those points.
3. Look for where the error is now largest, and move the points there.
4. Repeat until the largest error equals the solved size.

The result ripples evenly in every band. The **stop weight** trades ripple between bands: weight 10 makes the stop-band ripple ten times smaller than the pass-band ripple.

One practical lesson from building it: evenly spaced first guesses can make the error size so small that rounding error swallows it. The code first solves a filter half as long and stretches that answer to start the long one.

## IIR design (`src/dsp/iir.js`)

Analog filter design is old and well solved, so digital IIR design borrows it.

1. **Prototype.** An analog lowpass with its edge at 1 rad/s.
   - Butterworth: as flat as possible, poles evenly spaced on a half circle.
   - Chebyshev I: ripple in the pass band, steeper edge.
   - Chebyshev II: flat pass band, ripple in the stop band.
   - Elliptic: ripple in both, the steepest for its order. It needs Jacobi elliptic functions (`src/dsp/elliptic.js`).
2. **Move it.** Substitute for `s` to get a highpass, bandpass or bandstop at the wanted frequencies. Band filters double the number of poles.
3. **Bilinear transform.** `s = 2·fs·(z−1)/(z+1)` turns the analog filter into a digital one. Stable stays stable. It squeezes the whole analog frequency axis into 0 … Nyquist, so the edges are **pre-warped** first: design for `2·fs·tan(π·f/fs)` and the edge lands at `f`.
4. **Biquads.** Group poles and zeros into second-order sections. One long polynomial of high order is so sensitive to rounding that the filter can blow up; a chain of small sections is not.

Each section runs as **transposed direct form II**, which needs two memory values.

**Removing the delay.** For an IIR filter the lab can run the signal forwards and then backwards. The two phase shifts cancel and the gain is applied twice, and the plots show exactly that. It cannot be done live because it needs the whole signal, so the exported C code still runs forwards only.

## Rounding the coefficients (`src/dsp/quantise.js`)

A microcontroller may store a coefficient in 32-bit floating point or in 16-bit fixed point. Rounding moves the poles and zeros. The "Coefficients" menu in the filter response section rounds them and draws the new response over the old one. In fixed point here, a group of numbers shares one power-of-two scale, large enough for the biggest of them: the taps of an FIR filter, or the numerator or denominator of one biquad.

Try a Butterworth lowpass at 400 Hz (8000 samples a second), order 10, 16 bits. As biquads it stays stable. Tick "As one polynomial" and it becomes unstable: the same numbers, multiplied out, are far more sensitive.

The stable or unstable verdict is exact for the coefficients shown (`src/dsp/exact.js`): finding the roots of a long polynomial in ordinary arithmetic is too inaccurate to decide it. The sound and the plots of such a filter are still computed in ordinary arithmetic, so near the edge of stability they can drift from what exact arithmetic would give.

This rounds the coefficients only. Real fixed-point arithmetic also rounds every product and can overflow, and the lab does not simulate that.

## Filtering fast (`src/dsp/filter.js`)

An FIR filter of length M costs M multiplications per sample. Multiplying transforms is the same as convolving signals, so long filters are run block by block through the FFT and the overlapping tails are added (**overlap-add**). The tests check that both ways give the same numbers.

## The page

`src/dsp/` knows nothing about the page. `src/pipeline.js` turns the settings into a filter and an output. `src/ui/` draws canvases and uses the Web Audio API to play and record. Nothing is uploaded: there is no server code, and the page's security policy only allows loading its own files.

## Where things live

| File | Job |
|---|---|
| `src/dsp/fft.js`, `windows.js` | DFT, FFT, Bluestein, windows |
| `src/dsp/generate.js`, `spectrum.js`, `wav.js` | test signals, spectrum and spectrogram, WAV files |
| `src/dsp/fir.js`, `remez.js` | the two FIR methods |
| `src/dsp/iir.js`, `elliptic.js`, `complex.js` | IIR design |
| `src/dsp/filter.js`, `response.js`, `roots.js` | running filters, their responses, polynomial roots |
| `src/dsp/quantise.js` | rounding coefficients, stability |
| `src/pipeline.js`, `export.js` | settings to filter; coefficients as C, Python, JSON |
| `src/ui/` | plots, controls, audio, the examples |

## Likely interview questions

**Why is the FFT faster than the DFT?**
It reuses work. The transform of N points is built from two transforms of N/2 points with one complex multiplication per output pair. That gives log2(N) stages of N/2 butterflies each.

**What does the Nyquist theorem say, and what happens if you break it?**
Sample at more than twice the highest frequency present. Otherwise the higher frequencies appear as false lower ones, and no processing afterwards can tell them apart from real ones.

**Why use a window?**
A finite block that does not contain a whole number of periods leaks energy into other frequencies. A window reduces the leakage and widens the main peak.

**Does zero-padding improve frequency resolution?**
No. It gives more points on the same curve. Resolution depends on how long the signal is.

**FIR or IIR: when would you pick each?**
FIR when the wave's shape matters (linear phase) or guaranteed stability matters. IIR when computation or memory is tight, or delay should be low, and some phase distortion is acceptable.

**Why does a symmetric FIR filter have linear phase?**
Pair the coefficients from both ends. Each pair is a cosine times the same delay factor, so the whole response is a real number times one pure delay.

**Why second-order sections?**
The roots of a long polynomial move a lot when its coefficients are rounded, so poles can cross the unit circle. In a biquad each pole pair depends on only two coefficients.

**What does the bilinear transform do, and why pre-warp?**
It maps the left half of the s-plane inside the unit circle, so stability is kept and there is no aliasing. It bends the frequency axis, so the analog edges are moved beforehand to land correctly.

**How do you know your filter is stable?**
All poles are inside the unit circle. The page refuses a design that puts a pole on it, warns when rounding has spoilt the response, and plots the poles.

**Why is there ripple in a Chebyshev or elliptic filter, and why accept it?**
Spreading the error evenly across a band, instead of making it very small in one place, gives a steeper transition for the same order.

**How did you test that the maths is right?**
Against things worked out independently: the DFT definition, textbook values, SciPy on thousands of random designs, the alternation theorem, and the exported C code compiled and run against the lab's own output.

**What changes on a 16-bit fixed-point processor?**
Coefficients are rounded, which moves poles and zeros; biquads limit the damage. The arithmetic is rounded too, so you also have to choose scaling to avoid overflow, and watch for limit cycles (small oscillations that never die). The lab shows the first effect only.

**What would you do next for an embedded target?**
Simulate the fixed-point arithmetic, then run the exported C on the microcontroller and measure its run time. The lab does neither yet.
