# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. FFT (DFT, radix-2, Bluestein) and windows | done | hand calculation, definition of the DFT, NumPy and SciPy reference values |
| 2. Signals, amplitude spectrum, Welch density, STFT, WAV | done | textbook harmonic sizes, `scipy.signal.chirp` and `welch`, WAV files written by SciPy |
| 3. FIR design: window method, Kaiser estimate, Parks-McClellan | done | `firwin`, `kaiserord`, `remez`, and a direct test of the alternation theorem |
| 4. IIR design (Butterworth, Chebyshev I and II, elliptic), filtering, responses, roots | done | SciPy zeros, poles, gain, response, order estimates, `sosfilt`, `sosfiltfilt`, `group_delay`, `numpy.roots` |
