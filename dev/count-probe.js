'use strict';

// Prints the extension's guesses beside the game's own record after each
// guess, which is the quickest way to see where the two diverge.
//
//   node dev/count-probe.js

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
  await session(9896, async ({ run, ext }) => {
    const onBoard = async () => JSON.parse(await run(
      `JSON.stringify(__ch.tiles().map((l) => (l.querySelector('input').getAttribute('aria-label') || '').trim().toUpperCase()))`));

    const counts = () => ext(`JSON.stringify({
      mine: ConnectionsHelper.STATE.entry.guesses.map((g) => g.result),
      outcome: ConnectionsHelper.STATE.entry.outcome,
      theirs: (() => {
        try {
          const k = Object.keys(localStorage).find((x) => x.startsWith('games-state-connections/'));
          if (!k) return 'no key';
          const s = JSON.parse(localStorage.getItem(k)).states;
          const d = s[s.length - 1].data;
          return { guesses: d.guesses.length, mistakes: d.mistakes };
        } catch (e) { return 'unreadable: ' + e.message; }
      })(),
    })`);

    console.log('  before any guess: ' + await counts());
    for (let round = 0; round < 6; round += 1) {
      await run('__ch.clearSelection()');
      const total = await run('__ch.tiles().length');
      if (total < 4) { console.log(`  round ${round}: only ${total} tiles`); break; }
      const step = Math.max(1, Math.floor(total / 4));
      const indices = [0, 1, 2, 3].map((k) => (k * step + round) % total);
      if (new Set(indices).size !== 4) { console.log(`  round ${round}: clash`); continue; }
      const words = await onBoard();
      const picked = await run(`__ch.pick(${JSON.stringify(indices)})`);
      const sent = picked === 4 ? await run('__ch.submit()') : `only picked ${picked}`;
      await sleep(6000);
      console.log(`  round ${round} [${indices.map((i) => words[i]).join(' ')}] sent=${sent} -> ${await counts()}`);
    }
    return null;
  });
})().catch((err) => { console.error(err.message); process.exit(1); });
