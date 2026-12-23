#!/usr/bin/env python3
"""Compare the JavaScript FFT and filter design with SciPy on random cases.

    python3 tools/crosscheck.py [--seed N] [--scale S]

Prints the worst difference per group and exits non-zero if a limit is passed.
"""
import argparse
import json
import pathlib
import subprocess
import sys
import warnings

import numpy as np
import scipy
from scipy import signal

warnings.filterwarnings("ignore")
HERE = pathlib.Path(__file__).resolve().parent
FAMILY_ORD = dict(butter=signal.buttord, cheby1=signal.cheb1ord,
                  cheby2=signal.cheb2ord, ellip=signal.ellipord)
KINDS = ["lowpass", "highpass", "bandpass", "bandstop"]


def band(rng, kind, fs, margin=0.02, gap=0.05):
    lo, hi = margin, 0.5 - margin
    if kind in ("lowpass", "highpass"):
        return float(rng.uniform(lo, hi) * fs)
    while True:
        a, b = sorted(rng.uniform(lo, hi, 2))
        if b - a > gap:
            return [float(a * fs), float(b * fs)]


def fft_cases(rng, count):
    for _ in range(count):
        n = int(rng.integers(1, 3000))
        x = rng.standard_normal(n) + 1j * rng.standard_normal(n)
        y = np.fft.fft(x)
        yield (dict(kind="fft", re=x.real.tolist(), im=x.imag.tolist()),
               lambda out, y=y: np.max(np.abs(np.array(out["re"]) + 1j * np.array(out["im"]) - y))
               / max(1.0, np.max(np.abs(y))), f"n={n}")


def firwin_cases(rng, count):
    for _ in range(count):
        kind = KINDS[rng.integers(4)]
        n = int(rng.integers(3, 400))
        if kind in ("highpass", "bandstop") and n % 2 == 0:
            n += 1
        fs = float(rng.choice([1000, 8000, 44100, 48000]))
        cut = band(rng, kind, fs)
        win = str(rng.choice(["hamming", "hann", "blackman", "kaiser", "boxcar"]))
        beta = float(rng.uniform(0, 12))
        h = signal.firwin(n, cut, fs=fs, pass_zero=kind in ("lowpass", "bandstop"),
                          window=("kaiser", beta) if win == "kaiser" else win)
        yield (dict(kind="firwin", type=kind, cutoff=cut, fs=fs, numtaps=n, window=win, beta=beta),
               lambda out, h=h: np.max(np.abs(np.array(out["taps"]) - h)) / np.max(np.abs(h)),
               f"{kind} n={n} {win}")


def ripple(h, bands, desired, weight):
    worst = 0.0
    for (a, b), d, w in zip(bands, desired, weight):
        f = np.linspace(a, b, 3000)
        m = (len(h) - 1) / 2
        amp = np.cos(2 * np.pi * np.outer(f, np.arange(len(h)) - m)) @ h
        worst = max(worst, np.max(np.abs(w * (d - amp))))
    return worst


