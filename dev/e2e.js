'use strict';

// End-to-end test against the real thing: a real Chrome with the extension
// actually installed, on the real nytimes.com board, driven by trusted input.
//
//   node dev/e2e.js [--headful]
//
// Everything else in this repo tests a part. The unit suite tests the
// reasoning, the harness in dev/harness.html tests the page-reading code
// against a stand-in board. Neither proves the manifest is right, that the
// content script matches the URL NYT actually serves, or that chrome.storage
// works outside a stub. This does.
//
// It plays three guesses on today's puzzle in a throwaway profile that is
// not signed in, so the mistakes are spent in a browser profile that is
// deleted afterwards and touches nothing you own.
//
// The assertions deliberately do not depend on knowing the answers: what is
// being checked is that a verdict was reached at all, that it agrees with
// what the page did, and that it survived a reload.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');
const { packagedDir } = require('./packaged.js');
const { stopBrowser } = require('./stop.js');

const EXT_DIR = packagedDir();
const PORT = 9333 + (process.pid % 200);
const URL = 'https://www.nytimes.com/games/connections';
const REAL_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';



// Chrome derives an unpacked extension's id from the SHA-256 of its path.
function extensionId(dir) {
  const hash = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 32);
  return [...hash].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

const checks = [];
const check = (name, actual, expected) =>
  checks.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const checkThat = (name, ok, detail) => checks.push({ name, ok: !!ok, actual: detail });

async function openTab(url) {
  const target = await httpJson(PORT, `/json/new?${encodeURIComponent(url)}`, 'PUT');
  return connect(target.webSocketDebuggerUrl);
}

