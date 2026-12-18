'use strict';

// History and practice views. Reads the same local storage the content
// script writes, and never writes puzzle records itself - a practice attempt
// must not end up in the log of what you really guessed.

(function () {
  const D = globalThis.Deduce;
  const store = globalThis.ConnectionsStorage;

  // Every row says what it was. Leaving correct and wrong blank meant the
  // two were told apart by the colour of the swatch and nothing else,
  // which is the one thing the design is not supposed to do.
  const VERDICT = {
    correct: 'solved', one_away: 'one away', wrong: 'miss',
    unknown: 'result never detected',
  };

  const Settings = globalThis.ConnectionsSettings;

  const icon = (paths) =>
    `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
      stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const SUN = icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>');
  const MOON = icon('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>');


  // Icons are fixed strings in this file, parsed into nodes and put in
  // place, so that nothing here assigns markup to innerHTML.
  const setIcon = (element, svg) => {
    const parsed = new DOMParser().parseFromString(svg, 'text/html').body.firstElementChild;
    element.replaceChildren(document.importNode(parsed, true));
  };

  let theme = 'light';

  // The popup and the panel share one choice, so whichever you change it in,
  // the other follows next time it opens.
  function applyTheme() {
    const root = document.documentElement;
    if (theme === 'dark') root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');

    const button = document.querySelector('.icon-button.theme');
    if (!button) return;
    const goingDark = theme !== 'dark';
    setIcon(button, goingDark ? MOON : SUN);
    button.setAttribute('aria-label', goingDark ? 'Switch to dark mode' : 'Switch to light mode');
    button.title = button.getAttribute('aria-label');
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // Stored records are a trust boundary: they may have been written by an
  // older version, or half-written. Normalise rather than letting a missing
  // field throw in the middle of rendering.
  const loadPuzzles = async () => {
    const data = await store.get('puzzles');
    return Object.entries((data && data.puzzles) || {})
      .filter(([, e]) => e && typeof e === 'object')
      .map(([date, e]) => [date, {
        ...e,
        words: Array.isArray(e.words) ? e.words : [],
        guesses: Array.isArray(e.guesses) ? e.guesses.filter((g) => g && Array.isArray(g.words)) : [],
        outcome: e.outcome || 'in_progress',
      }])
      .sort((a, b) => b[0].localeCompare(a[0]));
  };

  // --- history ---------------------------------------------------------

  async function renderHistory() {
    const host = document.getElementById('history');
    host.replaceChildren();
    const puzzles = await loadPuzzles();

    if (!puzzles.length) {
      host.appendChild(
        el('p', 'empty', 'No puzzles recorded yet. Open the NYT Connections page and play. The extension starts recording on its own, so there is nothing to switch on here.')
      );
      return;
    }

    puzzles.forEach(([date, entry], index) => {
      const view = D.analyze(entry.guesses, entry.words);
      const box = el('details', 'puzzle');
      // The guess log is the reason this screen exists, so the most recent
      // puzzle starts open rather than hiding behind a disclosure.
      box.open = index === 0;

      const head = el('summary');
      head.appendChild(el('span', 'chev', '▸'));
      head.appendChild(el('span', 'date', date));

      const tag = el('span', `tag ${entry.outcome}`,
        entry.outcome === 'solved' ? 'solved' : entry.outcome === 'lost' ? 'lost' : 'in progress');
      head.appendChild(tag);

      head.appendChild(el('span', 'meta', `${view.mistakes} of 4 mistakes · ${entry.guesses.length} guesses`));
      box.appendChild(head);

      const log = el('div', 'log');
      if (!entry.guesses.length) {
        log.appendChild(el('div', 'empty', 'No guesses recorded for this puzzle.'));
      }
      for (const g of entry.guesses) {
        const row = el('div', `g ${g.result}`);
        const swatch = el('span', 'swatch');
        // A solved group keeps the colour the game gave it, the same way the
        // panel shows it.
        if (g.result === 'correct' && g.colour) swatch.style.background = g.colour;
        row.appendChild(swatch);
        row.appendChild(el('span', 'words', g.words.join('  ')));
        // For a solved group the game's own name for it says more than the
        // verdict does.
        if (g.category) row.appendChild(el('span', 'verdict', g.category));
        else if (VERDICT[g.result]) row.appendChild(el('span', 'verdict', VERDICT[g.result]));
        log.appendChild(row);
      }
      box.appendChild(log);
      host.appendChild(box);
    });
  }

  // --- practice --------------------------------------------------------

  const P = {
    entry: null,
    date: null,
    order: [],        // unsolved words, in their shuffled display order
    solved: [],       // groups found this session
    revealed: [],     // groups given away after four mistakes
    tried: [],        // this session's guesses, for the repeat check
    mistakes: 0,
    picked: new Set(),
  };

  const shuffle = (list) => {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  async function renderPractice() {
    const host = document.getElementById('practice');
    host.replaceChildren();

    if (!P.entry) {
      // A puzzle is practisable once its full solution is known, which only
      // happens after it is finished. That single condition also keeps
      // today's unfinished puzzle out of the list, with no date logic.
      const practisable = (e) =>
        Array.isArray(e.solution) &&
        e.solution.length === 4 &&
        e.solution.every((grp) => Array.isArray(grp) && grp.length === 4) &&
        // The answer key has to actually cover the board it claims to answer.
        new Set(e.solution.flat().map(D.norm)).size === 16;
      const ready = (await loadPuzzles()).filter(([, e]) => practisable(e));

      if (!ready.length) {
        host.appendChild(
          el('p', 'empty', "Nothing to practise yet. A puzzle shows up here once all four of its groups are known, which means after you finish it, win or lose. Today's puzzle stays hidden until then, so this page cannot spoil it.")
        );
        return;
      }

      host.appendChild(el('h2', null, `Pick a puzzle (${ready.length})`));
      const picker = el('div', 'picker');
      for (const [date, entry] of ready) {
        const view = D.analyze(entry.guesses, entry.words);
        const btn = el('button');
        btn.appendChild(el('span', 'd', date));
        btn.appendChild(el('span', 's', `originally ${entry.outcome} · ${view.mistakes} of 4 mistakes`));
        btn.addEventListener('click', () => {
          P.entry = entry;
          P.date = date;
          P.order = shuffle(entry.words);
          P.solved = [];
          P.revealed = [];
          P.tried = [];
          P.mistakes = 0;
          P.picked = new Set();
          P.msg = '';
          P.msgKind = '';
          renderPractice();
        });
        picker.appendChild(btn);
      }
      host.appendChild(picker);
      return;
    }

    const over = P.solved.length === 4 || P.revealed.length > 0;

    const heading = el('div', 'practising');
    heading.appendChild(el('h2', null, 'Practising'));
    heading.appendChild(el('span', 'which', P.date || ''));
    host.appendChild(heading);

    // The name the game gave a group, if this puzzle was recorded after
    // those started being kept. Older entries simply have none.
    const nameFor = (group) => {
      const wanted = D.key(group);
      const answer = (P.entry.answers || []).find((a) => D.key(a.words) === wanted);
      if (answer && answer.name) return answer.name;
      const guess = (P.entry.guesses || []).find(
        (g) => g.result === 'correct' && g.category && D.key(g.words) === wanted);
      return guess ? guess.category : null;
    };

    const groupRow = (group, index) => {
      const row = el('div', `group c${Math.min(index + 1, 4)}`);
      const name = nameFor(group);
      if (name) row.appendChild(el('div', 'group-name', name));
      group.forEach((w) => row.appendChild(el('div', 'cell', w)));
      host.appendChild(row);
    };

    P.solved.forEach((group, i) => groupRow(group, i));
    P.revealed.forEach((group, i) => groupRow(group, P.solved.length + i));

    if (!over) {
      const board = el('div', 'board');
      for (const word of P.order) {
        const tile = el('button', 'tile', word);
        tile.setAttribute('aria-pressed', P.picked.has(word) ? 'true' : 'false');
        tile.addEventListener('click', () => {
          if (P.picked.has(word)) P.picked.delete(word);
          else if (P.picked.size < 4) P.picked.add(word);
          renderPractice();
        });
        board.appendChild(tile);
      }
      host.appendChild(board);
    }

    const controls = el('div', 'controls');

    if (!over) {
      // The one primary action on the page.
      const submit = el('button', 'btn btn-primary', 'Submit');
      submit.disabled = P.picked.size !== 4;
      submit.addEventListener('click', () => submitPractice());
      controls.appendChild(submit);

      const shuf = el('button', 'btn', 'Shuffle');
      shuf.addEventListener('click', () => {
        P.order = shuffle(P.order);
        renderPractice();
      });
      controls.appendChild(shuf);

      const clear = el('button', 'btn', 'Deselect');
      clear.disabled = P.picked.size === 0;
      clear.addEventListener('click', () => {
        P.picked = new Set();
        renderPractice();
      });
      controls.appendChild(clear);
    }

    // Status is its own group, spaced away from the buttons.
    const status = el('div', 'status');
    if (!over) status.appendChild(el('span', 'mistakes', `${4 - P.mistakes} mistakes remaining`));
    status.appendChild(el('span', `msg ${P.msgKind || ''}`, P.msg || ''));
    controls.appendChild(status);
    controls.appendChild(el('span', 'spacer'));

    // Giving up is ranked low, not styled loud because it is destructive.
    const back = el('button', over ? 'btn' : 'btn btn-quiet', over ? 'Pick another' : 'Give up');
    back.addEventListener('click', () => {
      if (over) {
        P.entry = null;
        P.date = null;
        P.msg = '';
        P.msgKind = '';
      } else {
        revealRest('Gave up.');
      }
      renderPractice();
    });
    controls.appendChild(back);
    host.appendChild(controls);

    if (P.tried.length) {
      const tried = el('div', 'tried');
      tried.appendChild(el('h2', null, `Tried this round (${P.tried.length})`));
      for (const t of P.tried) {
        const row = el('div', `g ${t.result}`);
        row.appendChild(el('span', 'swatch'));
        row.appendChild(el('span', 'words', t.words.join('  ')));
        if (VERDICT[t.result]) row.appendChild(el('span', 'verdict', VERDICT[t.result]));
        tried.appendChild(row);
      }
      host.appendChild(tried);
    }
  }

  function revealRest(reason) {
    const found = new Set(P.solved.flat().map(D.norm));
    P.revealed = P.entry.solution.filter((g) => !g.every((w) => found.has(D.norm(w))));
    P.msg = `${reason} The groups you had not found are shown above.`;
    P.msgKind = 'bad';
  }

  function submitPractice() {
    const picked = [...P.picked];

    if (D.alreadyTried(P.tried, picked)) {
      P.msg = 'Already guessed!';
      P.msgKind = 'near';
      return renderPractice();
    }

    const result = D.scorePracticeGuess(picked, P.entry.solution);
    P.tried.push({ words: picked.map(D.norm), result });

    if (result === 'correct') {
      P.solved.push(picked.map(D.norm));
      const gone = new Set(picked.map(D.norm));
      P.order = P.order.filter((w) => !gone.has(D.norm(w)));
      P.picked = new Set();
      if (P.solved.length === 4) {
        P.msg = P.mistakes === 0 ? 'Solved with no mistakes.' : `Solved with ${P.mistakes} mistake${P.mistakes === 1 ? '' : 's'}.`;
        P.msgKind = 'good';
      } else {
        P.msg = 'Correct.';
        P.msgKind = 'good';
      }
      return renderPractice();
    }

    P.mistakes += 1;
    P.picked = new Set();
    if (P.mistakes >= 4) {
      revealRest('Out of mistakes.');
    } else {
      P.msg = result === 'one_away' ? 'One away...' : 'Not a group.';
      P.msgKind = result === 'one_away' ? 'near' : 'bad';
    }
    renderPractice();
  }

  // --- tabs ------------------------------------------------------------

  document.querySelectorAll('.tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tabs button').forEach((b) => {
        const on = b === btn;
        b.setAttribute('aria-selected', String(on));
        document.getElementById(b.dataset.tab).hidden = !on;
      });
      if (btn.dataset.tab === 'history') renderHistory();
      else renderPractice();
    });
  });

  document.querySelector('.icon-button.theme').addEventListener('click', async () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    if (Settings) await Settings.write({ theme });
  });

  applyTheme();
  if (Settings) {
    Settings.read().then((saved) => {
      theme = saved.theme;
      applyTheme();
    });
  }

  document.getElementById('practice').hidden = true;
  renderHistory();
})();
