'use strict';

// Makes one guess and dumps what the page keeps in storage afterwards.
//
//   node dev/state-probe.js

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');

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
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { /* gone */ }
    try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (e) { /* best effort */ }
  }
}

(async () => {
  // One guess, then look at what the page kept about it.
  await session(9894, async ({ run }) => {
    const onBoard = async () => JSON.parse(await run(
      `JSON.stringify(__ch.tiles().map((l) => (l.querySelector('input').getAttribute('aria-label') || '').trim().toUpperCase()))`));
    const words = await onBoard();
    await run(`__ch.pick([0, 5, 10, 15])`);
    await run('__ch.submit()');
    await sleep(6000);
    console.log(`  guessed: ${[0, 5, 10, 15].map((i) => words[i]).join(' ')}\n`);

    const dump = require('fs').readFileSync(require('path').join(__dirname, 'dump-state.js'), 'utf8');
    console.log(await run(dump));
    return null;
  });
})().catch((err) => { console.error(err.message); process.exit(1); });