async function main() {
  const headful = process.argv.includes('--headful');
  const extLog = [];
  const chrome = findChrome();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'connections-e2e-'));
  const id = extensionId(EXT_DIR);

  console.log(`chrome:    ${chrome}`);
  console.log(`extension: ${id}`);
  console.log(`profile:   ${profile}\n`);

  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    `--load-extension=${EXT_DIR}`,
    `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    'about:blank',
  ];
  if (!headful) args.unshift('--headless=new');

  const proc = spawn(chrome, args, { stdio: 'ignore', detached: true });
  let page = null;

  try {
    await waitFor('chrome to accept connections', async () => {
      const v = await httpJson(PORT, '/json/version');
      return !!v;
    }, { timeout: 20000 });

    // 1. The extension is installed, not merely present on disk.
    const popup = await openTab(`chrome-extension://${id}/popup.html`);
    const popupTitle = await popup.evaluate('document.title');
    check('the extension is installed and its pages load', popupTitle, 'Connections Helper');

    // 2. The content script matches the URL NYT actually serves.
    page = await openTab('about:blank');
    // Before navigating, so the content script's execution context is seen
    // as it is created.
    await page.send('Runtime.enable');
    await page.send('Network.enable');
    page.on((m) => {
      if (m.method !== 'Runtime.consoleAPICalled') return;
      const text = (m.params.args || []).map((a) => a.value !== undefined ? a.value : (a.description || a.type)).join(' ');
      if (text.includes('connections-helper')) extLog.push(text.slice(0, 120));
    });
    await page.send('Emulation.setUserAgentOverride', { userAgent: REAL_UA });
    // A real desktop window. The default headless viewport is small enough
    // that the panel sits on top of the board.
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    });
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: URL });

    // A content script runs in its own world, so its globals cannot be read
    // from the page's. Everything below that touches the extension's state
    // goes through ext().
    const ext = async (expression) => {
      const contextId = await waitFor('the content script context',
        () => page.isolatedContext(), { timeout: 20000 });
      return page.evaluate(expression, { contextId });
    };

    // What the panel is showing on screen, as opposed to what the
    // extension has in memory. The complaint is that it does not update, so
    // the rendered rows are the thing to check.
    const panelRows = () => page.evaluate(`(() => {
      const host = document.getElementById('connections-helper-root');
      const root = host && host.shadowRoot;
      if (!root) return -1;
      return root.querySelectorAll('.tried .row').length;
    })()`);

    await waitFor('the content script to inject', async () =>
      (await ext("typeof globalThis.ConnectionsHelper !== 'undefined'")) === true);
    checkThat('the content script injected on nytimes.com', true, URL);

    // 3. Get past the splash screen. "Start solving now" on the same page
    //    goes to the bonus hub, so match Play exactly.
    await waitFor('the Play button', () =>
      page.evaluate(`!![...document.querySelectorAll('button')].find(b => /^play$/i.test(b.textContent.trim()))`));
    await page.clickElement(`[...document.querySelectorAll('button')].find(b => /^play$/i.test(b.textContent.trim()))`);

    await waitFor('the board', () =>
      page.evaluate(`[...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]')).length === 16`));

    // A fresh profile gets the how-to-play modal over the board, and it does
    // not always appear at the same moment, so dismissing once after the
    // board renders is not enough. Keep going until the first tile is
    // genuinely the thing at its own centre point.
    const whatCoversTile = (index = 0) => page.evaluate(`(() => {
      const tile = [...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'))[${index}];
      if (!tile) return 'no tile yet';
      const r = tile.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!top) return 'nothing rendered there';
      if (top === tile || tile.contains(top) || top.contains(tile)) return null;
      return top.tagName + '.' + String(top.className).slice(0, 40);
    })()`);

    // NYT shows a cookie consent wall in a fresh profile, and it covers the
    // board. Decline the non-essential ones rather than accepting.
    let cookiesDeclined = false;
    const declineCookies = async () => {
      if (cookiesDeclined) return false;
      const found = await page.evaluate(`(() => {
        const overlay = document.querySelector('.fides-modal-overlay, #fides-overlay');
        if (!overlay) return false;
        const reject = [...document.querySelectorAll('button, [role=button]')]
          .filter(b => b.getBoundingClientRect().width > 0)
          .find(b => /^reject all$/i.test(b.textContent.trim()));
        if (!reject) return false;
        reject.click();
        return true;
      })()`);
      if (found) { cookiesDeclined = true; await sleep(1200); }
      return found;
    };

    const tryDismiss = async () => {
      const declined = await declineCookies();
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

      // Clicked in the page rather than by coordinate: a dialog's close
      // button is often under another overlay's hit area, so a positional
      // click lands on the wrong thing. A button responds to a plain click
      // here, unlike the board's tiles.
      const clicked = await page.evaluate(`(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const buttons = [...document.querySelectorAll('button, [role="button"]')].filter(visible);

  // Match the wording first. The modal's wrapper covers the whole viewport,
  // so narrowing by element size throws away the very thing holding the
  // buttons, and matching "close" loosely picks up an unrelated banner.
  const byText = buttons.find((b) =>
    /^(let's play|got it|start playing|continue playing)$/i.test(b.textContent.trim()));
  if (byText) { byText.click(); return byText.textContent.trim(); }

  // Otherwise the dialog's own close control, and only inside the dialog.
  const dialog = document.querySelector('[class*="xwd__modal"], [role="dialog"]');
  if (dialog) {
    const close = [...dialog.querySelectorAll('button, [role="button"]')]
      .filter(visible)
      .find((b) => /close|dismiss/i.test(b.getAttribute('aria-label') || '')
                || /close/i.test(String(b.className)));
    if (close) { close.click(); return close.getAttribute('aria-label') || 'close'; }
  }
  return null;
})()`);
      if (clicked) await sleep(800);
      return clicked || (declined ? 'declined cookies' : null);
    };

    // Overlays can also turn up later, so this is used again before each
    // tile rather than only once here.
    const ensureClickable = async (index = 0, timeout = 30000) =>
      waitFor(`tile ${index} to be clickable`, async () => {
        const covering = await whatCoversTile(index);
        if (!covering) return 'clear';
        await tryDismiss();
        await sleep(500);
        return null;
      }, { timeout, step: 100 }).catch(async () => `covered by ${await whatCoversTile(index)}`);

    // The welcome dialog is reliably cleared by its own primary button, so
    // do that up front and report it, rather than relying on the generic
    // retry loop to stumble onto it.
    for (let attempt = 0; attempt < 5; attempt++) {
      const closed = await tryDismiss();
      console.log(`      dismiss attempt ${attempt + 1}: ${closed || 'nothing to close'}`);
      if (!closed) break;
      await sleep(1200);
    }

    const blocker = await ensureClickable(0);
    checkThat('the board is clickable, overlays dismissed', blocker === 'clear', blocker);

    // 4. The extension read the board correctly.
    const entry = await waitFor('the extension to attach', () =>
      ext('ConnectionsHelper.STATE.entry && { words: ConnectionsHelper.STATE.entry.words, guesses: ConnectionsHelper.STATE.entry.guesses.length }'));
    check('sixteen words captured from the real board', entry.words.length, 16);
    checkThat('no word came back doubled',
      entry.words.every((w) => w.length < 2 || w.slice(0, w.length / 2) !== w.slice(w.length / 2)),
      entry.words.slice(0, 4));
    checkThat('words look like words', entry.words.every((w) => /^[A-Z0-9'\- .&!?]+$/.test(w)), entry.words.slice(0, 4));

    // 5. Play one guess with trusted input and see whether a verdict lands.
    // The panel is injected into the page's own DOM, so unlike the
    // extension's globals this is visible from the page's world.
    const panelPresent = await page.evaluate(`(() => {
      const host = document.getElementById('connections-helper-root');
      return !!(host && host.shadowRoot && host.shadowRoot.querySelector('.panel'));
    })()`);
    checkThat('the panel rendered into the real page', panelPresent, panelPresent);

    const before = await ext(`({
      mistakes: ConnectionsHelper.mistakesRemaining(),
      tiles: ConnectionsHelper.boardWords().length,
      guesses: ConnectionsHelper.STATE.entry.guesses.length,
    })`);

    // Click each tile and confirm it actually took. A click that does not
    // register usually means something is sitting on top of the board, which
    // is worth failing loudly for rather than quietly submitting two words.
    const tileSel = (i) =>
      `[...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'))[${i}]`;
    const isChecked = (i) => page.evaluate(`${tileSel(i)}.querySelector('input').checked`);

    // One resilient click. The how-to-play modal can appear at any moment
    // and swallow a click, so each attempt clears whatever is on top and
    // then checks the tile actually took.
    const clickTile = async (i) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const clear = await ensureClickable(i, 15000);
        if (clear !== 'clear') continue;
        await page.clickElement(tileSel(i));
        await sleep(160);
        if (await isChecked(i)) return true;
        await page.clickElement(`${tileSel(i)}.querySelector('span')`).catch(() => {});
        await sleep(160);
        if (await isChecked(i)) return true;
      }
      return false;
    };

    // Positions are worked out against the board as it stands, never fixed
    // in advance. A guess that happens to be a whole group takes four tiles
    // away, and on the day the first pick was one, the fixed positions for
    // the next two pointed at tiles that were no longer there.
    const spread = async (offset) => {
      const total = await page.evaluate(`[...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]')).length`);
      const step = Math.max(1, Math.floor(total / 4));
      return [0, 1, 2, 3].map((k) => (k * step + offset) % total);
    };

    for (const i of await spread(0)) {
      if (!(await clickTile(i))) {
        const onTop = await whatCoversTile(i);
        throw new Error(`tile ${i} would not select; topmost element there is ${onTop}`);
      }
    }

    const picked = await ext('ConnectionsHelper.selectedWords()');
    check('four tiles actually selected by trusted input', picked.length, 4);

    await page.clickElement(`[...document.querySelectorAll('button')].find(b => /^submit$/i.test(b.textContent.trim()))`);

    const recorded = await waitFor('a verdict to be recorded', async () => {
      const g = await ext('ConnectionsHelper.STATE.entry.guesses');
      return g.length > before.guesses ? g[g.length - 1] : null;
    }, { timeout: 20000 });

    const rowsAfterFirst = await waitFor('the panel to show the first guess',
      async () => ((await panelRows()) >= 1 ? await panelRows() : null), { timeout: 10000 })
      .catch(async () => await panelRows());
    check('the panel redrew with the first guess', rowsAfterFirst, 1);

    checkThat('a verdict was reached, not left undetected', recorded.result !== 'unknown', recorded.result);
    checkThat('the verdict is a real one', ['correct', 'one_away', 'wrong'].includes(recorded.result), recorded.result);
    check('the recorded words are the ones submitted', recorded.words.slice().sort(), picked.slice().sort());

    // 6. The verdict agrees with what the page did.
    const after = await ext(`({
      mistakes: ConnectionsHelper.mistakesRemaining(),
      tiles: ConnectionsHelper.boardWords().length,
    })`);
    if (recorded.result === 'correct') {
      check('a correct guess took four tiles off the board', after.tiles, before.tiles - 4);
    } else {
      check('a miss cost exactly one mistake', after.mistakes, before.mistakes - 1);
    }

    // 7. It really reached chrome.storage, read back from the extension itself.
    const stored = await popup.evaluate(`(async () => {
      const d = await chrome.storage.local.get('puzzles');
      const all = (d && d.puzzles) || {};
      const key = Object.keys(all).sort().pop();
      return key ? { key, words: all[key].words.length, guesses: all[key].guesses } : null;
    })()`);
    checkThat('the guess reached extension storage', !!stored, stored && stored.key);
    if (stored) {
      check('storage holds the sixteen words', stored.words, 16);
      check('storage holds the first guess', stored.guesses.length, before.guesses + 1);
      check('with the same verdict', stored.guesses[stored.guesses.length - 1].result, recorded.result);
    }

    // 7b. Keep playing. One guess proves very little: the failure people
    //     actually hit is the second and third guess going unrecorded.
    const deselect = `[...document.querySelectorAll('button')].find(b => /deselect/i.test(b.textContent.trim()))`;
    const boardState = () => page.evaluate(`(() => {
      const tiles = [...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'));
      const d = ${deselect};
      const sub = [...document.querySelectorAll('button')].find(b => /^submit$/i.test(b.textContent.trim()));
      return JSON.stringify({
        tiles: tiles.length,
        selected: tiles.filter(l => l.querySelector('input').checked).length,
        deselectEnabled: !!d && !d.disabled,
        submitEnabled: !!sub && !sub.disabled,
      });
    })()`);

    const selectedIndices = () => page.evaluate(`(() => {
      const tiles = [...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]'));
      return tiles.map((l, i) => (l.querySelector('input').checked ? i : -1)).filter(i => i >= 0);
    })()`);
    const submitEnabled = () => page.evaluate(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => /^submit$/i.test(x.textContent.trim()));
      return !!b && !b.disabled;
    })()`);

    const playGuess = async (offset, label) => {
      // The four tiles stay selected after a miss and the board takes no
      // more than four, so the old ones have to be clicked off before new
      // ones will take. Deselect All is not always enabled, so do it by hand.
      for (let attempt = 0; attempt < 6; attempt++) {
        const on = await selectedIndices();
        if (!on.length) break;
        for (const i of on) {
          await ensureClickable(i, 15000);
          await page.clickElement(tileSel(i));
          await sleep(180);
        }
      }
      const leftOver = await selectedIndices();
      if (leftOver.length) return `could not clear the selection, ${leftOver.length} still on`;

      const countBefore = (await ext('ConnectionsHelper.STATE.entry.guesses')).length;
      const indices = await spread(offset);
      if (new Set(indices).size !== 4) return `could not pick four distinct tiles`;
      for (const i of indices) {
        if (!(await clickTile(i))) return `tile ${i} would not select`;
      }
      const picks = await ext('ConnectionsHelper.selectedWords()');
      if (picks.length !== 4) return `only ${picks.length} tiles selected`;
      if (!(await submitEnabled())) return 'the game would not accept that guess';

      await page.clickElement(`[...document.querySelectorAll('button')].find(b => /^submit$/i.test(b.textContent.trim()))`);
      try {
        const g = await waitFor(`a verdict for ${label}`, async () => {
          const all = await ext('ConnectionsHelper.STATE.entry.guesses');
          return all.length > countBefore ? all[all.length - 1] : null;
        }, { timeout: 25000 });
        return g.result;
      } catch (err) {
        return 'nothing recorded';
      }
    };

    const second = await playGuess(1, 'the second guess');
    checkThat('the second guess was recorded', ['correct', 'one_away', 'wrong'].includes(second), second);
    const rowsAfterSecond = await waitFor('the panel to show the second guess',
      async () => ((await panelRows()) >= 2 ? await panelRows() : null), { timeout: 10000 })
      .catch(async () => await panelRows());
    check('the panel redrew with the second guess', rowsAfterSecond, 2);

    const third = await playGuess(2, 'the third guess');
    checkThat('the third guess was recorded', ['correct', 'one_away', 'wrong'].includes(third), third);
    const rowsAfterThird = await waitFor('the panel to show the third guess',
      async () => ((await panelRows()) >= 3 ? await panelRows() : null), { timeout: 10000 })
      .catch(async () => await panelRows());
    check('the panel redrew with the third guess', rowsAfterThird, 3);

    const log = await ext('ConnectionsHelper.STATE.entry.guesses');
    check('all three guesses are in the log', log.length, before.guesses + 3);
    check('none of them were left undetected',
      log.filter((g) => g.result === 'unknown').length, 0);

    const storedAll = await popup.evaluate(`(async () => {
      const d = await chrome.storage.local.get('puzzles');
      const all = (d && d.puzzles) || {};
      const key = Object.keys(all).sort().pop();
      return key ? all[key].guesses.length : 0;
    })()`);
    check('and all three reached storage', storedAll, before.guesses + 3);

    // 7c. What the toolbar button does. The button itself cannot be pressed
    //     from here, so this calls the same thing it calls.
    const panelOpen = () => page.evaluate(`(() => {
      const root = document.getElementById('connections-helper-root').shadowRoot;
      return !root.querySelector('.panel').classList.contains('collapsed');
    })()`);

    checkThat('the panel is open to begin with', await panelOpen(), 'open');
    await ext('ConnectionsHelper.togglePanel()');
    await sleep(400);
    checkThat('the button closes it', !(await panelOpen()), 'closed');
    await ext('ConnectionsHelper.togglePanel()');
    await sleep(400);
    checkThat('and opens it again', await panelOpen(), 'open');

    // 8. The popup renders what was recorded. It was opened before the
    //    guess, so it needs reloading to see it.
    await popup.send('Page.navigate', { url: `chrome-extension://${id}/popup.html` });
    const history = await waitFor('the popup to render its history', async () => {
      const rows = await popup.evaluate(`(() => {
        const puzzles = [...document.querySelectorAll('.puzzle')];
        if (!puzzles.length) return null;
        return {
          puzzles: puzzles.length,
          guessRows: puzzles[0].querySelectorAll('.g').length,
          words: (puzzles[0].querySelector('.g .words') || {}).textContent || '',
          verdictColoured: !!puzzles[0].querySelector('.g .swatch'),
        };
      })()`);
      return rows;
    }, { timeout: 15000 });

    check('the popup lists the puzzle', history.puzzles, 1);
    check('and the guesses inside it', history.guessRows, before.guesses + 3);
    // Compared by containment, not by splitting on spaces: answers like
    // "ALICE WALKER" are one word of the puzzle and two of the string.
    checkThat('showing the words of the first one',
      picked.every((w) => history.words.includes(w)),
      `${history.words} vs ${picked.join(' / ')}`);
    checkThat('with its verdict colour', history.verdictColoured, history.verdictColoured);

    // Today's puzzle is unfinished, so practice must not offer it.
    await popup.evaluate(`document.querySelector('[data-tab="practice"]').click()`);
    await sleep(600);
    const practice = await popup.evaluate(`(() => ({
      options: document.querySelectorAll('.picker button').length,
      saysEmpty: !!document.querySelector('#practice .empty'),
    }))()`);
    check('practice offers nothing while the puzzle is unfinished', practice.options, 0);
    checkThat('and says why', practice.saysEmpty, practice.saysEmpty);

    // 9. Reloading the real page resumes rather than starting over.
    await page.send('Page.navigate', { url: URL });
    await waitFor('the content script after reload', async () =>
      (await ext("typeof globalThis.ConnectionsHelper !== 'undefined'")) === true);
    await waitFor('the board after reload', async () => {
      const playing = await page.evaluate(`[...document.querySelectorAll('label')].filter(l => l.querySelector('input[type="checkbox"]')).length > 0`);
      if (playing) return true;
      const btn = await page.evaluate(`!![...document.querySelectorAll('button')].find(b => /^(play|continue)$/i.test(b.textContent.trim()))`);
      if (btn) await page.clickElement(`[...document.querySelectorAll('button')].find(b => /^(play|continue)$/i.test(b.textContent.trim()))`);
      return false;
    }, { timeout: 25000 });

    const resumed = await waitFor('the extension to re-attach', () =>
      ext('ConnectionsHelper.STATE.entry && ConnectionsHelper.STATE.entry.guesses.length'));
    check('a reload resumed the same puzzle', resumed, before.guesses + 3);

    const storedAfter = await popup.evaluate(`(async () => {
      const d = await chrome.storage.local.get('puzzles');
      return Object.keys((d && d.puzzles) || {}).length;
    })()`);
    check('no second record was created', storedAfter, 1);

    // Not everybody plays on a wide screen. The panel sits beside the board
    // and shrinks to what is left, so the sizes worth checking are the ones
    // where there is not much left.
    const MEASURE = `(() => {
  const host = document.getElementById('connections-helper-root');
  if (!host || !host.shadowRoot) return JSON.stringify({ error: 'no panel' });
  const panel = host.shadowRoot.querySelector('.panel');
  const tile = [...document.querySelectorAll('label')]
    .find((l) => l.querySelector('input[type="checkbox"]'));
  if (!panel || !tile) return JSON.stringify({ error: 'nothing to measure' });

  const board = tile.closest('div[class*="ards"], div[class*="rid"]') || tile.parentElement;
  const p = panel.getBoundingClientRect();
  const b = board.getBoundingClientRect();
  return JSON.stringify({
    collapsed: panel.classList.contains('collapsed'),
    overlaps: p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top,
    offScreenRight: p.right > window.innerWidth + 1,
    width: Math.round(p.width),
    viewport: window.innerWidth,
  });
})()`;
    for (const width of [1280, 1100, 900]) {
      await page.send('Emulation.setDeviceMetricsOverride',
        { width, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(1200);
      const layout = JSON.parse(await page.evaluate(MEASURE));
      checkThat(`at ${width}px the panel keeps off the board`,
        !layout.error && !layout.overlaps, JSON.stringify(layout));
      checkThat(`at ${width}px it stays on screen`,
        !layout.error && !layout.offScreenRight, JSON.stringify(layout));
    }
  } catch (err) {
    checks.push({ name: 'run failed', ok: false, actual: err.message });
  } finally {
    stopBrowser(proc, profile);
  }

  if (extLog.length) {
    console.log('\n  what the extension logged:');
    extLog.forEach((line) => console.log(`    ${line}`));
    console.log('');
  }

  const failed = checks.filter((c) => !c.ok);
  for (const c of checks) {
    console.log(`  ${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}`);
    if (!c.ok) console.log(`          wanted ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`);
  }
  console.log(`\n  ${checks.length - failed.length}/${checks.length} checks passed\n`);
  process.exit(failed.length ? 1 : 0);
}

main();
