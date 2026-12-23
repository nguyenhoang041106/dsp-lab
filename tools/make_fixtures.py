#!/usr/bin/env python3
"""Write reference values from NumPy/SciPy to test/fixtures/*.json.

The JavaScript tests compare against these files, so `npm test` needs no Python.
Run again with `npm run fixtures` after adding a case.
"""
import base64
import io
import json
import pathlib

import numpy as np
import scipy
from scipy import signal
from scipy.io import wavfile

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


def spectrum_cases():
    rng = np.random.default_rng(2)
    welch = []
    for n, seg, overlap, win in [(1000, 256, 128, "hann"), (4096, 512, 384, "hamming"),
                                 (777, 100, 0, "blackman")]:
        x = rng.standard_normal(n)
        f, p = signal.welch(x, fs=8000, window=win, nperseg=seg, noverlap=overlap,
                            detrend=False, scaling="density")
        welch.append(dict(x=x.tolist(), fs=8000, segment=seg, overlap=overlap,
                          window=win, freq=f.tolist(), psd=p.tolist()))
    t = np.arange(400) / 1000
    chirps = [dict(method=m, f0=10, f1=200, duration=0.4, fs=1000,
                   values=signal.chirp(t, 10, 0.4, 200, method=m, phi=-90).tolist())
              for m in ["linear", "logarithmic"]]
    return dict(welch=welch, chirps=chirps)


def wav_cases():
    rng = np.random.default_rng(3)
    x = np.clip(rng.standard_normal((50, 2)) * 0.3, -1, 1)
    cases = []
    for name, data in [("int16", (x * 32767).astype(np.int16)),
                       ("int32", (x * 2147483647).astype(np.int32)),
                       ("uint8", (x * 127 + 128).astype(np.uint8)),
                       ("float32", x.astype(np.float32))]:
        buf = io.BytesIO()
        wavfile.write(buf, 22050, data)
        if name == "uint8":
            values = (data.astype(float) - 128) / 128
        elif name == "float32":
            values = data.astype(float)
        else:
            values = data.astype(float) / (np.iinfo(data.dtype).max + 1)
        cases.append(dict(name=name, rate=22050, base64=base64.b64encode(buf.getvalue()).decode(),
                          channels=[values[:, 0].tolist(), values[:, 1].tolist()]))
    return dict(wav=cases)


SECTIONS = {
    "fft": lambda: dict(fft=fft_cases(), windows=window_cases()),
    "spectrum": spectrum_cases,
    "wav": wav_cases,
}

if __name__ == "__main__":
    for name, make in SECTIONS.items():
        save(name, make())
