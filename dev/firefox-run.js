'use strict';

// Installs this extension into Firefox as a temporary add-on and opens the
// Connections board with it live.
//
//   node dev/firefox-run.js            launch a fresh Firefox and show it
//   node dev/firefox-run.js --check    also verify the panel is working
//   node dev/firefox-run.js --port N   attach to a Firefox already running
//                                      with --start-debugger-server N
//
// Release Firefox will not install an unsigned extension permanently, so
// temporary is the only option, the same route about:debugging offers.
//
// Firefox unloads a temporary add-on the moment the debugging connection
// that installed it closes. So this process stays alive holding that
// connection open for as long as the window is meant to be used. Closing it
// kills the extension, and because the panel it already put on the page
// stays there, the result looks like a working panel that has frozen.
//
// Unless told to attach, it starts its own Firefox on a throwaway profile
// and deletes it afterwards. That matters for testing: each run gets a fresh
// puzzle with four mistakes to spend, so this can be run as often as needed
// rather than once a day. It also never touches your real profile, history
// or sign-ins.
//
// The check looks for the panel in the page's DOM rather than for the
// extension's own globals, because a content script runs in a separate
// sandbox that page-world evaluation cannot see. That trips people up: it
// looks exactly like the extension failing to load when it is fine.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { connect, installTemporaryAddon, evaluateJS, currentTarget } = require('./firefox-rdp.js');

const portArg = process.argv.indexOf('--port');
const ATTACH = portArg !== -1;
const PORT = ATTACH ? Number(process.argv[portArg + 1]) : 6100 + (process.pid % 300);
// Normally the unpacked folder, but --from takes a packaged .xpi instead,
// which is how the downloadable build gets checked before it is handed out.
const fromArg = process.argv.indexOf('--from');
const EXT = fromArg !== -1
  ? path.resolve(process.argv[fromArg + 1])
  : path.resolve(__dirname, '..');
const URL = 'https://www.nytimes.com/games/connections';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Firefox may live outside this container, in which case it is reached
// through the host helper. See NOTES.md.
function firefoxCommand() {
  const usual = [process.env.FIREFOX_PATH, '/usr/bin/firefox', '/usr/local/bin/firefox',
    '/snap/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'].filter(Boolean);
  for (const direct of usual) {
    if (fs.existsSync(direct)) return { cmd: direct, args: [] };
  }
  if (fs.existsSync('/run/host/usr/bin/firefox') && fs.existsSync('/usr/bin/distrobox-host-exec')) {
    return { cmd: '/usr/bin/distrobox-host-exec', args: ['/usr/bin/firefox'] };
  }
  throw new Error('no Firefox found; pass --port to attach to one you started yourself');
}

