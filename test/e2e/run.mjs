// Checks the page in a real Chrome: `npm run e2e`. Set CHROME_PATH to use a
// particular browser; SCREENSHOTS=1 also refreshes docs/images.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from '../../tools/serve.mjs';
import { decodeWav, encodeWav } from '../../src/dsp/wav.js';
import { tone } from '../../src/dsp/generate.js';

const out = fileURLToPath(new URL('./out/', import.meta.url));
const images = fileURLToPath(new URL('../../docs/images/', import.meta.url));
mkdirSync(out, { recursive: true });

// A known tone for the fake microphone, and another to open as a file.
const micFile = `${out}mic.wav`;
writeFileSync(micFile, Buffer.from(encodeWav(tone('sine', { freq: 1234, amp: 0.5, fs: 48000, length: 48000 * 8 }), 48000)));
const toneFile = `${out}tone700.wav`;
writeFileSync(toneFile, Buffer.from(encodeWav(tone('sine', { freq: 700, amp: 0.5, fs: 22050, length: 22050 }), 22050)));

// Listen to whatever the page sends to the speakers.
const TAP = () => {
  const connect = AudioNode.prototype.connect;
  window.taps = [];
  AudioNode.prototype.connect = function (destination, ...rest) {
    if (destination instanceof AudioDestinationNode && this.gain?.value > 0) {
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 8192;
      analyser.smoothingTimeConstant = 0;
      connect.call(this, analyser);
      window.taps.push(analyser);
    }
    return connect.call(this, destination, ...rest);
  };
};

