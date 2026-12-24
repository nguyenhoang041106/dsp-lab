// The designed filter as text for use elsewhere.

const num = (v) => (Object.is(v, -0) ? '0' : String(v));
/** A C float literal: nine significant digits are enough to round-trip a float. */
const cfloat = (v) => {
  const s = Number(v.toPrecision(9)).toString();
  return `${/[.e]/.test(s) ? s : `${s}.0`}f`;
};

export function toJson(filter, fs) {
  const data = { description: filter.label, sampleRate: fs };
  if (filter.kind === 'fir') data.taps = Array.from(filter.taps);
  else data.sos = filter.sos;
  if (filter.zeroPhase) data.runForwardsThenBackwards = true;
  return JSON.stringify(data, null, 2);
}

export function toPython(filter, fs) {
  const head = `# ${filter.label}, sample rate ${fs} Hz\nimport numpy as np\nfrom scipy import signal\n\n`;
  if (filter.kind === 'fir') {
    return `${head}taps = np.array([\n${Array.from(filter.taps, (v) => `    ${num(v)},`).join('\n')}\n])\n\n`
      + 'def apply(x):\n    return signal.lfilter(taps, 1.0, x)\n';
  }
  const rows = filter.sos.map((s) => `    [${s.map(num).join(', ')}],`).join('\n');
  return `${head}# each row: b0, b1, b2, 1, a1, a2\nsos = np.array([\n${rows}\n])\n\n`
    + `def apply(x):\n    return signal.${filter.zeroPhase ? 'sosfiltfilt' : 'sosfilt'}(sos, x)\n`;
}

export function toC(filter, fs) {
  const head = `/* ${filter.label}, sample rate ${fs} Hz.\n`
    + ' * Call dsp_filter_reset() once, then dsp_filter_step() for every sample.'
    + (filter.zeroPhase ? '\n * This code runs forwards only: removing the delay needs the whole recording. */\n' : ' */\n');
  if (filter.kind === 'fir') {
    const n = filter.taps.length;
    return `${head}#define DSP_TAPS ${n}
static const float dsp_taps[DSP_TAPS] = {
${Array.from(filter.taps, (v) => `    ${cfloat(v)},`).join('\n')}
};
static float dsp_history[DSP_TAPS];
static int dsp_newest;

static void dsp_filter_reset(void) {
    for (int i = 0; i < DSP_TAPS; i++) dsp_history[i] = 0.0f;
    dsp_newest = 0;
}

/* The history is a ring: dsp_newest moves instead of the samples. */
static float dsp_filter_step(float x) {
    float y = 0.0f;
    int at;
    dsp_newest = (dsp_newest + 1) % DSP_TAPS;
    dsp_history[dsp_newest] = x;
    at = dsp_newest;
    for (int k = 0; k < DSP_TAPS; k++) {
        y += dsp_taps[k] * dsp_history[at];
        at = (at == 0) ? DSP_TAPS - 1 : at - 1;
    }
    return y;
}
`;
  }
  const rows = filter.sos
    .map(([b0, b1, b2, , a1, a2]) => `    {${[b0, b1, b2, a1, a2].map(cfloat).join(', ')}},`)
    .join('\n');
  return `${head}/* Single precision. Very sharp or very low-frequency IIR filters may need double. */
#define DSP_SECTIONS ${filter.sos.length}
static const float dsp_sos[DSP_SECTIONS][5] = {  /* b0, b1, b2, a1, a2 */
${rows}
};
static float dsp_state[DSP_SECTIONS][2];

static void dsp_filter_reset(void) {
    for (int i = 0; i < DSP_SECTIONS; i++) dsp_state[i][0] = dsp_state[i][1] = 0.0f;
}

/* Biquads in transposed direct form II. */
static float dsp_filter_step(float x) {
    for (int i = 0; i < DSP_SECTIONS; i++) {
        const float *c = dsp_sos[i];
        float y = c[0] * x + dsp_state[i][0];
        dsp_state[i][0] = c[1] * x - c[3] * y + dsp_state[i][1];
        dsp_state[i][1] = c[2] * x - c[4] * y;
        x = y;
    }
    return x;
}
`;
}
