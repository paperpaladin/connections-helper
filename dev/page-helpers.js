// Injected into the page by dev/firefox-play.js. Firefox's debugging
// protocol can evaluate JavaScript but cannot send real input, so clicks are
// dispatched as a full pointer sequence: the game ignores a bare .click().
window.__ch = {
  press(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, button: 0,
                clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  },
  tiles() {
    return [...document.querySelectorAll('label')].filter((l) => l.querySelector('input[type="checkbox"]'));
  },
  selectedIndices() {
    return this.tiles().map((l, i) => (l.querySelector('input').checked ? i : -1)).filter((i) => i >= 0);
  },
  clearSelection() {
    for (let round = 0; round < 6; round++) {
      const on = this.selectedIndices();
      if (!on.length) break;
      on.forEach((i) => this.press(this.tiles()[i]));
    }
    return this.selectedIndices().length;
  },
  pick(indices) {
    indices.forEach((i) => this.press(this.tiles()[i]));
    return this.selectedIndices().length;
  },
  submit() {
    const b = [...document.querySelectorAll('button')].find((x) => /^submit$/i.test(x.textContent.trim()));
    if (!b || b.disabled) return 'submit unavailable';
    this.press(b);
    return 'submitted';
  },
  panel() {
    const host = document.getElementById('connections-helper-root');
    const root = host && host.shadowRoot;
    if (!root) return JSON.stringify({ present: false });
    const rows = [...root.querySelectorAll('.tried .row')];
    const trouble = root.querySelector('.banner.trouble');
    return JSON.stringify({
      present: true,
      rows: rows.length,
      entries: rows.map((r) => ({
        verdict: (r.querySelector('select') || {}).value,
        words: (r.querySelector('.words') || {}).textContent,
      })),
      mistakes: (root.querySelector('.head .meta') || {}).textContent,
      storageProblem: trouble && !trouble.hidden,
      heading: (root.querySelector('.solved-heading') || {}).textContent,
      groups: [...root.querySelectorAll('.solved')].map((g) => ({
        name: (g.querySelector('.solved-name') || {}).textContent || null,
        words: (g.querySelector('.solved-words') || {}).textContent,
        colour: g.style.background || null,
      })),
    });
  },
  // The splash says Play on a fresh board and Continue on a game already
  // under way. "Start solving now" on the same page goes somewhere else.
  start() {
    const b = [...document.querySelectorAll('button')]
      .find((x) => /^(play|continue)$/i.test(x.textContent.trim()));
    if (!b) return 'no start button';
    b.click();
    return b.textContent.trim();
  },
  // The panel's own controls, read and pressed from the page the way a
  // person would.
  panelControls() {
    const host = document.getElementById('connections-helper-root');
    const root = host && host.shadowRoot;
    if (!root) return JSON.stringify({ present: false });
    return JSON.stringify({
      present: true,
      theme: host.getAttribute('data-theme') || 'light',
      themeLabel: (root.querySelector('.theme') || {}).ariaLabel
        || (root.querySelector('.theme') && root.querySelector('.theme').getAttribute('aria-label')),
      settingsOpen: (() => {
        const section = root.querySelector('.settings');
        return !!section && getComputedStyle(section).display !== 'none';
      })(),
      guessesVisible: (() => {
        const tried = root.querySelector('.tried');
        return !!tried && getComputedStyle(tried.closest('section')).display !== 'none';
      })(),
      title: (root.querySelector('.title') || {}).textContent,
      background: getComputedStyle(root.querySelector('.panel')).backgroundColor,
    });
  },
  pressTheme() {
    const root = document.getElementById('connections-helper-root').shadowRoot;
    root.querySelector('.theme').click();
    return 'pressed';
  },
  pressGear() {
    const root = document.getElementById('connections-helper-root').shadowRoot;
    root.querySelector('.gear').click();
    return 'pressed';
  },
  dismiss() {
    let did = 0;
    // The cookie consent wall covers the board in a fresh profile. Decline
    // the non-essential cookies rather than accepting them.
    if (document.querySelector('.fides-modal-overlay, #fides-overlay')) {
      const reject = [...document.querySelectorAll('button, [role=button]')]
        .filter((b) => b.getBoundingClientRect().width > 0)
        .find((b) => /^reject all$/i.test(b.textContent.trim()));
      if (reject) { reject.click(); did += 1; }
    }
    const closed = (() => {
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
})();
    if (closed) did += 1;

    document.querySelectorAll('iframe').forEach((f) => {
      const src = f.getAttribute('src') || '';
      if (src.includes('accounts.google') || src.includes('gsi')) { f.style.display = 'none'; did += 1; }
    });
    return did;
  },
};
'__ch ready'