let server, browser, url;
before(async () => {
  server = await serve(0);
  url = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${micFile}`, '--autoplay-policy=no-user-gesture-required',
    ],
  });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(options = {}, hash = '') {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, ...options });
  await context.addInitScript(TAP);
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(url + hash);
  await page.waitForFunction(() => document.getElementById('filterSummary').textContent !== '');
  return { page, context, problems };
}

const text = (page, id) => page.locator(`#${id}`).textContent();
/** Let the 150 ms debounce and the redraw finish. */
const settle = (page) => page.waitForTimeout(400);
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Rows of the "strongest tones" table as numbers. */
const peaks = (page) => page.$$eval('#peaks tbody tr', (rows) =>
  rows.map((r) => [...r.cells].map((c) => Number(c.textContent))));

/** True when the canvas has something drawn on it beyond one flat colour. */
const painted = (page, selector) => page.$eval(selector, (canvas) => {
  // Read a copy: reading the page's own canvas over and over makes Chrome warn.
  const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const data = ctx.getImageData(0, 0, copy.width, copy.height).data;
  const seen = new Set();
  for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
  return seen.size > 3;
});

const PRESETS = ['tones', 'hum', 'noise', 'chirp', 'sharp', 'delay', 'clicks', 'alias'];

for (const [size, viewport] of [['desktop', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  describe(size, () => {
    test('every example draws all plots, without errors or sideways scrolling', async () => {
      const { page, context, problems } = await open({ viewport });
      for (const id of PRESETS) {
        await page.selectOption('#preset', id);
        await settle(page);
        for (const chart of ['wave', 'spectrum', 'gramIn', 'gramOut', 'response', 'polezero']) {
          if (id === 'alias' && (chart === 'response' || chart === 'polezero')) continue; // no filter
          assert.ok(await painted(page, `#${chart} canvas`), `${id}: ${chart} is blank`);
        }
        assert.equal(await text(page, 'filterError'), '', id);
        assert.ok((await overflow(page)) <= 0, `${id}: page scrolls sideways by ${await overflow(page)} px`);
      }
      assert.deepEqual(problems, []);
      await context.close();
    });

    test('nothing overflows with every panel, table and field open', async () => {
      const { page, context } = await open({ viewport });
      await page.$$eval('details', (all) => all.forEach((d) => { d.open = true; }));
      for (const method of ['iir', 'firwin', 'remez']) {
        await page.selectOption('[name=method]', method);
        await page.selectOption('[name=type]', 'bandstop');
        await settle(page);
        assert.ok((await overflow(page)) <= 0, `${method}: ${await overflow(page)} px`);
      }
      await context.close();
    });
  });
}

describe('filter designer', () => {
  test('every method and shape designs without an error and changes the signal', async () => {
    const { page, context, problems } = await open();
    for (const method of ['iir', 'firwin', 'remez']) {
      for (const type of ['lowpass', 'highpass', 'bandpass', 'bandstop']) {
        await page.selectOption('[name=method]', method);
        await page.selectOption('[name=type]', type);
        await settle(page);
        assert.equal(await text(page, 'filterError'), '', `${method} ${type}`);
        assert.match(await text(page, 'filterSummary'), new RegExp(type), `${method} ${type}`);
        assert.match(await text(page, 'outputSummary'), /level -\d/, `${method} ${type}`);
      }
    }
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('designing from a specification reports that it is met', async () => {
    const { page, context } = await open();
    for (const family of ['butter', 'cheby1', 'cheby2', 'ellip']) {
      await page.selectOption('[name=family]', family);
      await page.locator('[data-show="method:iir"] [name=auto]').check();
      await settle(page);
      const measured = await text(page, 'measured');
      const [, loss, down] = measured.match(/loses at most ([\d.]+) dB.*at least ([\d.]+) dB/) ?? [];
      assert.ok(Number(loss) <= 1.001 && Number(down) >= 39.999, `${family}: ${measured}`);
    }
    await context.close();
  });

  test('an impossible cutoff is explained, the last filter stays, and fixing it clears the message', async () => {
    const { page, context } = await open();
    const before = await text(page, 'filterSummary');
    await page.fill('[name=f1]', '9000');
    await settle(page);
    assert.match(await text(page, 'filterError'), /between 0 and 4000 Hz.*last filter/);
    assert.equal(await text(page, 'filterSummary'), before);
    await page.fill('[name=f1]', '');
    await settle(page);
    assert.match(await text(page, 'filterError'), /between/);
    await page.fill('[name=f1]', '800');
    await settle(page);
    assert.equal(await text(page, 'filterError'), '');
    assert.match(await text(page, 'measured'), /-3\.01 dB at 800 Hz/);
    await context.close();
  });

  test('all response views draw, and coefficients can be shown in three languages', async () => {
    const { page, context, problems } = await open();
    for (const view of ['magnitude', 'phase', 'delay', 'impulse', 'step']) {
      await page.selectOption('#view', view);
      assert.ok(await painted(page, '#response canvas'), view);
    }
    await page.locator('#responseSection summary').click();
    assert.match(await text(page, 'coefficients'), /dsp_filter_step/);
    await page.selectOption('#exportFormat', 'python');
    assert.match(await text(page, 'coefficients'), /signal\.sosfilt/);
    await page.selectOption('#exportFormat', 'json');
    assert.equal(JSON.parse(await text(page, 'coefficients')).sos.length, 3);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('rounding the coefficients is described, and an unstable result is called out', async () => {
    const { page, context, problems } = await open();
    const note = page.locator('#precisionNote');
    assert.equal(await note.isVisible(), false);
    await page.selectOption('#precision', '16');
    assert.match(await note.textContent(), /16-bit fixed point: gain moves by (less than|up to) [\d.]+ dB.*radius 0\.\d+/);
    assert.equal(await page.locator('#roundedLegend').isVisible(), true);
    await page.fill('[name=f1]', '400');
    await page.fill('[name=order]', '10');
    await settle(page);
    assert.match(await note.textContent(), /16-bit/);
    assert.doesNotMatch(await note.textContent(), /unstable/);
    await page.check('#direct');
    assert.match(await note.textContent(), /as one polynomial: unstable/);
    assert.equal(await page.locator('#roundedLegend').isVisible(), false);
    for (const view of ['impulse', 'step', 'delay', 'phase', 'magnitude']) await page.selectOption('#view', view);
    await page.selectOption('[name=method]', 'firwin');
    await settle(page);
    assert.equal(await page.locator('#directRow').isVisible(), false);
    assert.match(await note.textContent(), /16-bit fixed point: gain moves/);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('charts can be read with the keyboard and by tapping', async () => {
    const { page, context } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await page.locator('#spectrum').focus();
    await page.keyboard.press('ArrowRight');
    assert.match(await page.locator('#spectrum .readout').textContent(), /Hz.*Input.*Filtered/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#spectrum .readout').isVisible(), false);
    await page.locator('#gramIn canvas').tap({ position: { x: 150, y: 80 } });
    assert.match(await page.locator('#gramIn .readout').textContent(), /s, \d+ Hz: -?[\d.]+ dB/);
    await context.close();
  });
});

describe('sound', () => {
  /** Loudness in dB of what is reaching the speakers, at the given frequencies. */
  const heard = (page, freqs) => page.evaluate(async (wanted) => {
    const analyser = window.taps.at(-1);
    await new Promise((r) => setTimeout(r, 500));
    const data = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(data);
    const step = analyser.context.sampleRate / analyser.fftSize;
    return wanted.map((f) => Math.max(...data.slice(Math.round(f / step) - 3, Math.round(f / step) + 4)));
  }, freqs);

  test('playing sends the input, then the filtered signal, to the speakers', async () => {
    const { page, context, problems } = await open();
    await page.check('#loop');
    await page.click('#playIn');
    const [want, unwanted] = await heard(page, [300, 2500]);
    assert.ok(want > -40 && unwanted > -40, `input tones not heard: ${want}, ${unwanted}`);
    assert.equal(await page.isEnabled('#stop'), true);
    await page.click('#playOut');
    const [wanted, removed] = await heard(page, [300, 2500]);
    assert.ok(wanted > -40, `wanted tone lost: ${wanted}`);
    assert.ok(unwanted - removed > 30, `2500 Hz only dropped from ${unwanted} to ${removed}`);
    await page.click('#stop');
    assert.equal(await page.isDisabled('#stop'), true);
    const [silent] = await heard(page, [300]);
    assert.ok(silent < -80, `still sounding after Stop: ${silent}`);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('recording from a microphone playing 1234 Hz shows 1234 Hz', async () => {
    const { page, context, problems } = await open({ permissions: ['microphone'] });
    await page.click('[data-tab=record]');
    await page.click('#record');
    await page.waitForFunction(() => document.getElementById('record').textContent === 'Stop recording');
    await page.waitForTimeout(1500);
    await page.click('#record');
    await settle(page);
    assert.match(await text(page, 'inputSummary'), /^Recording: [1-3]\.\d\d s at (44 100|48 000) Hz/);
    const strongest = (await peaks(page)).sort((a, b) => b[1] - a[1])[0];
    assert.ok(Math.abs(strongest[0] - 1234) < 3, `strongest tone ${strongest[0]} Hz`);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('an opened WAV file keeps its own sample rate and is analysed', async () => {
    const { page, context, problems } = await open();
    await page.click('[data-tab=file]');
    await page.setInputFiles('#file', toneFile);
    await settle(page);
    assert.match(await text(page, 'inputSummary'), /tone700\.wav: 1\.00 s at 22 050 Hz, peak 0\.50/);
    const [[freq, level]] = await peaks(page);
    assert.ok(Math.abs(freq - 700) < 1 && Math.abs(level - 20 * Math.log10(0.5)) < 0.3, `${freq} Hz at ${level} dB`);
    await page.setInputFiles('#file', { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio at all') });
    await settle(page);
    assert.match(await text(page, 'fileNote'), /Could not open/);
    assert.match(await text(page, 'inputSummary'), /tone700/, 'the previous signal should stay');
    assert.deepEqual(problems.filter((p) => !/decod/i.test(p)), []);
    await context.close();
  });

  test('the saved WAV holds the filtered signal', async () => {
    const { page, context } = await open({ acceptDownloads: true });
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#saveOut')]);
    assert.equal(download.suggestedFilename(), 'filtered.wav');
    const bytes = readFileSync(await download.path());
    const wav = decodeWav(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    assert.equal(wav.sampleRate, 8000);
    assert.equal(wav.channels[0].length, 16000);
    const peak = wav.channels[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(peak > 0.45 && peak < 0.6, `peak ${peak}: the 2500 Hz tone should be gone`);
    await context.close();
  });
});

describe('what is drawn', () => {
  /** Where the pixels of one series colour are on a chart. */
  const inked = (page, selector, colour) => page.$eval(`${selector} canvas`, (canvas, name) => {
    const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    probe.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    probe.fillRect(0, 0, 1, 1);
    const want = probe.getImageData(0, 0, 1, 1).data;
    const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
    const ctx = copy.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, copy.width, copy.height);
    let count = 0, top = height, bottom = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 120 || Math.abs(data[i] - want[0]) + Math.abs(data[i + 1] - want[1]) + Math.abs(data[i + 2] - want[2]) > 60) continue;
      const y = Math.floor(i / 4 / width);
      count++;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { count, top: top / height, bottom: bottom / height };
  }, colour);

  /** Point at a frequency on the spectrum and read the two values shown. */
  async function spectrumAt(page, hz) {
    const box = await page.locator('#spectrum canvas').last().boundingBox();
    await page.locator('#spectrum canvas').last().hover({ position: { x: 46 + (hz / 4000) * (box.width - 56), y: box.height / 2 } });
    const [, input, filtered] = (await page.locator('#spectrum .readout').textContent()).match(/(-?[\d.]+)Input(-?[\d.]+)Filtered/);
    return [Number(input), Number(filtered)];
  }

  test('both series are drawn, the response curve falls, and the plotted values are the filtered ones', async () => {
    const { page, context } = await open();
    for (const chart of ['#wave', '#spectrum']) {
      for (const colour of ['--input', '--output']) assert.ok((await inked(page, chart, colour)).count > 150, `${chart} ${colour}`);
    }
    const curve = await inked(page, '#response', '--output');
    assert.ok(curve.count > 100 && curve.bottom - curve.top > 0.6, JSON.stringify(curve));
    const [input, filtered] = await spectrumAt(page, 2500);
    assert.ok(input - filtered > 30, `at 2500 Hz: input ${input}, filtered ${filtered}`);
    const shades = await page.$eval('#gramIn canvas', (c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const seen = new Set();
      for (let i = 0; i < d.length; i += 4) seen.add(d[i] * 65536 + d[i + 1] * 256 + d[i + 2]);
      return seen.size;
    });
    assert.ok(shades > 100, `spectrogram has ${shades} shades`);
    const before = await page.locator('#polezero canvas').screenshot();
    await page.fill('[name=order]', '3');
    await settle(page);
    assert.notDeepEqual(await page.locator('#polezero canvas').screenshot(), before);
    await context.close();
  });

  test('a very narrow bandpass still shows its peak', async () => {
    const { page, context } = await open();
    await page.selectOption('#fs', '48000');
    await page.selectOption('[name=type]', 'bandpass');
    await page.fill('[name=f1]', '299.5');
    await page.fill('[name=f2]', '300.5');
    await page.fill('[name=order]', '2');
    await settle(page);
    const curve = await inked(page, '#response', '--output');
    assert.ok(curve.top < 0.12, `peak drawn ${curve.top} of the way down`);
    await context.close();
  });

  test('removing the delay changes the figures to match, and the window controls work', async () => {
    const { page, context, problems } = await open();
    await page.fill('[name=f1]', '300');
    await page.check('[name=removeDelay]');
    await settle(page);
    assert.match(await text(page, 'measured'), /-6\.02 dB at 300 Hz/);
    await page.selectOption('#view', 'delay');
    await page.selectOption('#view', 'impulse');
    await page.locator('#responseSection summary').click();
    await page.selectOption('#exportFormat', 'python');
    assert.match(await text(page, 'coefficients'), /sosfiltfilt/);
    await page.selectOption('#span', '0.005');
    const close = await page.locator('#wave canvas').first().screenshot();
    await page.selectOption('#span', '0.02');
    assert.notDeepEqual(await page.locator('#wave canvas').first().screenshot(), close);
    await page.selectOption('#span', '0');
    assert.equal(await page.isDisabled('#position'), true);
    await page.selectOption('#span', '0.02');
    assert.equal(await page.isEnabled('#position'), true);
    const wave = await page.locator('#wave canvas').first().screenshot();
    await page.locator('#position').fill('700');
    assert.notDeepEqual(await page.locator('#wave canvas').first().screenshot(), wave);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('#copy');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await text(page, 'coefficients'));
    assert.deepEqual(problems, []);
    await context.close();
  });
});

describe('awkward input', () => {
  test('the figures shown always belong to the filter shown', async () => {
    const { page, context } = await open();
    await page.fill('[name=f1]', '');
    await settle(page);
    assert.match(await text(page, 'measured'), /at 1000 Hz/);
    await page.fill('[name=f1]', '9000');
    await settle(page);
    assert.match(await text(page, 'measured'), /at 1000 Hz/);
    assert.doesNotMatch(await text(page, 'measured'), /NaN|9000/);
    await context.close();
  });

  test('empty or absurd numbers get a sentence about the number, not an error from the code', async () => {
    const { page, context } = await open();
    const expectError = async (pattern) => {
      await settle(page);
      assert.match(await text(page, 'filterError'), pattern);
    };
    await page.selectOption('[name=family]', 'cheby2');
    await page.fill('[name=rs]', '7000');
    await expectError(/at most 200 dB/);
    await page.selectOption('[name=method]', 'firwin');
    await page.selectOption('[name=window]', 'kaiser');
    await page.fill('[name=beta]', '');
    await expectError(/beta/);
    await page.fill('[name=beta]', '8');
    await page.locator('[data-show="method:firwin"] [name=auto]').check();
    await page.fill('[data-show="method:firwin"] [data-show="auto:true"] [name=rs]', '');
    await expectError(/between 8 and 200 dB/);
    await context.close();
  });

  test('number boxes show the value that is actually used', async () => {
    const { page, context } = await open();
    const amplitude = page.locator('#parts label', { hasText: 'Amplitude' }).first().locator('input');
    await amplitude.fill('50');
    await amplitude.blur();
    assert.equal(await amplitude.inputValue(), '1');
    for (const [typed, used] of [['0', '2'], ['-5', '0.05'], ['99', '10']]) {
      await page.fill('#duration', typed);
      await page.locator('#duration').blur();
      assert.equal(await page.inputValue('#duration'), used, typed);
    }
    await context.close();
  });

  test('a long file name wraps, and a scaled save says so', async () => {
    const { page, context } = await open({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    await page.selectOption('#preset', 'clicks');
    await settle(page);
    await Promise.all([page.waitForEvent('download'), page.click('#saveIn')]);
    assert.match(await text(page, 'playNote'), /turned down/);
    await page.locator('#sourcePanel summary').click();
    await page.click('[data-tab=file]');
    await page.setInputFiles('#file', { name: `${'a'.repeat(90)}.wav`, mimeType: 'audio/wav', buffer: readFileSync(toneFile) });
    await settle(page);
    assert.ok((await overflow(page)) <= 0, `${await overflow(page)} px`);
    assert.equal(await text(page, 'playNote'), '');
    await context.close();
  });
});

describe('playing and recording while things change', () => {
  const level = (page, hz) => page.evaluate(async (f) => {
    await new Promise((r) => setTimeout(r, 500));
    const analyser = window.taps.at(-1);
    const data = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(data);
    const at = Math.round((f * analyser.fftSize) / analyser.context.sampleRate);
    return Math.max(...data.slice(at - 3, at + 4));
  }, hz);

  test('a looping sound follows the filter, and unticking Loop lets it end', async () => {
    const { page, context } = await open();
    await page.check('#loop');
    await page.click('#playOut');
    const passed = await level(page, 300);
    const filtered = await level(page, 2500);
    await page.locator('#volume').fill('4'); // a tenth of the setting, 20 dB down
    const quiet = await level(page, 300);
    assert.ok(Math.abs(passed - quiet - 20) < 1.5, `volume changed the level by ${passed - quiet} dB`);
    await page.locator('#volume').fill('40');
    await page.selectOption('[name=method]', 'none');
    await settle(page);
    assert.ok((await level(page, 2500)) - filtered > 30, 'still playing the old filter');
    await page.uncheck('#loop');
    await page.waitForTimeout(2600); // the signal is 2 s long
    assert.equal(await page.isDisabled('#stop'), true);
    await context.close();
  });

  test('leaving the Record tab before the microphone opens cancels the request', async () => {
    const { page, context } = await open({ permissions: ['microphone'] });
    await page.evaluate(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.tracks = [];
      navigator.mediaDevices.getUserMedia = async (c) => {
        await new Promise((r) => setTimeout(r, 1000));
        const stream = await original(c);
        window.tracks.push(...stream.getTracks());
        return stream;
      };
    });
    await page.click('[data-tab=record]');
    await page.click('#record');
    await page.click('[data-tab=make]');
    await page.waitForTimeout(2500);
    assert.deepEqual(await page.evaluate(() => window.tracks.map((t) => t.readyState)), ['ended']);
    assert.equal(await text(page, 'record'), 'Start recording');
    assert.equal(await page.isEnabled('#record'), true);
    await context.close();
  });
});

describe('second review', () => {
  const shot = (page, selector) => page.locator(`${selector} canvas`).first().screenshot();

  test('one polynomial with the delay removed draws every view without breaking the page', async () => {
    const { page, context, problems } = await open();
    await page.check('[name=removeDelay]');
    await page.check('#direct');
    await settle(page);
    for (const view of ['impulse', 'step', 'delay', 'phase', 'magnitude']) await page.selectOption('#view', view);
    await page.selectOption('#view', 'impulse');
    await page.locator('#responseSection summary').click();
    const before = await text(page, 'coefficients');
    await page.fill('[name=order]', '2');
    await settle(page);
    assert.notEqual(await text(page, 'coefficients'), before);
    assert.deepEqual(problems, []);
    await context.close();
  });

  test('with the delay removed the click response is centred on sample zero', async () => {
    const { page, context } = await open();
    await page.check('[name=removeDelay]');
    await settle(page);
    await page.selectOption('#view', 'impulse');
    const box = await page.locator('#response canvas').last().boundingBox();
    await page.locator('#response canvas').last().hover({ position: { x: 46 + (box.width - 56) / 2, y: box.height / 2 } });
    const sample = parseFloat(await page.locator('#response .readout').textContent());
    assert.ok(Math.abs(sample) <= 1.5, `the middle of the plot is sample ${sample}`);
    await context.close();
  });

  test('removing the delay changes the signal itself, also while the cutoff box is empty', async () => {
    const { page, context } = await open();
    const change = async () => (await peaks(page)).find((row) => Math.abs(row[0] - 300) < 3)[3];
    await page.fill('[name=f1]', '300');
    await settle(page);
    assert.ok(Math.abs((await change()) + 3) < 0.3, `one pass: ${await change()} dB`);
    await page.fill('[name=f1]', '');
    await page.check('[name=removeDelay]');
    await settle(page);
    assert.ok(Math.abs((await change()) + 6) < 0.3, `two passes: ${await change()} dB`);
    assert.match(await text(page, 'measured'), /-6\.02 dB at 300 Hz/);
    assert.match(await text(page, 'filterSummary'), /forwards and backwards/);
    await context.close();
  });

  test('play keeps playing after the length was typed, and a loop keeps looping', async () => {
    const { page, context } = await open();
    await page.locator('#duration').click();
    await page.locator('#duration').fill('5');
    await settle(page);
    await page.click('#playIn');
    await page.waitForTimeout(1500);
    assert.equal(await page.isEnabled('#stop'), true, 'stopped by itself');
    await page.click('#stop');
    await page.fill('#duration', '1');
    await settle(page);
    await page.check('#loop');
    await page.click('#playIn');
    await page.waitForTimeout(2500);
    assert.equal(await page.isEnabled('#stop'), true, 'the loop ended');
    await context.close();
  });

  test('an emptied frequency box shows the value still in use', async () => {
    const { page, context } = await open();
    const box = page.locator('#parts label', { hasText: 'Frequency' }).first().locator('input');
    await box.fill('');
    await box.blur();
    assert.equal(await box.inputValue(), '300');
    await context.close();
  });

  test('the output spectrogram, the rounded curve and the view controls are really connected', async () => {
    const { page, context } = await open();
    const [a, b] = await Promise.all(['#gramIn', '#gramOut'].map((id) => page.$eval(`${id} canvas`,
      (c) => Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data))));
    const differ = a.filter((v, i) => Math.abs(v - b[i]) > 40).length / a.length;
    assert.ok(differ > 0.1, `spectrograms differ in ${differ} of their values`);

    const dark = async () => {
      const pixels = await page.$eval('#response canvas', (c) => Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data));
      const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ink').trim());
      const want = [1, 3, 5].map((at) => parseInt(ink.slice(at, at + 2), 16));
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 100 && want.every((v, k) => Math.abs(pixels[i + k] - v) < 25)) count++;
      }
      return count;
    };
    const without = await dark();
    await page.selectOption('#precision', '8');
    assert.ok((await dark()) > without + 40, `rounded curve: ${without} then ${await dark()} dark pixels`);

    for (const [control, value, chart] of [['#specWindow', 'boxcar', '#spectrum'], ['#specSize', '256', '#spectrum'], ['#logFreq', true, '#spectrum'], ['#frame', '2048', '#gramIn']]) {
      const before = await shot(page, chart);
      if (value === true) await page.check(control);
      else await page.selectOption(control, value);
      assert.notDeepEqual(await shot(page, chart), before, `${control} changed nothing`);
    }
    await context.close();
  });
});

describe('screenshots', { skip: !process.env.SCREENSHOTS && 'set SCREENSHOTS=1 to refresh docs/images' }, () => {
  test('save them', async () => {
    mkdirSync(images, { recursive: true });
    for (const [name, options, hash] of [
      ['desktop', {}, ''],
      ['desktop-sweep-dark', { colorScheme: 'dark' }, '#chirp'],
      ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }, '#hum'],
    ]) {
      const { page, context } = await open(options, hash);
      await settle(page);
      await page.screenshot({ path: `${images}${name}.png`, fullPage: name !== 'phone' });
      await context.close();
    }
  });
});
