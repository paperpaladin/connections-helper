'use strict';

// The on-page panel. This is only a view: it reads what content.js has
// already recorded and offers corrections. Nothing here is required for a
// guess to be remembered.
//
// Content ranking, decided before any of this was styled:
//   primary    - the guesses you have already tried, and what they imply
//   secondary  - what has been ruled out, which words are still unsolved
//   tertiary   - solved groups, and the manual fallback for recording a guess
// One emphasized element: a group core confirmed by more than one one-away
// result. Everything else is deliberately quieter so that it can stand out.

(function () {
  const CH = globalThis.ConnectionsHelper;
  const D = globalThis.Deduce;
  if (!CH || !D) return;

  const LABEL = { correct: 'Correct', one_away: 'One away', wrong: 'Wrong', unknown: 'Not detected' };

  const icon = (paths) =>
    `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const SUN = icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>');
  const MOON = icon('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>');
  const CLOSE = icon('<path d="M18 6 6 18M6 6l12 12"/>');
  const GEAR = icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H1a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 2.6 7a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H7a1.7 1.7 0 0 0 1-1.5V1a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V7a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');


  // Icons are fixed strings in this file, parsed into nodes and put in
  // place, so that nothing here assigns markup to innerHTML.
  const setIcon = (element, svg) => {
    const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild;
    element.replaceChildren(document.importNode(parsed, true));
  };

  const Settings = globalThis.ConnectionsSettings;
  let settings = Settings ? Settings.current() : { theme: 'light', openOnLoad: true };

  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }

.panel {
  position: fixed; top: 76px; right: var(--sp-4);
  /* Percent, not vw: vw counts the scrollbar, which pushed the panel off the
     left edge of a narrow window by the scrollbar's width. */
  width: 360px; max-width: calc(100% - var(--sp-5) - var(--sp-2));
  max-height: 84vh; display: flex; flex-direction: column;
  background: var(--bg); color: var(--ink);
  z-index: 2147483000;
  border: 1px solid var(--line); border-radius: var(--r-card);
  box-shadow: var(--shadow);
  font: var(--w-normal) var(--t-sm)/1.45 var(--font);
}

.head {
  display: flex; align-items: center; gap: var(--sp-1);
  padding: var(--sp-2) var(--sp-3) var(--sp-2) var(--sp-4);
  border-bottom: 1px solid var(--line);
  border-radius: var(--r-card) var(--r-card) 0 0;
}
/* The title is the collapse control. It is a button in its own right so
   that the header can hold other buttons beside it, which nesting would
   not allow. */
.head .toggle {
  display: flex; align-items: center; gap: var(--sp-2); flex: 1; min-width: 0;
  border: 0; background: transparent; color: inherit; font: inherit;
  text-align: left; padding: var(--sp-1) 0; cursor: pointer; user-select: none;
  border-radius: var(--r-tile);
}
.head .toggle:hover { background: transparent; }
.head .title {
  flex: 1; font-size: var(--t-base); font-weight: var(--w-bold);
  letter-spacing: .01em;
}
.head .chev { color: var(--ink-3); font-size: var(--t-label); width: 10px; text-align: center; }
.head .meta { font-size: var(--t-sm); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.head .meta.alert { color: var(--ink); font-weight: var(--w-medium); }
.icon-button {
  display: flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; flex: none; padding: 0;
  border: 1px solid transparent; border-radius: 50%;
  background: transparent; color: var(--ink-3); cursor: pointer;
}
.icon-button:hover { color: var(--ink); background: var(--surface); }

.body { overflow-y: auto; padding: 0 var(--sp-4) var(--sp-4); }
.panel.collapsed .body { display: none; }

section { margin-top: var(--sp-4); }
h2 {
  font-size: var(--t-label); font-weight: var(--w-medium);
  text-transform: uppercase; letter-spacing: .06em;
  color: var(--ink-3); margin: 0 0 var(--sp-2);
}
h2 .count { font-weight: var(--w-normal); }
.note { color: var(--ink-3); font-size: var(--t-sm); margin: 0 0 var(--sp-2); line-height: 1.5; }
.empty { color: var(--ink-3); font-size: var(--t-sm); }

/* A guess reads as its verdict colour, taken from the game's own four
   category colours, with the wording beside it so the colour is never
   carrying the meaning on its own. */
.row {
  display: flex; align-items: center; gap: var(--sp-2);
  padding: var(--sp-1) 0; border-top: 1px solid var(--line);
}
.row:first-child { border-top: 0; }
.row .swatch {
  width: 14px; height: 14px; flex: none; border-radius: 3px;
  background: var(--line);
}
.row.correct .swatch { background: var(--correct); }
.row.one_away .swatch { background: var(--one-away); }
.row.wrong .swatch { background: var(--wrong); }
.row.unknown .swatch { background: var(--unknown); }
.row .words {
  flex: 1; min-width: 0; font-weight: var(--w-medium);
  letter-spacing: .02em; text-transform: uppercase; font-size: var(--t-label);
}
.row.unknown {
  background: var(--surface); border-radius: var(--r-tile);
  margin: 0 calc(var(--sp-1) * -1); padding: var(--sp-1); border-top-color: transparent;
}

.banner {
  background: var(--surface); border-radius: var(--r-tile);
  padding: var(--sp-2) var(--sp-3); margin-bottom: var(--sp-2);
  font-size: var(--t-sm); color: var(--ink); line-height: 1.5;
}
.banner b { font-weight: var(--w-bold); }
.banner.notice { background: var(--cat-3); }
.banner.trouble { background: var(--cat-4); }
.banner.trouble .trouble-detail { display: block; margin: var(--sp-1) 0; font-size: var(--t-label); }

/* Their buttons are pills: white, thin black border, 600. */
button, select {
  font: var(--w-medium) var(--t-label)/1.4 var(--font);
  color: var(--ink); background: var(--bg);
  border: 1px solid var(--line-firm); border-radius: var(--r-pill);
  padding: 3px var(--sp-2); cursor: pointer; flex: none;
}
select { border-radius: var(--r-tile); width: 100px; padding: 3px var(--sp-1); }
button:hover, select:hover { background: var(--surface); }
.del {
  border-color: transparent; color: var(--ink-3);
  padding: 3px var(--sp-1); border-radius: var(--r-tile);
}
.del:hover { color: var(--ink); background: var(--surface); }

/* The one thing on the panel meant to be looked at. Styled as one of the
   game's tiles so it reads as part of the board. */
.trio {
  padding: var(--sp-1) 0; border-top: 1px solid var(--line);
  font-size: var(--t-label); color: var(--ink-2);
  text-transform: uppercase; letter-spacing: .03em; font-weight: var(--w-medium);
}
.trio:first-child { border-top: 0; }
.trio.strong {
  border-top: 0; padding: 0; margin-bottom: var(--sp-3);
}
.trio .tag {
  display: block; margin-top: var(--sp-1);
  font-size: var(--t-label); font-weight: var(--w-normal);
  text-transform: none; letter-spacing: normal; color: var(--ink-2);
}
.trio.dead { color: var(--ink-3); }
/* The strikethrough goes on the words alone. A descendant cannot turn off a
   line-through inherited from its parent, so putting it on .trio.dead drew a
   line through the explanation underneath as well. */
.trio.dead .struck { text-decoration: line-through; }
.trio.dead .why {
  display: block; color: var(--ink-3);
  font-size: var(--t-label); text-transform: none; letter-spacing: normal;
  font-weight: var(--w-normal); margin-top: 2px;
}

/* Everything that shows words sits on the board's four column grid, so the
   panel is the same shape as the game rather than a list beside it. */
.grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--sp-1); }

.tile {
  display: flex; align-items: center; justify-content: center; text-align: center;
  background: var(--surface); color: var(--ink);
  border-radius: var(--r-tile); min-height: 40px; padding: 2px 3px;
  font-weight: var(--w-bold); text-transform: uppercase;
  font-size: 11px; line-height: 1.15; letter-spacing: .02em;
  overflow-wrap: anywhere;
}
/* The board shrinks its own text for long answers; so does this, since a
   quarter of a 300px panel is not much room for NECK PILLOW. */
.tile.long { font-size: 9.5px; letter-spacing: 0; }
.tile.longer { font-size: 8.5px; letter-spacing: 0; }

/* The fourth slot of a confirmed trio: the word that is still open. */
.tile.open {
  background: transparent; border: 1px dashed var(--line);
  color: var(--ink-3); font-weight: var(--w-normal); font-size: var(--t-label);
  letter-spacing: normal; text-transform: none;
}

/* Solved groups take the category colours in the order they were found,
   the way the game stacks them. */
.solved {
  border-radius: var(--r-tile); padding: var(--sp-2) var(--sp-3);
  line-height: 1.3;
  margin-bottom: var(--sp-1); color: var(--on-category);
  font-size: var(--t-label); font-weight: var(--w-bold);
  text-transform: uppercase; letter-spacing: .03em; text-align: center;
}
/* The game names every group it reveals, and prints the name above the
   words. Worth keeping: the name is the part you were trying to think of. */
.solved-name { font-size: var(--t-sm); opacity: .75; margin-bottom: 1px; }
.solved-words { font-size: var(--t-label); }

.solved.c1 { background: var(--cat-1); }
.solved.c2 { background: var(--cat-2); }
.solved.c3 { background: var(--cat-3); }
.solved.c4 { background: var(--cat-4); }

/* The gear switches the panel between your guesses and the settings,
   rather than stacking settings on top of what you are reading. */
.panel.settings-open .body > section:not(.settings) { display: none; }
.panel:not(.settings-open) .settings { display: none; }
.settings { margin-top: var(--sp-4); }
.link-button {
  display: block; width: 100%; margin-bottom: var(--sp-3);
  font: var(--w-medium) var(--t-sm)/1.4 var(--font);
  color: var(--ink); background: var(--bg);
  border: 1px solid var(--line-firm); border-radius: var(--r-pill);
  padding: var(--sp-2) var(--sp-4); cursor: pointer;
}
.link-button:hover { background: var(--surface); }

.choice { display: flex; gap: var(--sp-2); align-items: flex-start; cursor: pointer; }
.choice input { margin: 2px 0 0; accent-color: var(--ink); flex: none; }
.choice span { font-size: var(--t-sm); color: var(--ink); line-height: 1.4; }
.choice small { display: block; color: var(--ink-3); font-size: var(--t-label); margin-top: 2px; }

.sel { display: flex; gap: var(--sp-1); }
.sel button { flex: 1; padding: var(--sp-1) 0; }
.sel-note { margin: var(--sp-2) 0 0; }
.sel-note.warn { color: var(--ink); font-weight: var(--w-medium); }

button:focus-visible, select:focus-visible {
  outline: 2px solid var(--ink); outline-offset: 2px;
}
`;

  const PANEL_WIDTH = 360;
  const MIN_WIDTH = 260;
  const GAP = 16;

  let shadow = null;
  let host = null;
  let panel = null;
  let collapsed = false;

  // The board is centred and the panel is pinned right, so on a narrower
  // window the two overlap and the panel swallows clicks meant for the
  // right hand column of tiles. On a 1280 wide window, an ordinary laptop,
  // the overlap is about 48px.
  //
  // So the panel is sized to whatever room is actually left beside the
  // board, and only gives up and collapses when that is too little to be
  // worth showing. This runs on every render and on resize, not once at
  // startup: when the panel is first built the tiles exist in the DOM but
  // have no layout yet, so measuring then reports a board of zero width and
  // decides, wrongly, that everything fits.
  let userSetCollapsed = false;
  let fitRetry = null;

  // Whether the panel should open by itself. Opening or closing it by hand
  // still wins for the rest of the session.
  const wantsOpen = () => settings.openOnLoad !== false;

  // The page's own header is pinned to the top and is taller on days it
  // carries a banner, when a fixed offset left the panel sitting on top of
  // its buttons. Start below whatever is pinned there.
  function clearTheHeader() {
    let bottom = 0;
    const x = window.innerWidth - 80;
    for (let y = 8; y < 220; y += 12) {
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === host) continue;
        let node = el;
        while (node && node !== document.body) {
          const position = getComputedStyle(node).position;
          if (position === 'fixed' || position === 'sticky') {
            const rect = node.getBoundingClientRect();
            if (rect.top < 8 && rect.height < 240) bottom = Math.max(bottom, rect.bottom);
            break;
          }
          node = node.parentElement;
        }
      }
    }
    const top = Math.max(76, Math.round(bottom) + 12);
    panel.style.top = `${top}px`;
    // And stop short of the bottom of the window from wherever that is.
    panel.style.maxHeight = `calc(100vh - ${top + 16}px)`;
  }

  function fitBesideBoard() {
    if (!panel) return;
    clearTheHeader();
    const tiles = CH.tiles ? CH.tiles() : [];
    const boardRight = tiles.reduce((max, t) => Math.max(max, t.getBoundingClientRect().right), 0);
    if (!boardRight) {
      // No layout yet. Waiting for the next render is not enough: on a
      // screen too narrow for both, the open panel covers every tile, so
      // no guess can be made and the next render never comes. Stay out of
      // the way until the board can be measured, and keep looking.
      if (!userSetCollapsed && window.innerWidth < PANEL_WIDTH + MIN_WIDTH + 360) setCollapsed(true);
      clearTimeout(fitRetry);
      fitRetry = setTimeout(fitBesideBoard, 400);
      return;
    }

    const room = window.innerWidth - boardRight - GAP * 2;
    if (room >= MIN_WIDTH) {
      panel.style.width = `${Math.min(PANEL_WIDTH, room)}px`;
      // Symmetric on purpose. Collapsing when room runs out but never
      // reopening when it comes back leaves the panel stuck shut after the
      // window is widened again.
      if (collapsed && !userSetCollapsed && wantsOpen()) setCollapsed(false);
      return;
    }
    panel.style.width = `${PANEL_WIDTH}px`;
    if (!userSetCollapsed) setCollapsed(true);
  }

  function setCollapsed(value) {
    collapsed = value;
    panel.classList.toggle('collapsed', collapsed);
    panel.querySelector('.chev').textContent = collapsed ? '\u25b8' : '\u25be';
    panel.querySelector('.toggle').setAttribute('aria-expanded', String(!collapsed));
  }

  // The tokens define dark under [data-theme="dark"] on the shadow host, so
  // the attribute goes there rather than on anything inside.
  let settingsOpen = false;

  function showSettings(open) {
    settingsOpen = open;
    panel.classList.toggle('settings-open', open);

    const gear = panel.querySelector('.gear');
    setIcon(gear, open ? CLOSE : GEAR);
    gear.setAttribute('aria-expanded', String(open));
    gear.setAttribute('aria-label', open ? 'Back to your guesses' : 'Settings');
    gear.title = gear.getAttribute('aria-label');

    // The title says where you are, since the rest of the panel has changed
    // underneath it.
    const title = panel.querySelector('.title');
    if (title) title.textContent = open ? 'Settings' : 'Connections Helper';
  }

  function applyTheme() {
    if (!host) return;
    if (settings.theme === 'dark') host.setAttribute('data-theme', 'dark');
    else host.removeAttribute('data-theme');

    const button = panel && panel.querySelector('.theme');
    if (!button) return;
    const goingDark = settings.theme !== 'dark';
    // The icon shows what clicking will do, not what is already on.
    setIcon(button, goingDark ? MOON : SUN);
    button.setAttribute('aria-label', goingDark ? 'Switch to dark mode' : 'Switch to light mode');
    button.title = button.getAttribute('aria-label');
  }

  function build() {
    host = document.createElement('div');
    host.id = 'connections-helper-root';
    document.body.appendChild(host);
    shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = globalThis.designTokens(':host') + CSS;
    shadow.appendChild(style);

    panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="head">
        <button class="toggle" type="button" aria-expanded="true" aria-controls="panel-body">
          <span class="chev" aria-hidden="true">▾</span>
          <span class="title">Connections Helper</span>
        </button>
        <span class="meta"></span>
        <button class="icon-button theme" type="button"></button>
        <button class="icon-button gear" type="button" aria-label="Settings" title="Settings"></button>
      </div>
      <div class="body" id="panel-body">
        <section class="settings">
          <button class="link-button history" type="button">History and practice</button>
          <label class="choice">
            <input type="checkbox" class="open-on-load">
            <span>
              Open automatically
              <small>Otherwise the panel starts as just its title bar, and you open it when you want it.</small>
            </span>
          </label>
        </section>
        <section>
          <h2>Tried <span class="count tried-count"></span></h2>
          <div class="banner" hidden>
            <b>One result could not be read off the page.</b>
            Set it below and the deductions update.
          </div>
          <div class="banner notice" hidden></div>
          <div class="banner trouble" hidden>
            <b>Your guesses are not being saved.</b>
            <span class="trouble-detail"></span>
            They are still listed here, but they will be gone if you reload.
          </div>
          <div class="tried"></div>
        </section>

        <section>
          <h2>What your results imply</h2>
          <div class="trios"></div>
        </section>

        <section class="dead-wrap" hidden>
          <h2>Ruled out</h2>
          <div class="dead"></div>
        </section>

        <section>
          <h2>Still unsolved <span class="count remaining-count"></span></h2>
          <div class="grid remaining"></div>
        </section>

        <section class="solved-wrap" hidden>
          <h2 class="solved-heading">Solved</h2>
          <div class="solved-list"></div>
        </section>

        <section>
          <h2>Record a guess by hand</h2>
          <p class="note">Only needed if a guess was missed. Applies to the four words currently selected on the board.</p>
          <div class="sel">
            <button data-result="correct">Correct</button>
            <button data-result="one_away">One away</button>
            <button data-result="wrong">Wrong</button>
          </div>
          <p class="note sel-note"></p>
        </section>
      </div>`;
    shadow.appendChild(panel);
    applyTheme();

    if (Settings) {
      Settings.read().then((saved) => {
        settings = saved;
        applyTheme();
        const box = panel.querySelector('.open-on-load');
        if (box) box.checked = wantsOpen();
        // Settings arrive after the panel is built, so honour the choice
        // once it is known rather than flashing open and shutting again.
        if (!wantsOpen() && !userSetCollapsed) setCollapsed(true);
      });
    }

    const gear = panel.querySelector('.gear');
    gear.addEventListener('click', () => {
      showSettings(!settingsOpen);
      // Opening settings on a collapsed panel would show nothing.
      if (settingsOpen && collapsed) { userSetCollapsed = true; setCollapsed(false); }
    });
    showSettings(false);

    panel.querySelector('.history').addEventListener('click', () => {
      const api = globalThis.browser || globalThis.chrome;
      if (api && api.runtime && api.runtime.sendMessage) {
        api.runtime.sendMessage({ type: 'open-history' });
      }
    });

    const openOnLoad = panel.querySelector('.open-on-load');
    openOnLoad.checked = settings.openOnLoad !== false;
    openOnLoad.addEventListener('change', async () => {
      settings = { ...settings, openOnLoad: openOnLoad.checked };
      if (Settings) await Settings.write({ openOnLoad: settings.openOnLoad });
    });

    panel.querySelector('.theme').addEventListener('click', async () => {
      settings = { ...settings, theme: settings.theme === 'dark' ? 'light' : 'dark' };
      applyTheme();
      if (Settings) await Settings.write({ theme: settings.theme });
    });

    panel.querySelector('.toggle').addEventListener('click', () => {
      userSetCollapsed = true;
      setCollapsed(!collapsed);
    });

    // The board moves when the window does.
    window.addEventListener('resize', fitBesideBoard);
    // It also moves without telling anyone: it animates into place after
    // the first render, and a measurement taken mid-way put the open panel
    // across every tile on a phone-sized screen. Sixteen rectangles a
    // second is cheap, so keep the fit current.
    setInterval(fitBesideBoard, 1000);

    panel.querySelectorAll('.sel button').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const picked = CH.selectedWords();
        const note = panel.querySelector('.sel-note');
        if (picked.length !== 4) {
          note.textContent = 'Select four words on the board first.';
          note.classList.add('warn');
          return;
        }
        note.classList.remove('warn');
        note.textContent = '';
        await CH.record(picked, btn.dataset.result);
      });
    });
  }

  function guessRow(guess, index) {
    const row = document.createElement('div');
    row.className = `row ${guess.result}`;

    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    // A solved group takes the colour the game gave it, so the panel agrees
    // with the board instead of inventing its own green.
    if (guess.result === 'correct' && guess.colour) swatch.style.background = guess.colour;
    row.appendChild(swatch);

    const words = document.createElement('span');
    words.className = 'words';
    words.textContent = guess.words.join('  ');
    row.appendChild(words);

    // A native select is the whole correction UI: it resolves an undetected
    // result and fixes a misread one with the same control.
    const pick = document.createElement('select');
    pick.title = 'Change what this guess scored';
    // Named after the guess it belongs to, since every row carries one of
    // these and "change what this guess scored" four times over says
    // nothing about which guess.
    pick.setAttribute('aria-label', `What ${guess.words.join(' ')} scored`);
    for (const value of ['correct', 'one_away', 'wrong', 'unknown']) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = LABEL[value];
      opt.selected = value === guess.result;
      pick.appendChild(opt);
    }
    pick.addEventListener('change', async () => {
      CH.STATE.entry.guesses[index].result = pick.value;
      CH.refreshOutcome();
      await CH.save();
      render();
    });
    row.appendChild(pick);

    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '✕';
    del.title = 'Forget this guess';
    del.setAttribute('aria-label', `Forget the guess ${guess.words.join(' ')}`);
    del.addEventListener('click', async () => {
      // Say so before it goes, or the next save reads the stored copy,
      // sees a guess it does not have, and puts it back.
      CH.forget(guess.words);
      CH.STATE.entry.guesses.splice(index, 1);
      CH.refreshOutcome();
      await CH.save();
      render();
    });
    row.appendChild(del);

    return row;
  }

  // A word as one of the board's tiles, at a size that fits it.
  function tile(word) {
    const node = document.createElement('div');
    node.className = word.length > 10 ? 'tile longer' : word.length > 7 ? 'tile long' : 'tile';
    node.textContent = word;
    return node;
  }

  function render() {
    const entry = CH.STATE.entry;
    if (!entry) return;
    if (!shadow) build();

    fitBesideBoard();

    const view = D.analyze(entry.guesses, entry.words);
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    const fill = (sel, nodes, emptyText) => {
      const host = panel.querySelector(sel);
      host.replaceChildren();
      if (!nodes.length) {
        if (emptyText) host.appendChild(el('div', 'empty', emptyText));
        return;
      }
      nodes.forEach((n) => host.appendChild(n));
    };

    const meta = panel.querySelector('.head .meta');
    meta.textContent =
      entry.outcome === 'solved' ? 'solved' :
      entry.outcome === 'lost' ? 'lost' :
      `${view.mistakes} of 4 mistakes`;
    meta.classList.toggle('alert', entry.outcome === 'in_progress' && view.mistakes >= 3);

    panel.querySelector('.tried-count').textContent = entry.guesses.length ? `(${entry.guesses.length})` : '';
    fill('.tried', entry.guesses.map(guessRow), 'Nothing yet. Submit a guess and it lands here.');

    // The banner lives with the rows it is about, rather than in a section of
    // its own that explains something the reader cannot see.
    panel.querySelector('.banner').hidden = view.unresolved === 0;

    const notice = panel.querySelector('.banner.notice');
    notice.hidden = !CH.STATE.notice;
    if (CH.STATE.notice) notice.textContent = CH.STATE.notice;

    const trouble = panel.querySelector('.banner.trouble');
    trouble.hidden = !CH.STATE.saveError;
    if (CH.STATE.saveError) {
      trouble.querySelector('.trouble-detail').textContent = CH.STATE.saveError;
    }

    fill(
      '.trios',
      view.impliedTrios.map((t) => {
        if (t.count <= 1) return el('div', 'trio', t.words.join('  ·  '));
        // Drawn as a row of the board: the three words that belong together
        // and an empty fourth slot for the one still to find.
        const node = el('div', 'trio strong');
        const row = el('div', 'grid');
        t.words.forEach((w) => row.appendChild(tile(w)));
        row.appendChild(el('div', 'tile open', '?'));
        node.appendChild(row);
        node.appendChild(el('span', 'tag', `confirmed by ${t.count} one-away results`));
        return node;
      }),
      'Nothing implied yet. These come from a "one away" result.'
    );

    const dead = view.eliminatedTrios.map((t) => {
      const node = el('div', 'trio dead');
      node.appendChild(el('span', 'struck', t.words.join('  ·  ')));
      node.appendChild(el('span', 'why', `ruled out by the wrong guess ${t.killedBy.join(' ')}`));
      return node;
    });
    panel.querySelector('.dead-wrap').hidden = dead.length === 0;
    if (dead.length) fill('.dead', dead, '');

    panel.querySelector('.remaining-count').textContent = `(${view.remaining.length})`;
    fill('.remaining', view.remaining.map(tile), 'All solved.');

    // Taken from the guesses rather than the analysis, because the analysis
    // knows the words but not the colour the game gave them.
    const solved = entry.guesses.filter((g) => g.result === 'correct');

    // A group you worked out, and a group the game showed you after it was
    // over, are both worth seeing. Yours come first, in the order you found
    // them, then whatever was left.
    const mine = solved.map((g) => ({ words: g.words, name: g.category, colour: g.colour }));
    const found = new Set(mine.map((g) => D.key(g.words)));
    const revealed = (entry.answers || []).filter((g) => !found.has(D.key(g.words)));
    const groups = [...mine, ...revealed];

    panel.querySelector('.solved-wrap').hidden = groups.length === 0;
    panel.querySelector('.solved-heading').textContent =
      revealed.length ? 'The groups' : 'Solved';
    if (groups.length) {
      fill('.solved-list', groups.map((g, i) => {
        // Falls back to the categories in the order they were found, for a
        // group recorded before this, or by hand, or where the colour could
        // not be read.
        const node = el('div', g.colour ? 'solved' : `solved c${Math.min(i + 1, 4)}`);
        if (g.name) node.appendChild(el('div', 'solved-name', g.name));
        node.appendChild(el('div', 'solved-words', g.words.join('  ')));
        if (g.colour) node.style.background = g.colour;
        return node;
      }), '');
    }
  }

  // The toolbar button asks for this. The panel is a content script, so it
  // can listen for the message directly.
  const browserApi = globalThis.browser || globalThis.chrome;
  if (browserApi && browserApi.runtime && browserApi.runtime.onMessage) {
    browserApi.runtime.onMessage.addListener((message) => {
      if (message && message.type === 'toggle-panel') CH.togglePanel();
    });
  }

  // What the toolbar button does, exposed so it can be exercised directly
  // rather than only by pressing a button no test can reach.
  CH.togglePanel = () => {
    if (!panel) return null;
    // Pressing the button is a decision, so the panel stops deciding for
    // itself afterwards.
    userSetCollapsed = true;
    setCollapsed(!collapsed);
    return collapsed ? 'closed' : 'open';
  };

  CH.STATE.onChange = render;

  document.addEventListener('change', () => {
    if (!panel) return;
    const note = panel.querySelector('.sel-note');
    if (note.classList.contains('warn') && CH.selectedWords().length === 4) {
      note.classList.remove('warn');
      note.textContent = '';
    }
  }, true);

  render();
})();
