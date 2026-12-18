'use strict';

// Asks what the game does when a second "One away..." is earned while the
// first one is still on screen.
//
//   node dev/oneaway-probe.js
//
// NOTES.md used to say messages queue, so the second one should arrive late
// rather than never. It does not arrive at all, and a real one-away read off
// the page then gets filed as a plain miss
// and the panel then rules out the one trio that is genuinely three
// quarters of a group, which is the worst thing this tool could do.
//
// Two sessions on the same day, so the same puzzle. The first loses on
// purpose to learn the answers. The second uses them to earn two one-aways
// in a row, quickly.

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
  // --- learn today's answers by losing -------------------------------
  const answers = await session(9890, async ({ run, ext }) => {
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
  console.log(`\n  today's groups: ${answers.map((g) => g.join('/')).join('  |  ')}`);
  console.log(`  gap between the two guesses: ${GAP_MS}ms\n`);

  // --- two one-aways in a row ----------------------------------------
  const result = await session(9892, async ({ run, ext }) => {
    const trio = answers[0].slice(0, 3);
    const first = [...trio, answers[1][0]];
    const second = [...trio, answers[1][1]];

    const onBoard = async () => JSON.parse(await run(
      `JSON.stringify(__ch.tiles().map((l) => (l.querySelector('input').getAttribute('aria-label') || '').trim().toUpperCase()))`));

    const play = async (group) => {
      await run('__ch.clearSelection()');
      const words = await onBoard();
      const indices = group.map((w) => words.indexOf(w.toUpperCase()));
      if (indices.some((i) => i < 0)) return `not all on the board: ${group.join(' ')}`;
      if ((await run(`__ch.pick(${JSON.stringify(indices)})`)) !== 4) return 'could not select four';
      return run('__ch.submit()');
    };

    const message = () => run(
      `JSON.stringify([...document.querySelectorAll('[aria-live]')].map((e) => (e.textContent || '').trim()).filter(Boolean))`);

    const sentFirst = await play(first);
    await sleep(GAP_MS);
    const toastBetween = await message();
    const sentSecond = await play(second);
    await sleep(12000);

    const recorded = JSON.parse(await ext(
      `JSON.stringify(ConnectionsHelper.STATE.entry.guesses.map((g) => g.words.join('+') + '=' + g.result))`));
    return {
      firstGuess: first.join(' '), secondGuess: second.join(' '),
      sentFirst, sentSecond,
      toastWhenSecondWentIn: JSON.parse(toastBetween),
      toastAtTheEnd: JSON.parse(await message()),
      recorded,
    };
  });

  console.log(JSON.stringify(result, null, 2));
  const verdicts = (result.recorded || []).map((r) => r.split('=').pop());
  console.log(`\n  both should be one_away. got: ${verdicts.join(', ')}`);
})().catch((err) => { console.error(err.message); process.exit(1); });
