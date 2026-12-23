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


def fir_cases():
    firwin = []
    kinds = {"lowpass": True, "highpass": False, "bandpass": False, "bandstop": True}
    for kind, cutoff in [("lowpass", 1000.0), ("highpass", 1500.0),
                         ("bandpass", [500.0, 1200.0]), ("bandstop", [900.0, 2100.0])]:
        for window, beta in [("hamming", None), ("hann", None), ("blackman", None), ("kaiser", 6.0)]:
            for n in [11, 51, 101] + ([64] if kind in ("lowpass", "bandpass") else []):
                h = signal.firwin(n, cutoff, fs=8000, pass_zero=kinds[kind],
                                  window=window if beta is None else (window, beta))
                firwin.append(dict(type=kind, cutoff=cutoff, fs=8000, numtaps=n, window=window,
                                   beta=beta, taps=h.tolist()))
    kaiser = []
    for att in [15.0, 30.0, 45.0, 60.0, 90.0]:
        for width in [50.0, 200.0, 1000.0]:
            n, beta = signal.kaiserord(att, width / 4000)
            kaiser.append(dict(attenuation=att, width=width, fs=8000, numtaps=int(n), beta=float(beta)))
    remez = []
    for n, bands, desired, weight in [
        (21, [0, 1000, 1500, 4000], [1, 0], [1, 1]),
        (55, [0, 1000, 1300, 4000], [1, 0], [1, 10]),
        (101, [0, 800, 1000, 4000], [1, 0], [1, 1]),
        (32, [0, 900, 1400, 4000], [1, 0], [1, 1]),
        (41, [0, 1500, 2000, 4000], [0, 1], [5, 1]),
        (73, [0, 400, 700, 1600, 1900, 4000], [0, 1, 0], [10, 1, 10]),
        (64, [0, 500, 800, 1600, 1900, 4000], [0, 1, 0], [1, 1, 1]),
        (75, [0, 900, 1100, 1900, 2100, 4000], [1, 0, 1], [1, 5, 1]),
        (201, [0, 990, 1090, 4000], [1, 0], [1, 1]),
    ]:
        h = signal.remez(n, bands, desired, weight=weight, fs=8000, maxiter=100, grid_density=32)
        remez.append(dict(numtaps=n, bands=np.reshape(bands, (-1, 2)).tolist(), desired=desired,
                          weight=weight, fs=8000, taps=h.tolist()))
    return dict(firwin=firwin, kaiser=kaiser, remez=remez)


def cplx(values):
    return [[float(v.real), float(v.imag)] for v in np.asarray(values, dtype=complex)]


def iir_cases():
    designs = []
    fs = 8000
    bands = dict(lowpass=1000.0, highpass=1500.0, bandpass=[500.0, 1200.0], bandstop=[900.0, 2100.0])
    for family in ["butter", "cheby1", "cheby2", "ellip"]:
        for kind, edge in bands.items():
            for order in [1, 2, 3, 4, 5, 8, 11]:
                args = dict(butter=(), cheby1=(1.0,), cheby2=(40.0,), ellip=(0.5, 60.0))[family]
                f = getattr(signal, family)
                z, p, k = f(order, *args, edge, btype=kind, fs=fs, output="zpk")
                sos = signal.zpk2sos(z, p, k)
                w = np.linspace(1, 3999, 41)
                _, h = signal.freqz_zpk(z, p, k, worN=w, fs=fs)
                designs.append(dict(family=family, type=kind, cutoff=edge, fs=fs, order=order,
                                    rp=dict(cheby1=1.0, ellip=0.5).get(family),
                                    rs=dict(cheby2=40.0, ellip=60.0).get(family),
                                    z=cplx(z), p=cplx(p), k=float(k), sections=len(sos),
                                    freq=w.tolist(), h=cplx(h)))
    orders = []
    for name, f in [("butter", signal.buttord), ("cheby1", signal.cheb1ord),
                    ("cheby2", signal.cheb2ord), ("ellip", signal.ellipord)]:
        for kind, wp, ws in [("lowpass", 1000, 1500), ("lowpass", 300, 350), ("highpass", 1500, 1000),
                             ("bandpass", [800, 1600], [500, 2200])]:
            for rp, rs in [(1.0, 40.0), (0.1, 70.0)]:
                n, wn = f(wp, ws, rp, rs, fs=fs)
                orders.append(dict(family=name, type=kind, passEdge=wp, stopEdge=ws, rp=rp, rs=rs,
                                   fs=fs, order=int(n), cutoff=np.asarray(wn).tolist()))
    return dict(designs=designs, orders=orders)


def filter_cases():
    rng = np.random.default_rng(4)
    x = rng.standard_normal(500)
    out = []
    for name, sos in [("ellip", signal.ellip(5, 0.5, 60, 1000, fs=8000, output="sos")),
                      ("butter-bp", signal.butter(4, [500, 1200], "bandpass", fs=8000, output="sos")),
                      ("butter-1", signal.butter(1, 700, fs=8000, output="sos"))]:
        _, gd = signal.group_delay(signal.sos2tf(sos), w=np.array([100.0, 500, 900, 2000]), fs=8000)
        out.append(dict(name=name, sos=sos.tolist(), x=x.tolist(),
                        y=signal.sosfilt(sos, x).tolist(),
                        zeroPhase=signal.sosfiltfilt(sos, x).tolist(),
                        gdFreq=[100, 500, 900, 2000], gd=gd.tolist()))
    h = signal.firwin(101, 1000, fs=8000)
    long = rng.standard_normal(3000)
    return dict(sos=out, fir=dict(h=h.tolist(), x=long.tolist(),
                                  y=signal.lfilter(h, 1, long).tolist()))


def root_cases():
    out = []
    for name, c in [("quadratic", [1, -3, 2]), ("complex", [1, 0, 1]),
                    ("firwin", signal.firwin(31, 0.3).tolist()),
                    ("remez", signal.remez(40, [0, 0.2, 0.28, 0.5], [1, 0]).tolist())]:
        out.append(dict(name=name, coefficients=list(map(float, c)), roots=cplx(np.roots(c))))
    return dict(cases=out)


SECTIONS = {
    "fft": lambda: dict(fft=fft_cases(), windows=window_cases()),
    "spectrum": spectrum_cases,
    "wav": wav_cases,
    "fir": fir_cases,
    "iir": iir_cases,
    "filter": filter_cases,
    "roots": root_cases,
}

if __name__ == "__main__":
    for name, make in SECTIONS.items():
        save(name, make())
