// Playing and recording through the Web Audio API.

let context = null;
let volume = null;
let playing = null;

async function ready() {
  if (!context) {
    context = new AudioContext();
    volume = context.createGain();
    volume.connect(context.destination);
  }
  if (context.state === 'suspended') await context.resume();
  return context;
}

let level = 0.4;
export function setVolume(v) {
  level = v;
  if (volume) volume.gain.value = v;
}

export function stop() {
  if (!playing) return;
  const { source, done } = playing;
  playing = null;
  source.onended = null;
  source.stop();
  done();
}

/** Turning looping off lets the sound run to its end. */
export function setLoop(loop) {
  if (playing) playing.source.loop = loop;
}

/** Play samples (at rate fs) with 5 ms fades so they start and end quietly. */
export async function play(samples, fs, { loop = false, done = () => {} } = {}) {
  const ctx = await ready();
  stop();
  const buffer = ctx.createBuffer(1, samples.length, fs);
  const data = buffer.getChannelData(0);
  data.set(samples);
  const fade = Math.min(Math.floor(fs * 0.005), samples.length >> 1);
  for (let i = 0; i < fade; i++) {
    data[i] *= i / fade;
    data[samples.length - 1 - i] *= i / fade;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = loop;
  source.connect(volume);
  volume.gain.value = level;
  source.onended = () => { playing = null; done(); };
  playing = { source, done };
  source.start();
}

/**
 * Start recording from the microphone with the browser's voice processing off,
 * so that what is analysed is what the microphone heard.
 * @returns {Promise<{stop: () => {samples: Float64Array, fs: number}}>}
 */
export async function record({ maxSeconds = 20, onLevel = () => {}, onFull = () => {} } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser only allows recording on https or localhost');
  }
  const ctx = await ready();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const release = () => stream.getTracks().forEach((t) => t.stop());
  try {
    await ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'dsp-recorder');
    const silence = ctx.createGain();
    silence.gain.value = 0; // the node must feed the output to be run
    source.connect(node).connect(silence).connect(ctx.destination);
    const chunks = [];
    const limit = Math.floor(maxSeconds * ctx.sampleRate);
    let count = 0;
    node.port.onmessage = ({ data }) => {
      if (count >= limit) return;
      chunks.push(data);
      count += data.length;
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v));
      onLevel(peak);
      if (count >= limit) onFull();
    };
    return {
      stop() {
        node.port.onmessage = null;
        source.disconnect();
        node.disconnect();
        silence.disconnect();
        release();
        const samples = new Float64Array(Math.min(count, limit));
        let at = 0;
        for (const chunk of chunks) {
          const part = chunk.subarray(0, samples.length - at);
          samples.set(part, at);
          at += part.length;
        }
        return { samples, fs: ctx.sampleRate };
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}

/** Decode a non-WAV file with the browser's own decoder (first channel). */
export async function decodeCompressed(arrayBuffer) {
  const ctx = await ready();
  const audio = await ctx.decodeAudioData(arrayBuffer);
  return { samples: Float64Array.from(audio.getChannelData(0)), fs: audio.sampleRate };
}
