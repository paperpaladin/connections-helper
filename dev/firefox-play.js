'use strict';

// Plays real guesses on the real board in Firefox and checks the panel
// records them by itself.
//
//   node dev/firefox-play.js [--keep]
//
// This is the thing the extension exists to do, in the browser it was asked
// for first, so it is worth its own check. Nothing here touches the panel's
// "record by hand" buttons: the guesses are made on the board and the panel
// is only read.
//
// A fresh profile each run, so every run gets a new puzzle with four
// mistakes to spend.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { connect, installTemporaryAddon, evaluateJS, currentTarget } = require('./firefox-rdp.js');
const { stopBrowser } = require('./stop.js');

// --from runs against a packaged .xpi instead of the unpacked folder, so
// the exact file people install can be tested rather than something near it.
const fromArg = process.argv.indexOf('--from');
const EXT = fromArg !== -1
  ? path.resolve(process.argv[fromArg + 1])
  : path.resolve(__dirname, '..');
const URL = 'https://www.nytimes.com/games/connections';
const PORT = 6400 + (process.pid % 200);
const HELPERS = fs.readFileSync(path.join(__dirname, 'page-helpers.js'), 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
const check = (name, actual, expected) =>
  checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const checkThat = (name, ok, detail) => checks.push({ name, ok: !!ok, actual: detail });

function firefoxCommand() {
  const usual = [process.env.FIREFOX_PATH, '/usr/bin/firefox', '/usr/local/bin/firefox',
    '/snap/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'].filter(Boolean);
  for (const direct of usual) {
    if (fs.existsSync(direct)) return { cmd: direct, args: [] };
  }
  if (fs.existsSync('/run/host/usr/bin/firefox') && fs.existsSync('/usr/bin/distrobox-host-exec')) {
    return { cmd: '/usr/bin/distrobox-host-exec', args: ['/usr/bin/firefox'] };
  }
  throw new Error('no Firefox found; set FIREFOX_PATH to the binary');
}

function makeProfile() {
  const cache = path.join(os.homedir(), '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, 'connections-play-'));
  fs.writeFileSync(path.join(dir, 'user.js'), [
    'user_pref("devtools.debugger.remote-enabled", true);',
    'user_pref("devtools.chrome.enabled", true);',
    'user_pref("devtools.debugger.prompt-connection", false);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    '',
  ].join('\n'));
  return dir;
}

async function waitFor(label, fn, timeout = 30000, step = 400) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    let value;
    try { value = await fn(); } catch (err) { value = null; }
    if (value) return value;
    await sleep(step);
  }
}

