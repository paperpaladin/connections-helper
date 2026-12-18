'use strict';

// Local storage, reached the same way from the content script and the popup.
//
// There are two calling conventions in the wild. Firefox's `browser.*`
// returns promises and its `chrome.*` takes callbacks; Chrome's MV3
// `chrome.*` returns promises. The code prefers `browser` and would get
// promises in both, but the failure mode if that assumption is ever wrong
// is the worst kind:
// `await` on a callback-style call yields undefined, so every read looks
// like an empty store and every guess is quietly lost.
//
// So rather than assume, it asks once, with a read, and then uses whichever
// convention it got.

(function (root) {
  const api = root.browser || root.chrome;
  const local = api && api.storage && api.storage.local;

  if (!local) {
    root.ConnectionsStorage = null;
    return;
  }

  let usesPromises = null;

  async function detect() {
    if (usesPromises !== null) return usesPromises;
    const returned = local.get(null);
    usesPromises = !!(returned && typeof returned.then === 'function');
    // Settle the probe so it cannot surface as an unhandled rejection.
    if (usesPromises) await returned.catch(() => {});
    return usesPromises;
  }

  async function call(method, argument) {
    if (await detect()) return local[method](argument);
    return new Promise((resolve, reject) => {
      local[method](argument, (result) => {
        const failure = api.runtime && api.runtime.lastError;
        if (failure) reject(new Error(failure.message));
        else resolve(result);
      });
    });
  }

  root.ConnectionsStorage = {
    get: (key) => call('get', key),
    set: (items) => call('set', items),
    // Exposed for the harness, which checks both conventions work.
    style: () => usesPromises,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
