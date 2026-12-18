'use strict';

// Runs the stand-in board harness headlessly, so the whole thing is one
// command instead of a browser someone has to drive by hand.
//
//   node dev/run-harness.js
//
// It starts the dev server, opens each scenario in its own page load, and
// exits non-zero if any check fails.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');

// httpJson parses JSON; this just wants the bytes.
function fetchText(port, route) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: route }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

const PORT = 8700 + (process.pid % 90);
const DEBUG_PORT = 9611;
const ROOT = path.resolve(__dirname, '..');
const CHROME = findChrome();

// resume has to follow play, and it keeps the store that play left behind.
const SCENARIOS = [
  ['play', 'scenario=play'],
  ['resume', 'scenario=resume&keep=1'],
  ['consecutive one-aways', 'scenario=consecutive'],
  ['two guesses in quick succession', 'scenario=rapid'],
  ['a failed write must not freeze the panel', 'scenario=flaky&storage=flaky'],
  ['deleting a guess then guessing again', 'scenario=deleted'],
  ['a solved group takes the game colour', 'scenario=colours'],
  // With the game's record switched off, or the record catches the guess
  // and the signal this scenario exists for is never exercised.
  ['first guess with no readable counter', 'scenario=coldstart&counter=late&gamestate=off'],
  ['linger', 'scenario=linger'],
  ['a muffled one-away, with no record to read', 'scenario=muffled&gamestate=off'],
  ['opening a game already part way through', 'scenario=stale&record=stale'],
  ['two tabs on the same puzzle', 'scenario=twotabs'],
  ['the day after, with yesterday\'s record still there', 'scenario=nextday&record=yesterday'],
  ['a second record under another key', 'scenario=otherkey&record=otherkey'],
  ['back to the daily puzzle after an archive one', 'scenario=archive&record=archive'],
  ['a guess made in another tab', 'scenario=othertab'],
  ['entered by hand, then submitted', 'scenario=byhand'],
  ['installed part way through a game', 'scenario=midgame&record=midgame'],
  ['lose', 'scenario=lose'],
  // The callback calling convention. See storage.js.
  ['play, callback-style storage', 'scenario=play&storage=callback'],
];

(async () => {
  if (!CHROME) throw new Error('no Chrome binary found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-'));
  const server = spawn('python3', [path.join(__dirname, 'serve.py'), String(PORT)],
    { cwd: ROOT, stdio: 'ignore', detached: true });
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore', detached: true });

  let failures = 0;
  try {
    await waitFor('the dev server', async () => {
      try { return !!(await httpJson(PORT, '/dev/harness.html')); } catch (e) { return false; }
    }, { timeout: 15000 });
    await waitFor('chrome', async () => await httpJson(DEBUG_PORT, '/json/version'), { timeout: 20000 });

    // Reaching a server on the port is not the same as reaching ours. One
    // left running from an earlier session served a different copy of this
    // repository for a week, and runs against it came back green while
    // testing files nobody had touched.
    const served = await fetchText(PORT, '/dev/board.js');
    if (served !== fs.readFileSync(path.join(ROOT, 'dev', 'board.js'), 'utf8')) {
      throw new Error(`port ${PORT} is serving a different copy of this repository`);
    }

    for (const [label, query] of SCENARIOS) {
      const url = `http://127.0.0.1:${PORT}/dev/harness.html?${query}`;
      const target = await httpJson(DEBUG_PORT, `/json/new?${encodeURIComponent(url)}`, 'PUT');
      const page = await connect(target.webSocketDebuggerUrl);
      try {
        const result = await waitFor(`${label} to finish`, async () => {
          const r = await page.evaluate('globalThis.__result || null');
          return r;
        }, { timeout: 90000, step: 500 });

        if (result.failures.length) {
          failures += result.failures.length;
          console.log(`  FAIL  ${label}: ${result.passed}/${result.total}`);
          result.failures.forEach((f) => {
            console.log(`          ${f.name}`);
            console.log(`          wanted ${JSON.stringify(f.expected)}, got ${JSON.stringify(f.actual)}`);
          });
        } else {
          console.log(`  ok    ${label}: ${result.passed}/${result.total}`);
        }
      } catch (err) {
        failures += 1;
        console.log(`  FAIL  ${label}: ${err.message}`);
      } finally {
        page.close();
        await httpJson(DEBUG_PORT, `/json/close/${target.id}`);
      }
    }
  } finally {
    for (const proc of [chrome, server]) {
      try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) { /* already gone */ }
    }
    try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (e) { /* best effort */ }
  }

  console.log(failures ? `\n  ${failures} failed\n` : '\n  all scenarios passed\n');
  process.exit(failures ? 1 : 0);
})();
