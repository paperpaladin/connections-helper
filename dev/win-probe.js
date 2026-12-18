'use strict';

// Answers one question about the real game that nothing else here can:
// when three groups are solved, does the fourth complete itself?
//
//   node dev/win-probe.js
//
// It matters because a win is recorded by counting four correct guesses. If
// the game finishes the last group on its own, a won puzzle would only ever
// show three, never be marked solved, and never become practisable.
//
// Two sessions on the same day, so the same puzzle. The first loses on
// purpose to learn the answers from the reveal. The second uses them to
// solve three groups and watches what happens to the fourth.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');
const { stopBrowser } = require('./stop.js');

const EXT = packagedDir();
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
  // --- learn today's answers by losing -------------------------------
  const answers = await session(9870, async ({ run, ext }) => {
    for (let round = 0; round < 8; round += 1) {
      const done = JSON.parse(await ext('JSON.stringify({ o: ConnectionsHelper.STATE.entry.outcome })'));
      if (done.o === 'lost') break;
      await run('__ch.clearSelection()');
      const total = await run('__ch.tiles().length');
      if (total < 4) break;
      const step = Math.max(1, Math.floor(total / 4));
      const indices = [0, 1, 2, 3].map((k) => (k * step + round) % total);
      if (new Set(indices).size !== 4) continue;
      if ((await run(`__ch.pick(${JSON.stringify(indices)})`)) !== 4) continue;
      if ((await run('__ch.submit()')) !== 'submitted') continue;
      await sleep(5000);
    }
    return waitFor('the answers', async () => {
      const s = await ext('JSON.stringify(ConnectionsHelper.STATE.entry.solution || null)');
      return JSON.parse(s);
    }, { timeout: 25000 });
  });
  console.log(`\n  today's groups: ${answers.map((g) => g.join('/')).join('  |  ')}\n`);

  // --- now solve three of them and watch the fourth ------------------
  const result = await session(9872, async ({ run, ext }) => {
    const state = () => ext(`JSON.stringify({
      correct: ConnectionsHelper.STATE.entry.guesses.filter(g => g.result === 'correct').length,
      guesses: ConnectionsHelper.STATE.entry.guesses.length,
      outcome: ConnectionsHelper.STATE.entry.outcome,
      solution: !!ConnectionsHelper.STATE.entry.solution,
    })`);

    // Words to positions, read fresh each time: a solved group takes four
    // tiles away and everything after it shifts.
    const onBoard = async () => JSON.parse(await run(
      `JSON.stringify(__ch.tiles().map((l) => (l.querySelector('input').getAttribute('aria-label') || '').trim().toUpperCase()))`));

    for (const group of answers.slice(0, 3)) {
      await run('__ch.clearSelection()');
      const words = await onBoard();
      const indices = group.map((w) => words.indexOf(w.toUpperCase()));
      if (indices.some((i) => i < 0)) return { error: `${group.join(' ')} not all on the board` };
      const picked = await run(`__ch.pick(${JSON.stringify(indices)})`);
      if (picked !== 4) return { error: `could not select ${group.join(' ')}, got ${picked}` };
      if ((await run('__ch.submit()')) !== 'submitted') return { error: 'submit refused' };
      await sleep(5500);
    }

    const afterThree = JSON.parse(await state());
    const tilesLeft = await run('__ch.tiles().length');
    await sleep(6000);
    const settled = JSON.parse(await state());
    return {
      afterThree,
      tilesLeftRightAfter: tilesLeft,
      tilesLeftNow: await run('__ch.tiles().length'),
      settled,
    };
  });

  console.log(JSON.stringify(result, null, 2));
})().catch((err) => { console.error(err.message); process.exit(1); });
