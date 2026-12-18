'use strict';

// Reads the colours, type and shapes straight off NYT's Connections page, so
// that tokens.js holds their values rather than my guesses at them.
//
//   node dev/extract-styles.js
//
// Run it again if the game is ever restyled and the panel starts looking
// like a foreign object on their board. It prints what tokens.js should say
// and writes the full dump, 500-odd custom properties, to /tmp for digging
// through.

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { httpJson, connect, sleep, waitFor } = require('./cdp.js');
const { findChrome } = require('./chrome.js');

const PORT = 9555;
const URL = 'https://www.nytimes.com/games/connections';
const CHROME = findChrome();

(async () => {
  if (!CHROME) throw new Error('no Chrome binary found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'nyt-styles-'));
  const proc = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore', detached: true });

  try {
    await waitFor('chrome', async () => await httpJson(PORT, '/json/version'), { timeout: 20000 });
    const target = await httpJson(PORT, `/json/new?${encodeURIComponent(URL)}`, 'PUT');
    const page = await connect(target.webSocketDebuggerUrl);
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    });
    await sleep(6000);

    // The board only exists after Play, and a fresh profile gets the
    // how-to-play modal on top of it.
    await page.clickElement(`[...document.querySelectorAll('button')].find(b => /^play$/i.test(b.textContent.trim()))`);
    await sleep(2500);
    for (let i = 0; i < 4; i++) {
      if (!(await page.evaluate(`!!document.querySelector('[class*="modal"], [role="dialog"]')`))) break;
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await sleep(800);
    }

    const dump = await page.evaluate(`(() => {
      const styleOf = (el, props) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        return Object.fromEntries(props.map((k) => [k, cs[k]]));
      };
      const box = ['backgroundColor','color','fontFamily','fontSize','fontWeight','borderRadius','borderWidth','borderColor','width','height','textTransform'];
      const tile = [...document.querySelectorAll('label')].filter((l) => l.querySelector('input[type=checkbox]'))[0];
      const button = (re) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent.trim()));

      // Every custom property declared anywhere in their stylesheets.
      const vars = {};
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch (e) { continue; }
        for (const rule of rules || []) {
          if (!rule.style) continue;
          for (const name of rule.style) {
            if (name.startsWith('--')) vars[name] = rule.style.getPropertyValue(name).trim();
          }
        }
      }
      return {
        font: getComputedStyle(document.body).fontFamily,
        tile: styleOf(tile, box),
        submit: styleOf(button(/^submit$/i), box),
        shuffle: styleOf(button(/^shuffle$/i), box),
        vars,
      };
    })()`);

    fs.writeFileSync('/tmp/nyt-connections-styles.json', JSON.stringify(dump, null, 1));

    const v = dump.vars;
    const want = [
      'connections-lightest-beige', 'connections-darkest-beige',
      'connections-yellow', 'connections-green', 'connections-blue', 'connections-maroon',
      'dark-black', 'cool-gray', 'dark-gray', 'gray2', 'gray', 'extra-light-gray', 'white',
    ];
    console.log(`font:   ${dump.font}`);
    console.log(`tile:   ${dump.tile.backgroundColor} text ${dump.tile.color} ${dump.tile.fontSize}/${dump.tile.fontWeight} radius ${dump.tile.borderRadius}`);
    console.log(`button: ${dump.shuffle.backgroundColor} border ${dump.shuffle.borderColor} radius ${dump.shuffle.borderRadius} ${dump.shuffle.fontSize}/${dump.shuffle.fontWeight}`);
    console.log(`submit when disabled: text ${dump.submit.color} border ${dump.submit.borderColor}`);
    console.log('');
    console.log('variables tokens.js is built from:');
    for (const name of want) {
      if (v['--' + name]) console.log(`  --${name} = ${v['--' + name]}`);
    }
    console.log('');
    console.log(`full dump (${Object.keys(v).length} variables): /tmp/nyt-connections-styles.json`);
  } finally {
    try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) { /* already gone */ }
    try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (e) { /* best effort */ }
  }
})();