// Kept under the home directory because that is shared with the host, so
// the path means the same thing to a Firefox running outside the container.
function makeProfile() {
  const cache = path.join(os.homedir(), '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, 'connections-ff-'));
  fs.writeFileSync(path.join(dir, 'user.js'), [
    'user_pref("devtools.debugger.remote-enabled", true);',
    'user_pref("devtools.chrome.enabled", true);',
    'user_pref("devtools.debugger.prompt-connection", false);',
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("browser.startup.homepage", "about:blank");',
    '',
  ].join('\n'));
  return dir;
}

async function waitFor(label, fn, { timeout = 30000, step = 500 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    let value;
    try { value = await fn(); } catch (err) { value = null; }
    if (value) return value;
    await sleep(step);
  }
}

// The add-on lives only as long as this connection, so wait here until
// Firefox goes away rather than returning and killing it.
function holdOpen(firefox, profile, client) {
  return new Promise((resolve) => {
    const finish = () => {
      client.close();
      if (profile) {
        try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (err) { /* best effort */ }
      }
      resolve();
    };
    if (firefox) firefox.on('exit', finish);
    process.on('SIGINT', finish);
    process.on('SIGTERM', finish);
  });
}

(async () => {
  let firefox = null;
  let profile = null;

  if (!ATTACH) {
    const { cmd, args } = firefoxCommand();
    profile = makeProfile();
    console.log(`fresh profile: ${profile}`);
    firefox = spawn(cmd, [...args, '--no-remote', '--profile', profile,
      '--start-debugger-server', String(PORT), 'about:blank'],
      { stdio: 'ignore' });
    // Firefox needs a moment before the socket accepts anything.
    for (let attempt = 0; attempt < 40; attempt++) {
      await sleep(500);
      try { const probe = await connect(PORT); probe.close(); break; } catch (err) { /* not yet */ }
    }
  }

  const client = await connect(PORT);

  const { addon } = await installTemporaryAddon(client, EXT);
  console.log(`installed ${addon.id || 'the extension'} as a temporary add-on`);

  let { frame } = await currentTarget(client);
  await evaluateJS(client, frame.consoleActor, `location.href = ${JSON.stringify(URL)}`);
  await sleep(6000);
  ({ frame } = await currentTarget(client));

  const evaluate = (text) => evaluateJS(client, frame.consoleActor, text);

  await waitFor('the page', async () => (await evaluate('document.readyState')) === 'complete');

  // Past the splash. "Start solving now" on the same page goes somewhere
  // else entirely, so match Play exactly.
  await evaluate(`(() => {
    const play = [...document.querySelectorAll('button')].find(b => /^play$/i.test(b.textContent.trim()));
    if (play) play.click();
    return !!play;
  })()`);
  await sleep(2500);

  // A fresh profile gets the how-to-play modal over the board.
  for (let attempt = 0; attempt < 4; attempt++) {
    const dismissed = await evaluate(`(() => {
      const root = [...document.querySelectorAll('[class*="modal"], [role="dialog"]')]
        .find(el => el.getBoundingClientRect().width > 0);
      if (!root) return false;
      const buttons = [...root.querySelectorAll('button, [role="button"]')]
        .filter(b => b.getBoundingClientRect().width > 0);
      const named = buttons.find(b => /^(play|got it|continue|start|ok|close|skip)$/i.test(b.textContent.trim()))
        || buttons.find(b => /close|dismiss/i.test(b.getAttribute('aria-label') || ''))
        || buttons[buttons.length - 1];
      if (named) { named.click(); return true; }
      return false;
    })()`);
    if (!dismissed) break;
    await sleep(900);
  }

  if (!process.argv.includes('--check')) {
    console.log('the board is open with the extension running');
    console.log('holding the connection open; the add-on is unloaded if this exits');
    if (profile) console.log('close Firefox when you are done and the profile is removed');
    await holdOpen(firefox, profile, client);
    return;
  }

  const state = await waitFor('the panel to appear', async () => evaluate(`(() => {
    const host = document.getElementById('connections-helper-root');
    const panel = host && host.shadowRoot && host.shadowRoot.querySelector('.panel');
    if (!panel) return null;
    const tiles = [...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'));
    return JSON.stringify({
      tiles: tiles.length,
      title: host.shadowRoot.querySelector('.head .title').textContent,
      collapsed: panel.classList.contains('collapsed'),
      font: getComputedStyle(panel).fontFamily,
      words: tiles.slice(0, 3).map(l => l.querySelector('input').getAttribute('aria-label')),
    });
  })()`));

  const found = JSON.parse(state);
  console.log(`panel is on the page, titled "${found.title.trim()}"`);
  console.log(`board has ${found.tiles} tiles, first three read ${found.words.join(', ')}`);
  console.log(`panel font resolves to ${found.font}`);
  console.log(`panel starts ${found.collapsed ? 'collapsed, the window is too narrow for both' : 'open'}`);

  if (found.collapsed) {
    await evaluate(`document.getElementById('connections-helper-root').shadowRoot.querySelector('.head').click()`);
    await sleep(600);
  }

  const layout = JSON.parse(await evaluate(`(() => {
    const host = document.getElementById('connections-helper-root');
    const panel = host.shadowRoot.querySelector('.panel');
    const rect = panel.getBoundingClientRect();
    const tiles = [...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'));
    const boardRight = tiles.reduce((max, t) => Math.max(max, t.getBoundingClientRect().right), 0);
    const grid = host.shadowRoot.querySelector('.remaining');
    return JSON.stringify({
      width: Math.round(rect.width),
      clearOfBoard: Math.round(rect.left - boardRight),
      columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      wordTiles: host.shadowRoot.querySelectorAll('.remaining .tile').length,
    });
  })()`));
  console.log(`panel is ${layout.width}px wide and clears the board by ${layout.clearOfBoard}px`);
  console.log(`unsolved words are a ${layout.columns} column grid of ${layout.wordTiles} tiles`);

  if (!process.argv.includes('--close') && firefox) {
    console.log('holding the connection open; the add-on is unloaded if this exits');
    await holdOpen(firefox, profile, client);
    return;
  }

  client.close();

  if (process.argv.includes('--close') && firefox) {
    try { process.kill(-firefox.pid, 'SIGKILL'); } catch (err) { /* already gone */ }
    if (profile) { try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (err) { /* best effort */ } }
    console.log('closed, profile removed');
  } else if (profile) {
    console.log(`window left open; its profile is ${profile}`);
  }
})().catch((err) => { console.log('FAILED:', err.message); process.exit(1); });