(async () => {
  const { cmd, args } = firefoxCommand();
  const profile = makeProfile();
  console.log(`profile: ${profile}\n`);
  const firefox = spawn(cmd, [...args, '--no-remote', '--profile', profile,
    '--start-debugger-server', String(PORT), 'about:blank'], { stdio: 'ignore', detached: true });

  let client = null;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      await sleep(500);
      try { client = await connect(PORT); break; } catch (err) { /* not up yet */ }
    }
    if (!client) throw new Error('Firefox never opened its debugger socket');

    const { addon } = await installTemporaryAddon(client, EXT);
    checkThat(`the extension installed from ${fromArg !== -1 ? 'the packaged .xpi' : 'the folder'}`,
      !!addon, addon && addon.id);

    let { frame } = await currentTarget(client);
    await evaluateJS(client, frame.consoleActor, `location.href = ${JSON.stringify(URL)}`);
    await sleep(9000);
    ({ frame } = await currentTarget(client));
    const run = (code) => evaluateJS(client, frame.consoleActor, code);

    await run(`[...document.querySelectorAll('button')].find(b => /^play$/i.test(b.textContent.trim()))?.click()`);
    await sleep(4000);
    await run(HELPERS);
    for (let i = 0; i < 4; i++) { if (!(await run('__ch.dismiss()'))) break; await sleep(900); }

    const panel = async () => JSON.parse(await run('__ch.panel()'));
    await waitFor('the panel', async () => (await panel()).present);
    checkThat('the panel is on the board', true, 'yes');

    // Indices are worked out against the board as it stands, not fixed in
    // advance: a guess that turns out to be correct takes four tiles away,
    // and the ones after it shift down.
    const playOne = async (offset) => {
      // The board stops taking clicks for a moment after a miss, while it
      // shakes the tiles, so clearing has to be patient rather than
      // insistent. Pressing six times inside a millisecond achieves
      // nothing at all.
      let leftOver = await run('__ch.clearSelection()');
      for (let attempt = 0; leftOver && attempt < 6; attempt += 1) {
        await sleep(600);
        leftOver = await run('__ch.clearSelection()');
      }
      if (leftOver) return `could not clear the selection (${leftOver} left)`;

      const total = await run('__ch.tiles().length');
      if (total < 4) return `only ${total} tiles left on the board`;
      const step = Math.max(1, Math.floor(total / 4));
      const indices = [0, 1, 2, 3].map((k) => (k * step + offset) % total);
      if (new Set(indices).size !== 4) return `could not pick four distinct tiles from ${total}`;

      const picked = await run(`__ch.pick(${JSON.stringify(indices)})`);
      if (picked !== 4) return `only ${picked} tiles selected`;
      return run('__ch.submit()');
    };

    // The whole point: play on the board, never touch the panel.
    const before = (await panel()).rows;

    const firstSent = await playOne(0);
    checkThat('first guess went in', firstSent === 'submitted', firstSent);
    const afterFirst = await waitFor('the panel to record the first guess',
      async () => { const p = await panel(); return p.rows > before ? p : null; }, 25000)
      .catch(async () => await panel());
    check('the panel recorded it by itself', afterFirst.rows, before + 1);
    checkThat('with a real verdict',
      afterFirst.entries.length > 0 && afterFirst.entries[afterFirst.entries.length - 1].verdict !== 'unknown',
      afterFirst.entries[afterFirst.entries.length - 1]);

    const secondSent = await playOne(1);
    checkThat('second guess went in', secondSent === 'submitted', secondSent);
    const afterSecond = await waitFor('the panel to record the second guess',
      async () => { const p = await panel(); return p.rows > afterFirst.rows ? p : null; }, 25000)
      .catch(async () => await panel());
    check('and recorded the second one too', afterSecond.rows, before + 2);

    const thirdSent = await playOne(2);
    checkThat('third guess went in', thirdSent === 'submitted', thirdSent);
    const afterThird = await waitFor('the panel to record the third guess',
      async () => { const p = await panel(); return p.rows > afterSecond.rows ? p : null; }, 25000)
      .catch(async () => await panel());
    check('and the third', afterThird.rows, before + 3);
    checkThat('none were left undetected',
      afterThird.entries.every((e) => e.verdict !== 'unknown'),
      afterThird.entries.map((e) => e.verdict).join(', '));
    checkThat('storage is not complaining', !afterThird.storageProblem, afterThird.storageProblem);
    console.log(`  panel now shows: ${afterThird.entries.map((e) => `${e.verdict}: ${e.words}`).join(' | ')}`);

    // The controls added to the header, pressed rather than inspected.
    const controls = async () => JSON.parse(await run('__ch.panelControls()'));
    const lightState = await controls();
    check('it starts light', lightState.theme, 'light');
    checkThat('and offers dark', /dark/i.test(lightState.themeLabel || ''), lightState.themeLabel);

    await run('__ch.pressTheme()');
    await sleep(700);
    const darkState = await controls();
    check('pressing the moon turns it dark', darkState.theme, 'dark');
    checkThat('and the panel actually redraws dark',
      darkState.background !== lightState.background, `${lightState.background} then ${darkState.background}`);

    await run('__ch.pressTheme()');
    await sleep(700);
    check('pressing the sun turns it back', (await controls()).theme, 'light');

    await run('__ch.pressGear()');
    await sleep(600);
    const inSettings = await controls();
    checkThat('the gear opens settings', inSettings.settingsOpen, 'open');
    checkThat('and switches away from the guesses', !inSettings.guessesVisible, inSettings.guessesVisible);
    check('the title says where you are', inSettings.title, 'Settings');

    await run('__ch.pressGear()');
    await sleep(600);
    const backAgain = await controls();
    checkThat('pressing it again comes back', backAgain.guessesVisible, backAgain.title);
    check('and the title returns', backAgain.title, 'Connections Helper');

    // Play the game out. Losing is the only ending reachable without
    // knowing the answers, and the reveal is read from the page structure,
    // so it has to be checked on this engine rather than assumed from the
    // Chrome run.
    let rounds = 0;
    while (rounds < 8) {
      const now = await panel();
      if (/lost|solved/i.test(now.mistakes || '')) break;
      const sent = await playOne(3 + rounds);
      rounds += 1;
      if (sent !== 'submitted') break;
      const was = now.rows;
      await waitFor('the panel to record it', async () => {
        const p = await panel();
        return p.rows > was || /lost|solved/i.test(p.mistakes || '');
      }, 25000).catch(() => null);
      await sleep(800);
    }

    const ended = await panel();
    checkThat('the game reached an ending', /lost|solved/i.test(ended.mistakes || ''), ended.mistakes);

    const withAnswers = await waitFor('the answers to show up in the panel',
      async () => { const p = await panel(); return p.groups.length === 4 ? p : null; }, 25000)
      .catch(async () => await panel());
    check('the panel shows all four groups', withAnswers.groups.length, 4);
    check('under a heading that says so', withAnswers.heading, 'The groups');
    checkThat('each group names its category',
      withAnswers.groups.every((g) => g.name && g.name.length > 1),
      withAnswers.groups.map((g) => g.name).join(' | '));
    checkThat('each group carries the game colour',
      withAnswers.groups.every((g) => /^rgb/.test(g.colour || '')),
      withAnswers.groups.map((g) => g.colour).join(' | '));
    checkThat('and sixteen words across them',
      new Set(withAnswers.groups.flatMap((g) => g.words.split(/\s\s+/))).size === 16,
      withAnswers.groups.map((g) => g.words).join(' | '));
    console.log('');
  } catch (err) {
    checks.push({ name: 'run failed', ok: false, actual: err.message });
  } finally {
    if (client) client.close();
    if (!process.argv.includes('--keep')) {
      stopBrowser(firefox, profile);
    } else {
      console.log(`  window left open, profile ${profile}`);
    }
  }

  const failed = checks.filter((c) => !c.ok);
  checks.forEach((c) => {
    console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}`);
    if (!c.ok) console.log(`          wanted ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`);
  });
  console.log(`\n  ${checks.length - failed.length}/${checks.length} checks passed\n`);
  process.exit(failed.length ? 1 : 0);
})();
