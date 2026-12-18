'use strict';

// Hands back a directory holding the Chrome package, freshly built.
//
// The tests used to load the source tree, which meant the thing being
// tested was not the thing being shipped. A stale package once passed a
// whole run that way.

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function packagedDir() {
  execFileSync('python3', [path.join(ROOT, 'dev', 'package.py')], { stdio: 'pipe' });

  const zip = path.join(ROOT, 'dist', 'connections-helper-chrome.zip');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-pkg-'));
  execFileSync('unzip', ['-q', zip, '-d', out]);

  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  if (!manifest.background.service_worker || manifest.browser_specific_settings) {
    throw new Error('the Chrome package does not carry a Chrome manifest');
  }
  return out;
}

module.exports = { packagedDir };
