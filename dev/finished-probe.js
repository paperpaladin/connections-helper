'use strict';

// Plays a game to the end, reloads, and dumps what a finished board and
// its record look like.
//
//   node dev/finished-probe.js

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');
const { stopBrowser } = require('./stop.js');

const EXT = packagedDir();
const GAP_MS = Number(process.argv[2] || 1500);
const URL = 'https://www.nytimes.com/games/connections';
const HELPERS = fs.readFileSync(path.join(__dirname, 'page-helpers.js'), 'utf8');
const CHROME = findChrome();

async function session(port, work) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'winprobe-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore', detached: true });
  try {
    await waitFor('chrome', async () => await httpJson(port, '/json/version'), { timeout: 20000 });
    const target = await httpJson(port, `/json/new?${encodeURIComponent(URL)}`, 'PUT');
    const page = await connect(target.webSocketDebuggerUrl);
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride',
      { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const run = (code) => page.evaluate(code);
    const ext = async (code) => {
      const contextId = await waitFor('the content script', () => page.isolatedContext(), { timeout: 20000 });
      return page.evaluate(code, { contextId });
    };

    await sleep(8000);
    await run(HELPERS);
    for (let i = 0; i < 4; i++) { if (!(await run('__ch.dismiss()'))) break; await sleep(900); }
    await run('__ch.start()');
    await sleep(4000);
    await run(HELPERS);
    for (let i = 0; i < 4; i++) { if (!(await run('__ch.dismiss()'))) break; await sleep(900); }
    await waitFor('the board', async () => (await run('__ch.tiles().length')) === 16);
    await waitFor('the extension', () => ext('!!ConnectionsHelper.STATE.entry'));

    return await work({ run, ext });
  } finally {
    stopBrowser(chrome, profile);
  }
}

(async () => {
  await session(9902, async ({ run, ext }) => {
    for (let round = 0; round < 8; round += 1) {
      const o = JSON.parse(await ext('JSON.stringify({ o: ConnectionsHelper.STATE.entry.outcome })'));
      if (o.o === 'lost') break;
      await run('__ch.clearSelection()');
      const total = await run('__ch.tiles().length');
      if (total < 4) break;
      const step = Math.max(1, Math.floor(total / 4));
      const idx = [0, 1, 2, 3].map((k) => (k * step + round) % total);
      if (new Set(idx).size !== 4) continue;
      if ((await run(`__ch.pick(${JSON.stringify(idx)})`)) !== 4) continue;
      if ((await run('__ch.submit()')) !== 'submitted') continue;
      await sleep(5000);
    }
    await sleep(8000);
    console.log('  --- reloading a finished board ---');
    await run('location.reload()');
    await sleep(12000);
    const dump = require('fs').readFileSync(require('path').join(__dirname, 'dump-finished.js'), 'utf8');
    console.log(await run(dump));
    console.log('  what the record holds once the game is over:');
    console.log(await run(`(() => {
      const k = Object.keys(localStorage).find((x) => x.startsWith('games-state-connections/'));
      const d = JSON.parse(localStorage.getItem(k)).states.slice(-1)[0].data;
      return JSON.stringify({
        complete: d.puzzleComplete, won: d.puzzleWon,
        solvedCategories: d.solvedCategories,
        guessCount: d.guesses.length,
      }, null, 1);
    })()`));
    return null;
  });
})().catch((err) => { console.error(err.message); process.exit(1); });
