# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. FFT (DFT, radix-2, Bluestein) and windows | done | hand calculation, definition of the DFT, NumPy and SciPy reference values |
| 2. Signals, amplitude spectrum, Welch density, STFT, WAV | done | textbook harmonic sizes, `scipy.signal.chirp` and `welch`, WAV files written by SciPy |
| 3. FIR design: window method, Kaiser estimate, Parks-McClellan | done | `firwin`, `kaiserord`, `remez`, and a direct test of the alternation theorem |
| 4. IIR design (Butterworth, Chebyshev I and II, elliptic), filtering, responses, roots | done | SciPy zeros, poles, gain, response, order estimates, `sosfilt`, `sosfiltfilt`, `group_delay`, `numpy.roots` |
| 5. Browser app: plots, designer, playback, record, file, export | done | looked at in Chrome at 1360 and 390 px; automated checks are milestone 6 |
| 6. Browser tests at desktop and phone widths: every example, sound output, fake microphone, files | done | `npm run e2e`, 13 tests and the screenshots; the sound test was checked by breaking playback on purpose |
| 7. README, how-it-works with interview questions, verification notes, workflows | done | cross-check rerun on seeds 1 to 5, all within limits; workflows first run after the push (row 11) |
| 8. Improvement: rounded coefficients (float32, fixed point) and direct form | done | unit and browser tests; stability and pole radius later compared with mpmath (`tools/stability.py`) |
| 9. Review by a fresh agent, and fixes: maths and page (listed in docs/decisions.md) | done | each defect reproduced by a failing test first; browser tests checked by breaking the page on purpose |
| 10. Second review by a fresh agent, and fixes (listed in docs/decisions.md) | done | failing test first for each; `tools/stability.py` seeds 1 to 8; the review's deliberate breakages repeated and caught |
| 11. Push, tests on GitHub, publish the page | done | tests workflow passed; live page opened at desktop and 375 px widths |