def remez_cases(rng, count):
    """Score: how much larger our worst weighted error is than SciPy's.

    All four shapes, up to the 501-tap limit of the page. Cases where SciPy gives
    up, or where either design is at the limit of double precision, are skipped.
    """
    made = 0
    while made < count:
        kind = KINDS[rng.integers(4)]
        long = rng.random() < 0.2
        n = int(rng.integers(160, 502) if long else rng.integers(8, 160))
        if kind in ("highpass", "bandstop") and n % 2 == 0:
            n += 1
        width = float(rng.uniform(0.008, 0.03) if long else rng.uniform(0.02, 0.1))
        if kind in ("lowpass", "highpass"):
            edge = float(rng.uniform(0.03, 0.42))
            bands = [[0.0, edge], [min(edge + width, 0.47), 0.5]]
            desired = [1, 0] if kind == "lowpass" else [0, 1]
        else:
            a = float(rng.uniform(0.05, 0.18))
            b = float(rng.uniform(a + 2 * width + 0.03, 0.45))
            bands = [[0.0, a], [a + width, b], [b + width, 0.5]]
            desired = [0, 1, 0] if kind == "bandpass" else [1, 0, 1]
        if any(hi - lo < 0.015 for lo, hi in bands):
            continue
        stop = float(rng.choice([1, 2, 10]))
        weight = [1 if d else stop for d in desired]
        try:
            h = signal.remez(n, np.ravel(bands), desired, weight=weight, fs=1.0,
                             grid_density=32, maxiter=200)
        except ValueError:
            continue
        theirs = ripple(h, bands, desired, weight)
        # Below this, both designs are at the limit of double precision.
        if not 1e-7 < theirs < 0.6:
            continue
        made += 1
        yield (dict(kind="remez", numtaps=n, bands=bands, desired=desired, weight=weight, fs=1.0),
               lambda out, a=(bands, desired, weight), t=theirs:
               ripple(np.array(out["taps"]), *a) / t - 1 if out["sound"] else np.inf,
               f"{kind} n={n} bands={np.round(bands, 3).tolist()} w={weight} scipy={theirs:.2e}")


def iir_cases(rng, count):
    while count:
        family = str(rng.choice(list(FAMILY_ORD)))
        kind = KINDS[rng.integers(4)]
        order = int(rng.integers(1, 13))
        fs = float(rng.choice([1000, 8000, 48000]))
        cut = band(rng, kind, fs)
        rp = float(rng.uniform(0.05, 3))
        rs = float(rng.uniform(20, 90) if rng.random() < 0.8 else rng.uniform(90, 200))
        args = dict(butter=(), cheby1=(rp,), cheby2=(rs,), ellip=(rp, rs))[family]
        z, p, k = getattr(signal, family)(order, *args, cut, btype=kind, fs=fs, output="zpk")
        freq = np.linspace(0.001, 0.499, 200) * fs
        _, h = signal.freqz_zpk(z, p, k, worN=freq, fs=fs)
        count -= 1
        yield (dict(kind="iir", family=family, type=kind, cutoff=cut, fs=fs, order=order,
                    rp=rp, rs=rs, freq=freq.tolist()),
               # A pole on the circle counts against us only if SciPy keeps its poles inside.
               lambda out, h=h, inside=bool(np.max(np.abs(p)) < 1 - 1e-12):
               np.inf if inside and out["maxPole"] >= 1 else
               np.max(np.abs(np.array(out["re"]) + 1j * np.array(out["im"]) - h)),
               f"{family} {kind} n={order} fs={fs:.0f} cut={np.round(cut, 1)}")


def order_cases(rng, count, kinds=("lowpass", "highpass", "bandpass")):
    while count:
        family = str(rng.choice(list(FAMILY_ORD)))
        kind = str(rng.choice(list(kinds)))
        fs = 8000.0
        rp = float(rng.uniform(0.05, 3))
        rs = float(rng.uniform(20, 90) if rng.random() < 0.8 else rng.uniform(90, 200))
        pts = np.sort(rng.uniform(0.02, 0.48, 4)) * fs
        if np.min(np.diff(pts)) < 100:
            continue
        wp, ws = dict(lowpass=(pts[1], pts[2]), highpass=(pts[2], pts[1]),
                      bandpass=(pts[1:3], pts[[0, 3]]),
                      bandstop=(pts[[0, 3]], pts[1:3]))[kind]
        wp, ws = np.asarray(wp).tolist(), np.asarray(ws).tolist()
        n, wn = FAMILY_ORD[family](wp, ws, rp, rs, fs=fs)
        count -= 1
        yield (dict(kind="order", family=family, type=kind, passEdge=wp, stopEdge=ws,
                    fs=fs, rp=rp, rs=rs),
               lambda out, n=int(n), wn=np.ravel(wn): np.inf if out["order"] != n else
               np.max(np.abs(np.ravel(out["cutoff"]) - wn)) / fs,
               f"{family} {kind} rp={rp:.2f} rs={rs:.1f} scipy order {n}")


