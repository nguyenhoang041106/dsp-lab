import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toC, toJson, toPython } from '../src/export.js';
import { applyFilter, defaultFilter, designFilter } from '../src/pipeline.js';
import { close, rng } from './helpers.js';

const fs = 8000;
const has = (cmd) => !spawnSync(cmd, ['--version']).error;
const designs = {
  fir: designFilter({ ...defaultFilter(), method: 'firwin', numtaps: 63 }, fs),
  iir: designFilter({ ...defaultFilter(), method: 'iir', family: 'ellip', order: 5 }, fs),
  band: designFilter({ ...defaultFilter(), method: 'iir', type: 'bandpass', order: 4 }, fs),
};
const r = rng(12);
const input = Array.from({ length: 400 }, () => r() - 0.5);

test('the exported C compiles without warnings and filters like the page does',
  { skip: !has('gcc') && 'gcc is not installed' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsp-c-'));
    try {
      for (const [name, filter] of Object.entries(designs)) {
        const main = `#include <stdio.h>\n${toC(filter, fs)}\nint main(void) {\n  float v;\n`
          + '  dsp_filter_reset();\n  while (scanf("%f", &v) == 1) printf("%.9g\\n", dsp_filter_step(v));\n  return 0;\n}\n';
        writeFileSync(join(dir, `${name}.c`), main);
        execFileSync('gcc', ['-std=c99', '-Wall', '-Wextra', '-Werror', '-O2', '-o', join(dir, name), join(dir, `${name}.c`), '-lm']);
        const out = execFileSync(join(dir, name), { input: input.join('\n') }).toString().trim().split('\n').map(Number);
        close(out, applyFilter(filter, input), 1e-5, name); // float against double
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test('the exported Python filters like the page does',
  { skip: spawnSync('python3', ['-c', 'import scipy']).status !== 0 && 'SciPy is not installed' }, () => {
    for (const [name, filter] of Object.entries(designs)) {
      const script = `${toPython(filter, fs)}\nimport sys, json\nprint(json.dumps(apply(json.load(sys.stdin)).tolist()))\n`;
      const out = JSON.parse(execFileSync('python3', ['-I', '-c', script], { input: JSON.stringify(input) }).toString());
      close(out, applyFilter(filter, input), 1e-9, name);
    }
  });

test('the exported JSON holds the coefficients and the sample rate', () => {
  const fir = JSON.parse(toJson(designs.fir, fs));
  assert.equal(fir.sampleRate, fs);
  assert.equal(fir.taps.length, 63);
  const iir = JSON.parse(toJson(designs.iir, fs));
  assert.equal(iir.sos.length, 3);
});
