'use strict';

// Plays a real game to the end and checks what happens there.
//
//   node dev/e2e-endgame.js [--headful]
//
// Losing is the only ending that can be reached without knowing the answers,
// and it is the one with real work behind it: when the game is over it
// reveals all four groups, and those are scraped so the puzzle can be
// practised later. That scrape had only ever run against the stand-in board.
//
// Four mistakes are spent on purpose, in a throwaway profile that is deleted
// afterwards.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');
const { stopBrowser } = require('./stop.js');

const EXT = packagedDir();
const PORT = 9800 + (process.pid % 150);
const URL = 'https://www.nytimes.com/games/connections';
const HELPERS = fs.readFileSync(path.join(__dirname, 'page-helpers.js'), 'utf8');

const checks = [];
const check = (name, actual, expected) =>
  checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const checkThat = (name, ok, detail) => checks.push({ name, ok: !!ok, actual: detail });

const chromeBinary = findChrome;

const extensionId = (dir) => {
  const hash = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 32);
  return [...hash].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
};

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'endgame-'));
  const chrome = spawn(chromeBinary(), [
    ...(process.argv.includes('--headful') ? [] : ['--headless=new']),
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore', detached: true });

  try {
    await waitFor('chrome', async () => await httpJson(PORT, '/json/version'), { timeout: 20000 });
    const target = await httpJson(PORT, `/json/new?${encodeURIComponent(URL)}`, 'PUT');
    const page = await connect(target.webSocketDebuggerUrl);
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    });

    const run = (code) => page.evaluate(code);
    const ext = async (code) => {
      const contextId = await waitFor('the content script', () => page.isolatedContext(), { timeout: 20000 });
      return page.evaluate(code, { contextId });
    };

    await sleep(8000);
    await run(HELPERS);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!(await run('__ch.dismiss()'))) break;
      await sleep(900);
    }
    await run('__ch.start()');
    await sleep(4000);
    await run(HELPERS);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!(await run('__ch.dismiss()'))) break;
      await sleep(900);
    }

    await waitFor('the board', async () => (await run('__ch.tiles().length')) === 16);
    await waitFor('the extension to attach', () => ext('!!ConnectionsHelper.STATE.entry'));
    checkThat('the extension is watching a full board', true, 'yes');

    // Spread picks so a group is unlikely to be solved by accident. If one
    // is, the loop simply carries on until the mistakes are gone.
    const state = () => ext(`JSON.stringify({
      guesses: ConnectionsHelper.STATE.entry.guesses.length,
      outcome: ConnectionsHelper.STATE.entry.outcome,
      mistakes: ConnectionsHelper.mistakesRemaining(),
      solution: ConnectionsHelper.STATE.entry.solution,
      from: ConnectionsHelper.STATE.entry.solutionFrom || null,
    })`);

    let played = 0;
    for (let round = 0; round < 8; round += 1) {
      const before = JSON.parse(await state());
      if (before.outcome === 'lost' || before.mistakes === 0) break;

      await run('__ch.clearSelection()');
      const total = await run('__ch.tiles().length');
      if (total < 4) break;
      const step = Math.max(1, Math.floor(total / 4));
      const indices = [0, 1, 2, 3].map((k) => (k * step + round) % total);
      if (new Set(indices).size !== 4) continue;

      if ((await run(`__ch.pick(${JSON.stringify(indices)})`)) !== 4) continue;
      if ((await run('__ch.submit()')) !== 'submitted') continue;
      played += 1;

      await waitFor(`a verdict for guess ${played}`, async () => {
        const now = JSON.parse(await state());
        return now.guesses > before.guesses || now.outcome === 'lost';
      }, { timeout: 25000 }).catch(() => null);
      await sleep(900);
    }

    const ended = JSON.parse(await state());
    console.log(`  played ${played} guesses, ${ended.guesses} recorded, outcome ${ended.outcome}\n`);

    check('the game is over', ended.outcome, 'lost');
    check('every guess was recorded', ended.guesses >= 4, true);

    const solution = await waitFor('the revealed answers to be captured',
      async () => JSON.parse(await state()).solution, { timeout: 20000 }).catch(() => null);

    checkThat('the answers were captured from the reveal', !!solution, solution && solution.length);
    if (solution) {
      check('four groups', solution.length, 4);
      check('covering all sixteen words', new Set(solution.flat()).size, 16);
      check('recorded as coming from the reveal', JSON.parse(await state()).from, 'revealed');
    }

    // A finished puzzle is what makes practice possible.
    const id = extensionId(EXT);
    const popup = await httpJson(PORT, `/json/new?${encodeURIComponent(`chrome-extension://${id}/popup.html`)}`, 'PUT');
    const popupPage = await connect(popup.webSocketDebuggerUrl);
    await sleep(1500);
    await popupPage.evaluate(`document.querySelector('[data-tab="practice"]').click()`);
    await sleep(900);
    const offered = await popupPage.evaluate(`document.querySelectorAll('.picker button').length`);
    check('the finished puzzle can now be practised', offered, 1);

    // Opening the board again once the game is over. There are no tiles
    // left, only the revealed rows, and refusing to attach to that used to
    // mean no panel at all and no second chance at reading the answers.
    await page.send('Page.reload');
    await sleep(9000);
    await page.evaluate(HELPERS);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!(await page.evaluate('__ch.dismiss()'))) break;
      await sleep(800);
    }
    const after = await waitFor('the panel on a finished board', async () => {
      const raw = await ext(`JSON.stringify(ConnectionsHelper.STATE.entry
        ? { outcome: ConnectionsHelper.STATE.entry.outcome,
            groups: (ConnectionsHelper.STATE.entry.solution || []).length }
        : null)`);
      return JSON.parse(raw);
    }, { timeout: 25000 }).catch(() => null);

    checkThat('it attaches to a finished board', !!after, JSON.stringify(after));
    if (after) {
      check('and still knows the game was lost', after.outcome, 'lost');
      check('with the answers still on it', after.groups, 4);
    }
  } catch (err) {
    checks.push({ name: 'run failed', ok: false, actual: err.message });
  } finally {
    stopBrowser(chrome, profile);
  }

  const failed = checks.filter((c) => !c.ok);
  checks.forEach((c) => {
    console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}`);
    if (!c.ok) console.log(`          wanted ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`);
  });
  console.log(`\n  ${checks.length - failed.length}/${checks.length} checks passed\n`);
  process.exit(failed.length ? 1 : 0);
})();
