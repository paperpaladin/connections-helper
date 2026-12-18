'use strict';
// Stands in for chrome.storage.local, backed by localStorage so that stored
// guesses survive a page reload - which is the thing the resume test needs
// to prove. Loaded before the extension scripts.
(function () {
  const KEY = 'connections-helper-test-store';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const write = (o) => localStorage.setItem(KEY, JSON.stringify(o));

  // Two conventions, so both paths through storage.js get exercised:
  //
  //   ?storage=callback   Firefox's chrome.* style, callbacks, no return
  //   (default)           Chrome MV3 style, promises
  //
  // The callback one is the path a promise-only stub would never reach,
  // which is exactly why it is worth emulating.
  const mode = new URLSearchParams(location.search).get('storage');
  const callbackStyle = mode === 'callback';
  // ?storage=flaky fails one write, the way a write in flight does when the
  // extension is reloaded underneath it. It fails the second write rather
  // than the first, because the first is the one that creates the puzzle
  // record before any guess has been made.
  let writesSeen = 0;

  const getNow = (k) => {
    const all = read();
    if (k == null) return all;
    const keys = Array.isArray(k) ? k : [k];
    const out = {};
    keys.forEach((n) => { if (n in all) out[n] = all[n]; });
    return out;
  };
  const setNow = (obj) => {
    writesSeen += 1;
    if (mode === 'flaky' && writesSeen === 2) throw new Error('storage went away');
    write({ ...read(), ...obj });
  };

  globalThis.chrome = callbackStyle
    ? {
        storage: {
          local: {
            get(k, cb) { const v = getNow(k); if (cb) setTimeout(() => cb(v), 0); },
            set(obj, cb) { setNow(obj); if (cb) setTimeout(() => cb(), 0); },
            clear(cb) { localStorage.removeItem(KEY); if (cb) setTimeout(() => cb(), 0); },
          },
        },
        runtime: {},
      }
    : {
        storage: {
          local: {
            async get(k) { return getNow(k); },
            async set(obj) { setNow(obj); },
            async clear() { localStorage.removeItem(KEY); },
          },
        },
        runtime: {},
      };

  globalThis.__clearStore = () => localStorage.removeItem(KEY);

  // Each run starts from an empty store unless the URL says otherwise. This
  // has to happen here, before the extension loads and attaches - clearing
  // afterwards leaves it holding an entry it already created, which silently
  // breaks whatever scenario runs next.
  if (!new URLSearchParams(location.search).has('keep')) globalThis.__clearStore();
})();
