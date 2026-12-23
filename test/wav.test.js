import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeWav, encodeWav } from '../src/dsp/wav.js';
import { close, fixture } from './helpers.js';

test('decodes WAV files written by SciPy', () => {
  for (const c of fixture('wav').wav) {
    const bytes = Uint8Array.from(Buffer.from(c.base64, 'base64'));
    const out = decodeWav(bytes.buffer);
    assert.equal(out.sampleRate, c.rate, c.name);
    assert.equal(out.channels.length, 2, c.name);
    out.channels.forEach((ch, i) => close(ch, c.channels[i], 1e-9, `${c.name} ch${i}`));
  }
});

test('what is encoded can be decoded again', () => {
  const x = [0, 0.5, -0.5, 1, -1, 0.123456];
  const pcm = decodeWav(encodeWav(x, 8000));
  assert.equal(pcm.sampleRate, 8000);
  close(pcm.channels[0], x, 1 / 32768, '16-bit');
  const float = decodeWav(encodeWav(x, 48000, { format: 'float32' }));
  close(float.channels[0], x, 1e-7, 'float');
});

test('values beyond full scale are clipped, not wrapped', () => {
  const out = decodeWav(encodeWav([2, -2], 8000)).channels[0];
  assert.ok(out[0] > 0.999 && out[1] === -1, `${out}`);
});

test('rubbish and truncated files are rejected with a message', () => {
  assert.throws(() => decodeWav(new Uint8Array([1, 2, 3, 4]).buffer), /not a WAV/i);
  const good = new Uint8Array(encodeWav([0.1, 0.2, 0.3], 8000));
  assert.throws(() => decodeWav(good.slice(0, 30).buffer), /WAV/i);
});

test('24-bit samples are read with their sign (hand-built file)', () => {
  // 0x400000 is +half scale, 0xC00000 is -half scale, stored low byte first.
  const bytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 42, 0, 0, 0, 0x57, 0x41, 0x56, 0x45,
    0x66, 0x6d, 0x74, 0x20, 16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0xc0, 0x5d, 0, 0, 3, 0, 24, 0,
    0x64, 0x61, 0x74, 0x61, 6, 0, 0, 0, 0, 0, 0x40, 0, 0, 0xc0,
  ]);
  close(decodeWav(bytes.buffer).channels[0], [0.5, -0.5], 1e-12);
});
