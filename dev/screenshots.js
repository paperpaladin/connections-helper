'use strict';

// Takes the screenshots a store listing needs.
//
//   node dev/screenshots.js
//
// They come from the stand-in board and from made-up history, never from a
// real puzzle. That keeps NYT's own page out of anything published and
// avoids handing out today's answers.
//
// Chrome insists a listing screenshot is exactly 1280x800 or 640x400, so
// each shot is taken at the panel's own size and then placed on a 1280x800
// background in a second pass. Both passes happen in the browser, because
// there is no image library on this machine.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'screenshots');
const PORT = 8744;
const DEBUG = 9655;
const EXT = packagedDir();
const CHROME = findChrome();

const extensionId = (dir) => {
  const hash = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 32);
  return [...hash].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
};

// Made-up history, so no real puzzle is shown and today's answers stay
// unknown to anyone reading the listing.
const ARCHIVE = {
  '2026-11-27': {
    words: ['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ', 'BRONZE', 'COPPER', 'PEWTER',
      'NICKEL', 'GLIMMER', 'FLICKER', 'SPARKLE', 'SHIMMER', 'ANCHOR', 'CABLE',
      'PEACOCK', 'HERALD'],
    guesses: [
      { words: ['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR'], result: 'wrong', ts: 1 },
      { words: ['GLIMMER', 'FLICKER', 'SPARKLE', 'CABLE'], result: 'one_away', ts: 2 },
      { words: ['GLIMMER', 'FLICKER', 'SPARKLE', 'SHIMMER'], result: 'correct', ts: 3,
        colour: 'rgb(176, 196, 239)', category: 'SHINE FAINTLY' },
      { words: ['ANCHOR', 'CABLE', 'PEACOCK', 'HERALD'], result: 'correct', ts: 4,
        colour: 'rgb(186, 129, 197)', category: 'NBC ___' },
    ],
    solution: [
      ['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ'],
      ['BRONZE', 'COPPER', 'PEWTER', 'NICKEL'],
      ['GLIMMER', 'FLICKER', 'SPARKLE', 'SHIMMER'],
      ['ANCHOR', 'CABLE', 'PEACOCK', 'HERALD'],
    ],
    solutionFrom: 'revealed',
    outcome: 'solved',
  },
};

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
  const server = spawn('python3', [path.join(__dirname, 'serve.py'), String(PORT)],
    { cwd: ROOT, stdio: 'ignore', detached: true });
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profile}`,
    `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--force-device-scale-factor=1', 'about:blank',
  ], { stdio: 'ignore', detached: true });

  const made = [];
  try {
    await waitFor('the dev server', async () => {
      try { return !!(await httpJson(PORT, '/dev/harness.html')); } catch (e) { return false; }
    }, { timeout: 15000 });
    await waitFor('chrome', async () => await httpJson(DEBUG, '/json/version'), { timeout: 20000 });

    const open = async (url, width = 1280, height = 800) => {
      const target = await httpJson(DEBUG, `/json/new?${encodeURIComponent(url)}`, 'PUT');
      const page = await connect(target.webSocketDebuggerUrl);
      await page.send('Runtime.enable');
      await page.send('Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: false });
      return page;
    };

    // Places an already-taken shot on a 1280x800 background, which is the
    // size Chrome demands.
    const onCanvas = async (base64, name, background) => {
      const page = await open('about:blank');
      await page.evaluate(`
        document.documentElement.style.height = '100%';
        document.body.style.cssText =
          'margin:0;height:800px;display:flex;align-items:center;justify-content:center;' +
          'background:${background}';
        const img = document.createElement('img');
        img.src = 'data:image/png;base64,${base64}';
        img.style.cssText = 'max-height:760px;box-shadow:0 2px 18px rgba(0,0,0,.18);border-radius:8px';
        document.body.appendChild(img);
        'placed';
      `);
      await sleep(400);
      const shot = await page.send('Page.captureScreenshot',
        { format: 'png', clip: { x: 0, y: 0, width: 1280, height: 800, scale: 1 } });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(shot.data, 'base64'));
      made.push(name);
      await page.close();
    };

    // --- the panel, on the stand-in board -----------------------------
    const board = await open(`http://127.0.0.1:${PORT}/dev/harness.html`);
    await waitFor('the panel', () => board.evaluate(
      `!!(document.getElementById('connections-helper-root') || {}).shadowRoot`));

    const play = async (words) => {
      await board.evaluate(`FakeBoard.pick(${JSON.stringify(words)})`);
      await board.evaluate('FakeBoard.submit()');
      await sleep(1600);
    };
    // Chosen to show the panel doing its job: a plain miss, then two
    // one-away results that point at the same trio, then a group solved so
    // the colour and the category name are both visible. Solving the trio's
    // own group would be a worse picture, because the implication correctly
    // disappears once it is resolved.
    await play(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']);
    await play(['GLIMMER', 'FLICKER', 'SPARKLE', 'CABLE']);
    await play(['GLIMMER', 'FLICKER', 'SPARKLE', 'PEACOCK']);
    await play(['ANCHOR', 'CABLE', 'PEACOCK', 'HERALD']);
    await sleep(900);

    const panelShot = async (name, background) => {
      const box = JSON.parse(await board.evaluate(`
        (() => {
          // The host has no size of its own; the panel inside the shadow
          // root is the thing with a box.
          const host = document.getElementById('connections-helper-root');
          const r = host.shadowRoot.querySelector('.panel').getBoundingClientRect();
          return JSON.stringify({ x: r.x, y: r.y, width: r.width, height: r.height });
        })()
      `));
      const shot = await board.send('Page.captureScreenshot', {
        format: 'png',
        // Exactly the panel. Anything wider catches the page behind it.
        clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 },
      });
      await onCanvas(shot.data, name, background);
    };

    await panelShot('1-panel-light.png', '#EFEFE6');

    // and in dark mode, which is a setting rather than a separate build
    await board.evaluate(`
      (() => {
        const root = document.getElementById('connections-helper-root').shadowRoot;
        root.querySelector('.theme').click();
        return 'pressed';
      })()
    `);
    await sleep(900);
    await panelShot('2-panel-dark.png', '#121212');
    await board.close();

    // --- the history and practice pages -------------------------------
    const id = extensionId(EXT);
    const popup = await open(`chrome-extension://${id}/popup.html`);
    await sleep(1200);
    await popup.evaluate(
      `(globalThis.browser || globalThis.chrome).storage.local.set(${JSON.stringify({ puzzles: ARCHIVE })}), 'seeded'`);
    await sleep(600);

    const pageShot = async (name) => {
      const shot = await popup.send('Page.captureScreenshot',
        { format: 'png', clip: { x: 0, y: 0, width: 1280, height: 800, scale: 1 } });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(shot.data, 'base64'));
      made.push(name);
    };

    await popup.send('Page.reload');
    await sleep(1800);
    await popup.evaluate(`(document.querySelector('.entry .head') || {}).click?.(), 'expanded'`);
    await sleep(600);
    await pageShot('3-history.png');

    await popup.evaluate(`document.querySelector('[data-tab="practice"]').click(), 'switched'`);
    await sleep(700);
    const started = await popup.evaluate(
      `(document.querySelector('.picker button') || {}).click?.() ?? 'none', 'started'`);
    await sleep(900);
    await pageShot('4-practice.png');
    await popup.close();
    if (started === undefined) console.log('  note: practice had nothing to offer');
  } finally {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { /* gone */ }
    try { process.kill(-server.pid, 'SIGKILL'); } catch (e) { /* gone */ }
    try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (e) { /* best effort */ }
  }

  console.log(`\n  ${made.length} screenshots in dist/screenshots/`);
  for (const name of made) {
    const size = fs.statSync(path.join(OUT, name)).size;
    console.log(`    ${name}  ${size} bytes`);
  }
  if (made.length !== 4) process.exit(1);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
