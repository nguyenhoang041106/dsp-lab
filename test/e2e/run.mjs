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