def meets(spec, order, cutoff):
    """Build the filter with SciPy and measure it against the specification."""
    args = dict(butter=(), cheby1=(spec["rp"],), cheby2=(spec["rs"],), ellip=(spec["rp"], spec["rs"]))
    fs, wp, ws = spec["fs"], spec["passEdge"], spec["stopEdge"]
    sos = getattr(signal, spec["family"])(order, *args[spec["family"]], cutoff,
                                          btype="bandstop", fs=fs, output="sos")
    passed = np.concatenate([np.linspace(0, wp[0], 20000), np.linspace(wp[1], fs / 2, 20000)])
    loss = -20 * np.log10(np.abs(signal.sosfreqz(sos, passed, fs=fs)[1]).min())
    stopped = np.linspace(ws[0], ws[1], 20000)
    down = -20 * np.log10(np.abs(signal.sosfreqz(sos, stopped, fs=fs)[1]).max())
    return loss <= spec["rp"] + 1e-6 and down >= spec["rs"] - 1e-3


def bandstop_order_cases(rng, count):
    """As order_cases, but SciPy's bandstop edge search can stop short and ask for
    a higher order than needed. A lower order from us passes if it really does
    meet the specification."""
    for spec, score, label in order_cases(rng, count, kinds=("bandstop",)):
        theirs = int(label.rsplit(" ", 1)[1])

        def judge(out, spec=spec, score=score, theirs=theirs):
            if out["order"] == theirs:
                return score(out)
            return 0.0 if out["order"] < theirs and meets(spec, out["order"], out["cutoff"]) else np.inf

        yield spec, judge, label


# name: (generator, number of cases, largest difference accepted, what it means)
GROUPS = {
    "fft": (fft_cases, 300, 1e-11, "max error / largest bin"),
    "firwin": (firwin_cases, 600, 1e-10, "max tap error / largest tap"),
    "remez": (remez_cases, 300, 0.01, "extra ripple over SciPy (fraction)"),
    "iir": (iir_cases, 1500, 1e-6, "max |H - H_scipy|"),
    "order": (order_cases, 600, 1e-8, "cutoff error / fs, inf if order differs"),
    # SciPy's bandstop edge search stops early, so its cutoffs are only good to this.
    "bandstop order": (bandstop_order_cases, 400, 1e-4, "cutoff error / fs, inf if order differs"),
}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--scale", type=float, default=1.0)
    ap.add_argument("--show", type=int, default=3, help="failures to print per group")
    opts = ap.parse_args()
    print(f"numpy {np.__version__}, scipy {scipy.__version__}, seed {opts.seed}")
    failed = False
    for name, (make, count, limit, meaning) in GROUPS.items():
        rng = np.random.default_rng([opts.seed, len(name)])
        cases = list(make(rng, max(1, int(count * opts.scale))))
        done = subprocess.run(["node", str(HERE / "crosscheck_run.mjs")], check=True, text=True,
                              input=json.dumps([c[0] for c in cases]), capture_output=True)
        scores = []
        for (case, score, label), out in zip(cases, json.loads(done.stdout)):
            value = np.inf if "error" in out else float(score(out))
            if not np.isfinite(value) and not np.isinf(value):
                value = np.inf
            scores.append((value, label + (f" [{out['error']}]" if "error" in out else "")))
        over = [s for s in scores if s[0] > limit]
        worst = max(s[0] for s in scores)
        print(f"{name:14s} {len(scores):5d} cases  worst {worst:9.2e}  limit {limit:.0e}  "
              f"over limit {len(over):3d}   ({meaning})")
        for value, label in sorted(over, reverse=True)[:opts.show]:
            print(f"          {value:9.2e}  {label}")
        failed |= bool(over)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
