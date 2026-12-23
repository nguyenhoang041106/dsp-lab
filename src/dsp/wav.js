// Reading and writing WAV files: a RIFF container holding a "fmt " chunk that
// describes the samples and a "data" chunk that holds them, channel by channel
// in turn. All numbers are little-endian.

const tag = (view, at) =>
  String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));

/** @returns {{sampleRate: number, channels: Float64Array[]}} samples in -1 … 1 */
export function decodeWav(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let format, data;
  for (let at = 12; at + 8 <= view.byteLength;) {
    const id = tag(view, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= view.byteLength) {
      let code = view.getUint16(body, true);
      // "Extensible" files keep the real format code further in.
      if (code === 0xfffe && size >= 40 && body + 26 <= view.byteLength) {
        code = view.getUint16(body + 24, true);
      }
      format = {
        code,
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      data = { start: body, size: Math.min(size, view.byteLength - body) };
    }
    at = body + size + (size % 2); // chunks are padded to even length
  }
  if (!format || !data) throw new Error('Damaged WAV file: missing format or data');
  const { code, channels, rate, bits } = format;
  const readers = {
    '1:8': (p) => (view.getUint8(p) - 128) / 128,
    '1:16': (p) => view.getInt16(p, true) / 32768,
    '1:24': (p) => ((view.getUint16(p, true) | (view.getInt8(p + 2) << 16))) / 8388608,
    '1:32': (p) => view.getInt32(p, true) / 2147483648,
    '3:32': (p) => view.getFloat32(p, true),
    '3:64': (p) => view.getFloat64(p, true),
  };
  const read = readers[`${code}:${bits}`];
  if (!read || channels < 1 || channels > 32 || !(rate > 0)) {
    throw new Error(`Unsupported WAV format (code ${code}, ${bits} bits, ${channels} channels)`);
  }
  const step = bits / 8;
  const frames = Math.floor(data.size / (step * channels));
  const out = Array.from({ length: channels }, () => new Float64Array(frames));
  for (let n = 0; n < frames; n++) {
    for (let c = 0; c < channels; c++) {
      const v = read(data.start + (n * channels + c) * step);
      out[c][n] = Number.isFinite(v) ? v : 0;
    }
  }
  return { sampleRate: rate, channels: out };
}

/** Write one channel as 16-bit PCM (default) or 32-bit float. */
export function encodeWav(samples, sampleRate, { format = 'int16' } = {}) {
  const float = format === 'float32';
  const step = float ? 4 : 2;
  const size = samples.length * step;
  const view = new DataView(new ArrayBuffer(44 + size));
  const text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + size, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, float ? 3 : 1, true);
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * step, true);
  view.setUint16(32, step, true);
  view.setUint16(34, step * 8, true);
  text(36, 'data');
  view.setUint32(40, size, true);
  for (let n = 0; n < samples.length; n++) {
    const v = samples[n] || 0;
    if (float) view.setFloat32(44 + n * step, v, true);
    else view.setInt16(44 + n * step, Math.max(-32768, Math.min(32767, Math.round(v * 32768))), true);
  }
  return view.buffer;
}
