'use strict';

// Where to find a Chrome to drive.
//
// Set CHROME_PATH to point at one directly. Otherwise the usual install
// locations are tried, then the place `npx puppeteer` puts Chrome for
// Testing.

const fs = require('fs');
const os = require('os');
const path = require('path');

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(os.homedir(), '.cache/puppeteer/chrome/chrome-linux64/chrome'),
  ].filter(Boolean);

  const found = candidates.find((p) => {
    try { return fs.existsSync(p); } catch (err) { return false; }
  });

  if (!found) {
    throw new Error(
      'no Chrome found. Install one, or set CHROME_PATH to the binary:\n'
      + '  CHROME_PATH=/path/to/chrome node dev/e2e.js');
  }
  return found;
}

module.exports = { findChrome };
