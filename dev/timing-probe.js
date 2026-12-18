'use strict';

// Measures when, after a submit, the Submit button goes dead and when the
// game writes the guess into its own record.
//
//   node dev/timing-probe.js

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
  await session(9898, async ({ run }) => {
    const sample = `(() => {
      const k = Object.keys(localStorage).find((x) => x.startsWith('games-state-connections/'));
      const toast = [...document.querySelectorAll('[aria-live]')]
        .map((e) => (e.textContent || '').trim()).filter((t) => /one away|already/i.test(t));
      let n = null;
      if (k) { try { const s = JSON.parse(localStorage.getItem(k)).states; n = s[s.length - 1].data.guesses.length; } catch (e) { n = 'bad'; } }
      const btn = [...document.querySelectorAll('button')].find((b) => /^submit$/i.test(b.textContent.trim()));
      return JSON.stringify({ recorded: n, submitEnabled: btn ? !btn.disabled : null, toast: toast[0] || null });
    })()`;

    await run('__ch.pick([0, 5, 10, 15])');
    console.log('  at submit: ' + await run(sample));
    const t0 = Date.now();
    await run('__ch.submit()');
    for (let i = 0; i < 24; i += 1) {
      await sleep(120);
      const now = JSON.parse(await run(sample));
      if (i % 2 === 0 || now.recorded !== null) {
        console.log(`  +${String(Date.now() - t0).padStart(4)}ms  recorded=${now.recorded}  submit=${now.submitEnabled}  toast=${now.toast || '-'}`);
      }
      if (now.recorded !== null && Date.now() - t0 > 2000) break;
    }
    return null;
  });
})().catch((err) => { console.error(err.message); process.exit(1); });
