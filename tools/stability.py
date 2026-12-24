#!/usr/bin/env python3
"""Check the stability test and pole radius of src/dsp/exact.js against
mpmath.polyroots at high precision, on the denominators of filters written as one
polynomial (full precision and rounded), where ordinary root finders fail.

    python3 tools/stability.py [--cases 150] [--seed 1]     (needs mpmath)
"""
import argparse
import json
import pathlib
import random
import subprocess
import sys

import mpmath as mp

ROOT = pathlib.Path(__file__).resolve().parent.parent
RUN = """
import { designIir } from './src/dsp/iir.js';
import { directForm, quantiseFilter, isStable, poleRadius } from './src/dsp/quantise.js';
let text = '';
process.stdin.on('data', (d) => { text += d; });
process.stdin.on('end', () => {
  console.log(JSON.stringify(JSON.parse(text).map((c) => {
    let filter = { direct: directForm(designIir(c.spec).sos) };
    if (c.bits) filter = quantiseFilter(filter, c.bits);
    return { a: Array.from(filter.direct.a), stable: isStable(filter), radius: poleRadius(filter) };
  })));
});
"""


def cases(rng, count):
    fixed = [
        dict(spec=dict(family="cheby2", type="highpass", cutoff=400, fs=44100, order=6, rs=40), bits=16),
        dict(spec=dict(family="butter", type="lowpass", cutoff=100, fs=8000, order=12), bits=None),
    ]
    for _ in range(count):
        kind = rng.choice(["lowpass", "highpass", "bandpass", "bandstop"])
        fs = rng.choice([8000, 44100])
        low = rng.uniform(0.005, 0.2) * fs
        cutoff = [low, low + rng.uniform(0.005, 0.2) * fs] if kind.startswith("band") else low
        order = rng.randint(2, 6 if kind.startswith("band") else 12)
        fixed.append(dict(spec=dict(family=rng.choice(["butter", "cheby1", "cheby2", "ellip"]), type=kind,
                                    cutoff=cutoff, fs=fs, order=order, rp=0.5, rs=40),
                          bits=rng.choice([None, "float32", 24, 16, 12])))
    return fixed


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cases", type=int, default=150)
    parser.add_argument("--seed", type=int, default=1)
    opts = parser.parse_args()
    todo = cases(random.Random(opts.seed), opts.cases)
    done = subprocess.run(["node", "--input-type=module", "-e", RUN], cwd=ROOT, input=json.dumps(todo),
                          capture_output=True, text=True, check=True)
    mp.mp.dps = 120
    wrong, worst, compared, unstable, skipped = [], 0.0, 0, 0, 0
    for case, got in zip(todo, json.loads(done.stdout)):
        a = [mp.mpf(v) for v in got["a"]]  # exact: every double is a binary fraction
        while len(a) > 1 and a[-1] == 0:
            a.pop()  # roots at the origin
        roots = None
        for steps, extra in ((500, 600), (5000, 2000)):  # repeated roots converge slowly
            try:
                roots = mp.polyroots(a, maxsteps=steps, extraprec=extra)
                break
            except mp.libmp.libhyper.NoConvergence:
                pass
        if roots is None:
            skipped += 1
            continue
        radius = max(abs(r) for r in roots)
        compared += 1
        unstable += radius >= 1
        on_circle = abs(radius - 1) <= mp.mpf("1e-30")
        if got["stable"] != (radius < 1 and not on_circle):
            wrong.append((case, float(radius), got["stable"]))
        worst = max(worst, float(abs(radius - got["radius"])))
    print(f"{compared} polynomials ({unstable} unstable): {len(wrong)} wrong verdicts, "
          f"largest radius difference {worst:.1e}, {skipped} not solved by mpmath")
    for case, radius, stable in wrong[:5]:
        print("  ", case, "radius", radius, "said stable" if stable else "said unstable")
    sys.exit(1 if wrong or worst > 1e-5 else 0)


if __name__ == "__main__":
    main()
