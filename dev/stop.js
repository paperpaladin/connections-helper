'use strict';

// Stops a browser a test started, and does not return until it is gone.
//
// Killing the process group is not enough on its own. Firefox reparents
// itself away from the launcher, so the group kill lands on a process that
// has already exited while the real one keeps running. Two of those, left
// over from earlier runs, were holding 600MB between them on a machine
// with 15GB, and the next run failed to attach because of it.
//
// The profile path is unique to the run, so it is a safe thing to match on
// and will never find somebody else's browser. The directory is removed
// only once nothing is using it, which is also why the old cleanup left
// directories behind: it raced the browser's own shutdown.

const { execSync, execFileSync } = require('child_process');

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function running(profile) {
  try {
    return execFileSync('pgrep', ['-f', profile], { encoding: 'utf8' })
      .split('\n').map((line) => line.trim()).filter(Boolean);
  } catch (err) {
    return [];               // pgrep exits non-zero when nothing matches
  }
}

function stopBrowser(child, profile, { waitMs = 8000 } = {}) {
  if (child && child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch (err) { /* already gone */ }
    try { process.kill(child.pid, 'SIGKILL'); } catch (err) { /* already gone */ }
  }

  const deadline = Date.now() + waitMs;
  let left = running(profile);
  while (left.length && Date.now() < deadline) {
    for (const pid of left) {
      try { process.kill(Number(pid), 'SIGKILL'); } catch (err) { /* already gone */ }
    }
    sleep(250);
    left = running(profile);
  }

  try { execSync(`rm -rf ${JSON.stringify(profile)}`); } catch (err) { /* best effort */ }
  return left.length === 0;
}

module.exports = { stopBrowser };
