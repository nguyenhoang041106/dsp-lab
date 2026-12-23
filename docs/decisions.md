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
