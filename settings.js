'use strict';

// What the user has chosen, kept alongside the puzzles in local storage so
// it survives a reload and is the same in the panel and the popup.
//
// Reads are cached after the first one: the panel asks for settings on every
// render, and that should not be a storage round trip each time.

(function (root) {
  const DEFAULTS = {
    theme: 'light',      // 'light' | 'dark'
    openOnLoad: true,    // whether the panel starts open rather than collapsed
  };

  let cached = null;

  async function read() {
    if (cached) return cached;
    const store = root.ConnectionsStorage;
    if (!store) return { ...DEFAULTS };
    let saved = null;
    try {
      const data = await store.get('settings');
      saved = data && data.settings;
    } catch (err) {
      saved = null;   // a storage problem must not cost the user their panel
    }
    cached = { ...DEFAULTS, ...(saved || {}) };
    return cached;
  }

  async function write(changes) {
    const next = { ...(await read()), ...changes };
    cached = next;
    const store = root.ConnectionsStorage;
    if (store) {
      try { await store.set({ settings: next }); } catch (err) { /* reported elsewhere */ }
    }
    return next;
  }

  // What is known right now, for code that cannot wait, such as a render.
  const current = () => cached || { ...DEFAULTS };

  root.ConnectionsSettings = { DEFAULTS, read, write, current };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DEFAULTS, read, write, current };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
