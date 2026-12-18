'use strict';

// A stand-in for the NYT Connections board, built to match what NOTES.md
// records about the real page - including the parts that are awkward, since
// those are the only ones worth testing against:
//
//   * each tile renders its word TWICE, in a visible span and a duplicate
//     "reference" span, so label.textContent reads WORDWORD
//   * class names are hashed nonsense, as they are on a real build
//   * the board takes ~600ms to respond to a submit
//   * the toast lingers for 2.5s after the guess that caused it, so it is
//     still on screen when the next guess is made
//   * a repeat guess is refused with "Already guessed!" and costs nothing
//   * a revealed group puts each word in its own element, so the row's own
//     text runs them together as MONARCHVIXEN
//   * on a loss the remaining groups are revealed one at a time
//
// The extension is loaded on top of this unmodified.

(function () {
  const SOLUTION = [
    ['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ'],
    ['BRONZE', 'COPPER', 'PEWTER', 'NICKEL'],
    ['GLIMMER', 'FLICKER', 'SPARKLE', 'SHIMMER'],
    ['ANCHOR', 'CABLE', 'PEACOCK', 'HERALD'],
  ];
  const WORDS = SOLUTION.flat();

  // The category colours, easiest to hardest, as the game assigns them to
  // the groups it reveals.
  const CATEGORY_COLOURS = ['rgb(249, 223, 109)', 'rgb(160, 195, 90)',
                            'rgb(176, 196, 239)', 'rgb(186, 129, 197)'];

  // The game names every group it reveals.
  const CATEGORY_NAMES = ['STONES', 'ALLOYS AND METALS', 'SHINE FAINTLY',
                          'NBC ___'];

  const RESPONSE_DELAY = 600;   // the board is not instant
  // The game writes its own record about a second after the submit, well
  // after the button goes dead. Measured on the live page on 7 December
  // 2026: submit disabled by 145ms, record written at about 1100ms. The
  // gap matters, because a guess made faster than the watcher's own tick
  // is caught by the record and by nothing else.
  const RECORD_DELAY = 1100;
  const TOAST_LIFE = 3300;      // measured on the real page

  const state = { mistakes: 4, solved: [], tried: new Set(), over: false };

  // The real game writes the session to localStorage so it can be resumed,
  // and every guess in it carries the category of each word. The extension
  // prefers that to reading the page, so the stand-in has to keep one too.
  // ?gamestate=off leaves it out, which is how the fallback gets tested.
  const KEEPS_RECORD = !/[?&]gamestate=off\b/.test(location.search);
  const RECORD_KEY = 'games-state-connections/ANON';
  const levelOf = (word) => SOLUTION.findIndex((g) => g.includes(word));
  const record = { guesses: [], mistakes: 0, puzzleComplete: false, puzzleWon: false };

  function writeRecord(picked, stamp) {
    if (!KEEPS_RECORD) return;
    if (picked) {
      record.guesses.push({
        cards: picked.map((w) => ({ position: WORDS.indexOf(w), level: levelOf(w) })),
        correct: SOLUTION.some((g) => picked.every((w) => g.includes(w))),
      });
    }
    record.mistakes = 4 - state.mistakes;
    record.puzzleComplete = state.over;
    record.puzzleWon = state.solved.length === 4;
    localStorage.setItem(RECORD_KEY, JSON.stringify({
      states: [...alongside,
               { puzzleId: '0000', data: record, schemaVersion: '0.53.1',
                 timestamp: stamp || Math.floor(Date.now() / 1000), printDate: '2026-01-01' }],
    }));
  }
  // Other puzzles kept under the same key, as an archive game is.
  const alongside = [];
  // The real game writes nothing at all until the first guess, so the key
  // is absent on a fresh board rather than present and empty. That
  // difference is not cosmetic: a baseline of "absent" rather than zero is
  // what made the first guess of every game invisible once already.
  //
  // ?record=stale seeds one as though a game were already part way
  // through, which is what a reload looks like.
  //
  // The fresh board is only the first day, though. The real game leaves
  // yesterday's record where it is until today's first guess overwrites
  // it, and this stand-in used to wipe the key on every load, which hid
  // the first guess of every later day going unrecorded.
  //
  // ?record=yesterday leaves a different, finished puzzle under the key.
  // ?record=otherkey leaves one under a second key, as signing in or out
  // can, while the live game writes to the usual one.
  const OTHER_KEY = 'games-state-connections/00000000';
  try {
    localStorage.removeItem(RECORD_KEY);
    localStorage.removeItem(OTHER_KEY);
  } catch (e) { /* nothing stored yet */ }
  const leftOver = (location.search.match(/[?&]record=(yesterday|otherkey|archive)\b/) || [])[1];
  const another = () => ({
      states: [{
        puzzleId: '9999', schemaVersion: '0.53.1', printDate: '2025-12-31',
        timestamp: Math.floor(Date.now() / 1000) - 86400,
        data: {
          puzzleComplete: true, puzzleWon: false, mistakes: 4,
          guesses: Array.from({ length: 6 }, () => ({
            cards: [0, 1, 2, 3].map((p) => ({ position: p, level: p })), correct: false,
          })),
        },
      }],
  });
  if (leftOver === 'yesterday') localStorage.setItem(RECORD_KEY, JSON.stringify(another()));
  if (leftOver === 'otherkey') localStorage.setItem(OTHER_KEY, JSON.stringify(another()));
  // ?record=archive is a game part way through with a second puzzle beside
  // it that was played more recently and holds more guesses, which is what
  // going back to the daily puzzle after an archive one looks like.
  if (leftOver === 'archive') {
    const other = another().states[0];
    other.timestamp = Math.floor(Date.now() / 1000) - 60;
    alongside.push(other);
  }
  if (/[?&]record=(stale|archive)\b/.test(location.search)) {
    record.guesses = [
      { cards: [0, 4, 8, 12].map((p) => ({ position: p, level: levelOf(WORDS[p]) })), correct: false },
      { cards: [1, 5, 9, 13].map((p) => ({ position: p, level: levelOf(WORDS[p]) })), correct: false },
    ];
    state.mistakes = 2;
    // Under ?record=archive this one was last touched before the other.
    writeRecord(null, leftOver === 'archive' ? Math.floor(Date.now() / 1000) - 120 : undefined);
  }

  // ?counter=late hides the mistake counter until the first guess has been
  // made, which is the situation where detection used to miss that guess.
  const lateCounter = new URLSearchParams(location.search).get('counter') === 'late';
  let counterVisible = !lateCounter;
  const key = (ws) => ws.slice().sort().join('|');

  const grid = document.getElementById('grid');
  const toastArea = document.getElementById('toast-area');
  const polite = document.getElementById('polite');
  const assertive = document.getElementById('assertive');
  const bubbles = document.getElementById('bubbles');
  const solvedRows = document.getElementById('solved-rows');
  const pending = [];
  let showing = null;

  function tile(word) {
    const label = document.createElement('label');
    label.className = 'Card-module_label__U_Q2H';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', word);
    // Both spans carry the word, exactly as the real page does.
    const ref = document.createElement('span');
    ref.className = 'Card-module_reference__s3ww6';
    ref.textContent = word;
    const vis = document.createElement('span');
    vis.textContent = word;
    label.append(input, ref, vis);
    input.addEventListener('change', () => {
      if (selected().length > 4) input.checked = false;
      syncSubmit();
    });
    return label;
  }

  const tiles = () => [...grid.querySelectorAll('label')];
  const wordOf = (l) => l.querySelector('input').getAttribute('aria-label');
  const selected = () => tiles().filter((l) => l.querySelector('input').checked);

  function syncSubmit() {
    const picked = selected().map(wordOf);
    // The real board refuses a selection it has already been given, so the
    // button goes dead the moment a guess is submitted.
    const alreadyTried = picked.length === 4 && state.tried.has(key(picked));
    document.getElementById('submit').disabled =
      picked.length !== 4 || state.over || alreadyTried;
  }

  // Messages behave as they do on the real page: each one is its own
  // element carrying aria-live, it lives about 3.3 seconds, and a message
  // raised while one is still showing is held back until that one has gone.
  //
  // With one exception, measured on the live page on 7 December 2026 and
  // the reason a real one-away used to be filed as a plain miss: the same
  // message twice over is not queued, it is dropped. Play two one-aways
  // inside the first toast's life and the second one says nothing at all.
  function say(text) {
    if (showing && showing.textContent === text) return;
    if (pending.includes(text)) return;
    pending.push(text);
    drainMessages();
  }

  function drainMessages() {
    if (showing || !pending.length) return;
    const text = pending.shift();
    const el = document.createElement('div');
    el.className = 'Toast-module_toast__fake';
    el.setAttribute('aria-live', 'assertive');
    el.textContent = text;
    toastArea.appendChild(el);
    showing = el;
    setTimeout(() => {
      el.remove();
      showing = null;
      drainMessages();
    }, TOAST_LIFE);
  }

  function renderMistakes() {
    bubbles.innerHTML = '';
    if (!counterVisible) { polite.textContent = ''; return; }
    for (let i = 0; i < state.mistakes; i++) {
      const b = document.createElement('span');
      b.className = 'Mistakes-module_bubble__nDlOh';
      bubbles.appendChild(b);
    }
    polite.textContent = `${state.mistakes} mistakes remaining out of 4`;
  }

  // Built to match the real reveal, which is the only reason this is more
  // than one line: the words are separate elements inside a list, the row's
  // own text runs them together with no separators, the category name sits
  // above them, and the colour is on a wrapper rather than the list.
  function revealGroup(words, how) {
    const index = SOLUTION.findIndex((g) => g.every((w) => words.includes(w)));

    const wrapper = document.createElement('div');
    wrapper.className = 'SolvedCategory-module_solvedCategory__8phN';
    wrapper.dataset.how = how;
    wrapper.style.background = CATEGORY_COLOURS[index] || CATEGORY_COLOURS[0];

    const title = document.createElement('div');
    title.className = 'SolvedCategory-module_categoryTitle__UJ5pY';
    title.textContent = CATEGORY_NAMES[index] || 'GROUP';
    wrapper.appendChild(title);

    const list = document.createElement('ol');
    SOLUTION[index].forEach((word) => {
      const item = document.createElement('li');
      item.className = 'SolvedCategory-module_cardListItem__YZ56v';
      item.textContent = word;
      list.appendChild(item);
    });
    wrapper.appendChild(list);

    solvedRows.appendChild(wrapper);
    words.forEach((w) => {
      const t = tiles().find((l) => wordOf(l) === w);
      if (t) t.remove();
    });
  }


  function score(words) {
    let best = 0;
    for (const group of SOLUTION) {
      best = Math.max(best, words.filter((w) => group.includes(w)).length);
    }
    return best === 4 ? 'correct' : best === 3 ? 'one_away' : 'wrong';
  }

  function submit() {
    const picked = selected().map(wordOf);
    if (picked.length !== 4 || state.over) return;

    setTimeout(() => {
      if (state.tried.has(key(picked))) {
        say('Already guessed!');
        return;
      }
      state.tried.add(key(picked));
      counterVisible = true;   // the announcement appears once there is news
      const result = score(picked);

      if (result === 'correct') {
        state.solved.push(picked);
        revealGroup(picked, 'solved');
        selected().forEach((l) => { l.querySelector('input').checked = false; });
        if (state.solved.length === 4) state.over = true;
        setTimeout(() => writeRecord(picked), RECORD_DELAY - RESPONSE_DELAY);
        syncSubmit();
        return;
      }

      state.mistakes -= 1;
      renderMistakes();
      setTimeout(() => writeRecord(picked), RECORD_DELAY - RESPONSE_DELAY);
      syncSubmit();
      if (result === 'one_away') say('One away...');

      if (state.mistakes === 0) {
        state.over = true;
        setTimeout(() => writeRecord(null), RECORD_DELAY - RESPONSE_DELAY);
        // On a loss the real game reveals everything it had left.
        const found = new Set(state.solved.flat());
        SOLUTION.filter((g) => !g.every((w) => found.has(w)))
          .forEach((g, n) => setTimeout(() => revealGroup(g, 'revealed'), n * 900));
      }
      syncSubmit();
    }, RESPONSE_DELAY);
  }

  WORDS.forEach((w) => grid.appendChild(tile(w)));
  // ?record=midgame is a game with one group already solved, which is what
  // a board looks like to an extension installed part way through.
  if (/[?&]record=midgame\b/.test(location.search)) {
    state.solved.push(SOLUTION[0]);
    state.tried.add(key(SOLUTION[0]));
    revealGroup(SOLUTION[0], 'solved');
    // Two misses went before it, which nobody recorded.
    record.guesses = [[4, 8, 12, 5], [9, 13, 6, 10]].map((ps) => (
      { cards: ps.map((p) => ({ position: p, level: levelOf(WORDS[p]) })), correct: false }));
    state.mistakes = 2;
    writeRecord(SOLUTION[0]);
  }
  renderMistakes();
  document.getElementById('submit').addEventListener('click', submit);
  document.getElementById('deselect').addEventListener('click', () => {
    tiles().forEach((l) => { l.querySelector('input').checked = false; });
    syncSubmit();
  });
  syncSubmit();

  // Exposed only so the test driver can act like a player.
  globalThis.FakeBoard = {
    SOLUTION,
    WORDS,
    CATEGORY_COLOURS,
    CATEGORY_NAMES,
    // Selected by clicking, the way a person does, so the four-tile cap and
    // the toggling are exercised. Setting the checkboxes directly skipped
    // both and hid whatever depends on them.
    pick(words) {
      tiles().forEach((l) => {
        const input = l.querySelector('input');
        if (input.checked) input.click();          // clear what is selected
      });
      tiles().forEach((l) => {
        if (words.includes(wordOf(l))) l.querySelector('input').click();
      });
      syncSubmit();
      return selected().length;
    },
    submit() {
      const button = document.getElementById('submit');
      if (button.disabled) return 'submit unavailable';
      button.click();
      return 'submitted';
    },
    mistakes: () => state.mistakes,
    // A guess made in another tab: the shared record grows and nothing on
    // this page moves.
    guessElsewhere(words) { writeRecord(words); },
    onBoard: () => tiles().map(wordOf),
    toastText: () => (showing ? showing.textContent : ''),
    RESPONSE_DELAY,
    TOAST_LIFE,
  };
})();
