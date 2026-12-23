#!/usr/bin/env python3
"""Write reference values from NumPy/SciPy to test/fixtures/*.json.

The JavaScript tests compare against these files, so `npm test` needs no Python.
Run again with `npm run fixtures` after adding a case.
"""
import json
import pathlib

import numpy as np
import scipy
from scipy import signal

OUT = pathlib.Path(__file__).resolve().parent.parent / "test" / "fixtures"


def save(name, data):
    data["_generator"] = f"numpy {np.__version__}, scipy {scipy.__version__}"
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.json").write_text(json.dumps(data) + "\n")
    print(f"wrote test/fixtures/{name}.json")


def fft_cases():
    rng = np.random.default_rng(1)
    cases = []
    for n in [1, 2, 3, 4, 5, 8, 12, 17, 64, 100, 127, 128, 360]:
        x = rng.standard_normal(n) + 1j * rng.standard_normal(n)
        y = np.fft.fft(x)
        cases.append(dict(n=n, re=x.real.tolist(), im=x.imag.tolist(),
                          outRe=y.real.tolist(), outIm=y.imag.tolist()))
    return cases


def window_cases():
    names = ["boxcar", "hann", "hamming", "blackman", "blackmanharris",
             "flattop", "triang", ("kaiser", 0.0), ("kaiser", 5.0), ("kaiser", 8.6)]
    cases = []
    for name in names:
        for n in [1, 2, 9, 16, 33]:
            for sym in [True, False]:
                w = signal.get_window(name, n, fftbins=not sym)
                key = name if isinstance(name, str) else name[0]
                beta = None if isinstance(name, str) else name[1]
                cases.append(dict(name=key, beta=beta, n=n, symmetric=sym, values=w.tolist()))
    return cases


SECTIONS = {
    "fft": lambda: dict(fft=fft_cases(), windows=window_cases()),
}

if __name__ == "__main__":
    for name, make in SECTIONS.items():
        save(name, make())
