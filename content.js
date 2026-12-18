'use strict';

// Watches the live Connections board and writes every guess to local
// storage. This runs on page load with no interaction required: the panel is
// only a view of what has already been recorded, so closing it, never opening
// it, or forgetting the extension exists does not cost you any history.
//
// Everything about reading the page is documented in NOTES.md.

(function () {
  const D = globalThis.Deduce;
  const store = globalThis.ConnectionsStorage;
  const log = (...a) => console.debug('[connections-helper]', ...a);

  const STATE = {
    date: null,     // storage key for the puzzle being played
    entry: null,    // the stored record itself
    saveError: null, // set when storage refuses, shown in the panel
    notice: null,    // something worth telling the user, shown in the panel
  };

  // --- reading the page ------------------------------------------------

  // Anchored on semantic markup, never on NYT's per-build hashed classes.
  // The site nav also contains exactly 16 items, so "16 of something" is not
  // specific enough on its own - see NOTES.md.
  const tiles = () =>
    [...document.querySelectorAll('label')].filter((l) =>
      l.querySelector('input[type="checkbox"]')
    );

  // label.textContent gives the word twice over: NYT renders the visible
  // span plus a duplicate "reference" span, so trimming the label yields
  // WORDWORD. The checkbox's aria-label is the clean word and is reached by
  // attribute rather than by a hashed class, so it is the better source, and
  // either span on its own is the structural fix behind it.
  //
  // Deliberately no "split the text in half if both halves match" fallback:
  // that would turn TUTU into TU, and real puzzles use words like that.
  function wordOf(label) {
    const input = label.querySelector('input[type="checkbox"]');
    const aria = input && (input.getAttribute('aria-label') || '').trim();
    if (aria) return aria.toUpperCase();

    const span = label.querySelector('span');
    if (span && span.textContent.trim()) return span.textContent.trim().toUpperCase();

    return label.textContent.trim().toUpperCase();
  }
  const boardWords = () => tiles().map(wordOf);
  const selectedWords = () =>
    tiles()
      .filter((l) => l.querySelector('input[type="checkbox"]').checked)
      .map(wordOf);

  // Whether the game will currently accept a guess. The transition from
  // yes to no is the moment a guess goes in.
  function submitIsEnabled() {
    const button = [...document.querySelectorAll('button')]
      .find((b) => /^submit$/i.test(b.textContent.trim()));
    return button ? !button.disabled : null;
  }

  // Prefer the screen-reader announcement ("3 mistakes remaining out of 4")
  // because it is addressed by attribute rather than class name. The bubble
  // count is the backstop.
  function mistakesRemaining() {
    for (const el of document.querySelectorAll('[aria-live], [class*="mistakesRemaining"]')) {
      const m = (el.textContent || '').match(/(\d+)\s+mistakes?\s+remaining/i);
      if (m) return Number(m[1]);
    }
    const bubbles = document.querySelector('[class*="mistakesRemainingBubbles"]');
    return bubbles ? bubbles.children.length : null;
  }

  // The two strings below are taken verbatim from NYT's own bundle.
  //
  // Returns the carrying element as well as the kind, because the toast
  // outlives the guess that caused it: comparing the element across a submit
  // is how a fresh message is told from a leftover one.
  function messageProbe() {
    const kindOf = (text) => {
      if (/one away/i.test(text)) return 'one_away';
      if (/already guessed/i.test(text)) return 'already_guessed';
      return null;
    };

    for (const el of document.querySelectorAll('[aria-live]')) {
      const kind = kindOf(el.textContent || '');
      if (kind) return { kind, node: el, text: (el.textContent || '').trim() };
    }

    for (const el of document.querySelectorAll('div, span, p')) {
      if (el.children.length) continue;
      const text = (el.textContent || '').trim();
      const kind = kindOf(text);
      if (kind) return { kind, node: el, text };
    }
    return null;
  }

  // --- what the game itself remembers ----------------------------------

  // The game keeps its own record of the session in localStorage so you can
  // close the tab and come back to it. Every guess in that record carries
  // the category of each of its four words, which makes the verdict a count
  // rather than something inferred from a toast.
  //
  // That matters because the toast cannot be relied on. The game will not
  // raise a second "One away..." while the first is still on screen, so a
  // real one-away played within a few seconds of another produces a spent
  // mistake and no message at all, which is indistinguishable from a plain
  // miss by reading the page. Filing it as a miss is the worst mistake this
  // extension can make: a miss rules out every trio inside it, so the one
  // trio that is genuinely three quarters of a group gets struck out.
  //
  // Everything that reads the page is kept as the fallback, for a signed-in
  // layout that stores this elsewhere, for storage being unavailable, and
  // for the day the shape of it changes.
  const RECORD_PREFIX = 'games-state-connections/';

  // The most recently written state under any key with that prefix.
  //
  // Not simply the first key found. Yesterday's record stays in place until
  // today's first guess overwrites it, and a second key can be left behind
  // by signing in or out, so what is found here is not necessarily the game
  // on screen. The id says which record this is, and the watcher uses it to
  // notice when a different one has taken over.
  const recordId = (key, state) => `${key}|${state.puzzleId}|${state.printDate}`;

  function gameRecord() {
    try {
      let newest = null;
      let from = null;
      const counts = new Map();
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(RECORD_PREFIX)) continue;
        let states = null;
        try { states = (JSON.parse(localStorage.getItem(key) || 'null') || {}).states; }
        catch (err) { continue; }   // one unreadable key must not hide the others
        if (!Array.isArray(states)) continue;
        for (const state of states) {
          if (!state || !state.data || !Array.isArray(state.data.guesses)) continue;
          counts.set(recordId(key, state), state.data.guesses.length);
          if (!newest || (state.timestamp || 0) > (newest.timestamp || 0)) {
            newest = state;
            from = key;
          }
        }
      }
      if (!newest) return null;
      const data = newest.data;

      return {
        id: recordId(from, newest),
        counts,
        guesses: data.guesses,
        mistakes: data.mistakes,
        complete: !!data.puzzleComplete,
        won: !!data.puzzleWon,
      };
    } catch (err) {
      // Any surprise in the shape, and we read the page instead.
      return null;
    }
  }

  // Four words of one category is a solve, three of one is one away.
  function verdictFromCards(guess) {
    if (!guess || !Array.isArray(guess.cards) || guess.cards.length !== 4) return null;
    const perLevel = new Map();
    for (const card of guess.cards) {
      if (!card || card.level == null) return null;
      perLevel.set(card.level, (perLevel.get(card.level) || 0) + 1);
    }
    const most = Math.max(...perLevel.values());
    if (most === 4) return 'correct';
    if (most === 3) return 'one_away';
    return 'wrong';
  }

  // Whether a guess in the game's record is these four words. Its cards
  // are positions on the board as first dealt, which is the order the words
  // were stored in when a fresh board was attached to.
  function cardsAre(guess, words) {
    const dealt = STATE.entry && STATE.entry.words;
    if (!guess || !Array.isArray(guess.cards) || !dealt || dealt.length !== 16) return false;
    const theirs = guess.cards.map((card) => card && dealt[card.position]);
    return theirs.every(Boolean) && D.key(theirs) === D.key(words);
  }

  // The verdict for the guess that just landed, if the game wrote one down
  // after the count we noted before submitting.
  function verdictSince(countBefore) {
    if (countBefore == null) return null;
    const record = gameRecord();
    if (!record || record.guesses.length <= countBefore) return null;
    return verdictFromCards(record.guesses[record.guesses.length - 1]);
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Wait for the board to answer the guess we just submitted.
  //
  // Three earlier versions of this got it wrong, each by concluding before
  // the page had finished, so it is now tied to what the board actually does:
  //
  //   * the words we submitted left the board, which only a solve does
  //   * a message appeared that is not the one already on screen
  //   * no message at all for long enough to be sure none is coming
  //
  // The subtlety is that messages outlive the guess that caused them. A
  // toast lives about 3.3 seconds, and a different message raised while one
  // is still showing is held back until the old one has faded out (the same
  // message again is dropped altogether, see gameRecord above). The mistake
  // counter, meanwhile, moves immediately. So concluding as soon as the
  // counter moves means reading the *previous* guess's message and deciding
  // this one could not be identified, which is how a run of one-away guesses
  // ended up recorded as undetected.
  //
  // Every message does get its own element, so a changed node is reliable.
  // It is just worth waiting for.
  const MESSAGE_SETTLE_MS = 600;

  async function waitForResponse(before, { capMs = 7000, settleMs = 300, stepMs = 80 } = {}) {
    const isNewMessage = (message) => {
      if (!message) return false;
      if (!before.message) return true;
      return message.node !== before.message.node || message.text !== before.message.text;
    };

    // A plain miss shows no message at all, so "no message" only means
    // something once the board has visibly reacted. Counting it from the
    // moment of the click concludes before the board has done anything.
    const boardReacted = () => {
      if (before.picked.some((w) => !boardWords().includes(w))) return true;
      const mistakes = mistakesRemaining();
      return before.mistakes != null && mistakes != null && mistakes !== before.mistakes;
    };

    const deadline = Date.now() + capMs;
    let absentSince = null;

    while (Date.now() < deadline) {
      // The game writing the guess down is the clearest signal there is,
      // and it needs no message. A solve still waits for the board below,
      // because the colour and the category name are read off the row the
      // reveal draws.
      const written = verdictSince(before.recorded);
      if (written && written !== 'correct') {
        await sleep(settleMs);
        return true;
      }

      // A solve is unambiguous and needs no message.
      if (before.picked.some((w) => !boardWords().includes(w))) {
        await sleep(settleMs);
        return true;
      }

      const message = messageProbe();
      if (isNewMessage(message)) {
        await sleep(settleMs);
        return true;
      }

      if (!message && boardReacted()) {
        // The board has answered and the old message, if any, has gone.
        // Give the queue a moment to produce a new one before concluding
        // that this guess produced none: the gap between the message being
        // removed and its replacement appearing is only a frame or two.
        if (absentSince === null) absentSince = Date.now();
        else if (Date.now() - absentSince >= MESSAGE_SETTLE_MS) return true;
      } else if (message) {
        absentSince = null;
      }

      await sleep(stepMs);
    }
    return false;
  }

  // Still used for the end-of-game reveal, where there is no specific signal
  // to watch for and we simply want the dust to settle.
  function afterSettle(quietMs, firstMs, capMs) {
    return new Promise((resolve) => {
      let quiet = null;
      let sawActivity = false;
      let done = false;
      const finish = (why) => {
        if (done) return;
        done = true;
        obs.disconnect();
        clearTimeout(quiet);
        clearTimeout(first);
        clearTimeout(cap);
        resolve(why);
      };
      const obs = new MutationObserver(() => {
        sawActivity = true;
        clearTimeout(quiet);
        quiet = setTimeout(() => finish('quiet'), quietMs);
      });
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
      const first = setTimeout(() => {
        if (!sawActivity) finish('no-activity');
      }, firstMs);
      const cap = setTimeout(() => finish('cap'), capMs);
    });
  }

  // --- storage ---------------------------------------------------------

  const todayKey = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  async function loadAll() {
    const data = await store.get('puzzles');
    return (data && data.puzzles) || {};
  }

  // Writes are read-modify-write on the whole map, so two of them in flight
  // at once can drop a guess. They are chained rather than locked: at human
  // guessing speed the queue is never more than one deep.
  let writes = Promise.resolve();

  // Another tab on the same puzzle has its own copy of this entry, and a
  // write is a whole-entry write, so without this the second tab to save
  // quietly drops whatever the first one recorded while it was not
  // looking. Keeping anything the stored copy has and ours does not costs
  // one pass and loses nothing.
  //
  // A guess deleted here must not come back from the stored copy, which
  // still has it until the write lands, so deletions are remembered for
  // as long as the page is open. The remaining trade is that a guess
  // deleted in one tab can return from another tab's older copy, and a
  // guess that comes back can be deleted again, while a guess that is
  // lost is gone.
  const forgotten = new Set();
  function mergeInWhatOthersRecorded(stored) {
    if (!stored || !Array.isArray(stored.guesses) || !STATE.entry) return false;
    const ours = new Set(STATE.entry.guesses.map((g) => D.key(g.words)));
    const theirs = stored.guesses.filter(
      (g) => g.words && !ours.has(D.key(g.words)) && !forgotten.has(D.key(g.words)));
    if (!theirs.length) return false;

    STATE.entry.guesses = [...STATE.entry.guesses, ...theirs]
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));
    refreshOutcome();
    return true;
  }

  function save() {
    writes = writes
      .then(async () => {
        if (!STATE.entry) return;
        const all = await loadAll();
        if (mergeInWhatOthersRecorded(all[STATE.date])) notify();
        all[STATE.date] = STATE.entry;
        await store.set({ puzzles: all });
        STATE.saveError = null;
      })
      // Never reject. A rejected save used to take the panel down with it,
      // because the redraw came after the await: the guess was in memory,
      // nothing appeared on screen, and every later guess did the same. A
      // storage problem should cost you the stored history, loudly, not the
      // thing you are looking at.
      .catch((err) => {
        STATE.saveError = (err && err.message) || String(err);
        log('could not save:', STATE.saveError);
        notify();
      });
    return writes;
  }

  // A puzzle is identified by its set of words, not by the date. That one
  // choice is what makes reloading the tab mid-puzzle safe, starts a new day
  // clean with no reset button to remember, and keeps a session that crosses
  // midnight in a single record.
  // Bringing the panel back on a board whose game is already over.
  //
  // Which puzzle this is cannot be read off such a page, so the most
  // recent entry recorded today is the only candidate. It has to hold a
  // full board to be the one being looked at, and if nothing was recorded
  // today then this is a finished puzzle nobody watched, and there is
  // nothing to show.
  async function resumeFinished() {
    const all = await loadAll();
    const today = Object.keys(all)
      .filter((date) => date.startsWith(todayKey()))
      .sort()
      .pop();

    const entry = today && all[today];
    if (!entry || !entry.words || !entry.words.length) return false;

    STATE.date = today;
    STATE.entry = entry;
    log('resumed the finished puzzle', today, 'with', entry.guesses.length, 'guesses');
    return true;
  }

  async function attach(words) {
    const all = await loadAll();

    if (words.length === 16) {
      const k = D.key(words);
      for (const [date, entry] of Object.entries(all)) {
        if (entry && entry.words && entry.words.length === 16 && D.key(entry.words) === k) {
          STATE.date = date;
          STATE.entry = entry;
          log('resumed', date, 'with', entry.guesses.length, 'guesses');
          return true;
        }
      }
      await begin(all, words);
      // Misses already spent on a board nobody recorded: the extension
      // arrived part way through. Say so, or the header quietly counts
      // fewer mistakes than the game has charged.
      const left = mistakesRemaining();
      if (left != null && left < 4) STATE.notice = ARRIVED_LATE;
      return true;
    }

    // Fewer than 16 tiles means groups are already solved - a logged-in
    // reload restoring progress. We cannot learn the original 16 from the
    // board in that state, so only resume a record that already has them.
    const visible = new Set(words.map(D.norm));
    const rank = (e) => (e.outcome === 'in_progress' ? 0 : 1);
    const candidates = Object.entries(all)
      .filter(([, e]) => e && e.words && [...visible].every((w) => e.words.includes(w)))
      // An unfinished game is a far better match than an old finished one
      // that happens to contain the same few words.
      .sort((a, b) => rank(a[1]) - rank(b[1]) || b[0].localeCompare(a[0]));
    if (candidates.length) {
      [STATE.date, STATE.entry] = candidates[0];
      log('resumed partial board from', STATE.date);
      return true;
    }

    // No record of ours, and groups already solved: installed part way
    // through a game. The original sixteen cannot be learned from here, so
    // this used to wait for a board that was never coming, and the rest of
    // the puzzle went by with no panel and nothing recorded. Start from
    // what is left instead. The game's own record has to agree that this
    // many groups are gone, so a board caught half drawn is not mistaken
    // for one.
    const record = gameRecord();
    const gone = record && !record.complete
      ? record.guesses.filter((g) => verdictFromCards(g) === 'correct').length : 0;
    if (gone >= 1 && words.length === 16 - 4 * gone) {
      await begin(all, words);
      STATE.notice = ARRIVED_LATE;
      return true;
    }
    return false;
  }

  const ARRIVED_LATE = 'This puzzle was already under way when the extension first saw it, so the guesses made before that are not listed.';

  async function begin(all, words) {
    let date = todayKey();
    for (let n = 2; all[date]; n++) date = `${todayKey()}-${n}`;
    STATE.date = date;
    STATE.entry = { words: words.map(D.norm), guesses: [], solution: null, outcome: 'in_progress' };
    await save();
    log('started', date, 'with', words.length, 'words');
  }

  // The panel layer registers itself here. Recording never depends on it.
  function notify() {
    if (typeof STATE.onChange === 'function') STATE.onChange();
  }

  function refreshOutcome() {
    const e = STATE.entry;
    const correct = e.guesses.filter((g) => g.result === 'correct').map((g) => g.words);
    const misses = e.guesses.filter((g) => g.result === 'wrong' || g.result === 'one_away').length;

    if (correct.length === 4) {
      e.outcome = 'solved';
      e.solution = correct;
      e.solutionFrom = 'guesses';
    } else {
      // Counting only works when every guess was seen. A game joined part
      // way through ends with fewer than four misses on our list, so when
      // the game itself has said it is over, that is believed.
      e.outcome = misses >= 4 ? 'lost' : (e.endedAs || 'in_progress');
      // Correcting a misread result can take the count back below four. A
      // solution inferred from those guesses is then no longer true, and
      // leaving it in place would hand the practice board a fake answer key.
      // A solution scraped from the game's own reveal is not ours to drop.
      if (e.solutionFrom === 'guesses') {
        e.solution = null;
        e.solutionFrom = null;
      }
    }
  }

  async function record(words, result, extra, fromTheGame) {
    if (!STATE.entry) return;
    if (D.alreadyTried(STATE.entry.guesses, words)) {
      const had = STATE.entry.guesses.find((g) => D.key(g.words) === D.key(words));
      // What the game wrote down outranks what somebody entered by hand
      // or what could not be read off the page.
      if (fromTheGame && had.result !== result) {
        log('corrected', had.result, 'to', result, words);
        Object.assign(had, { result }, extra || {});
        refreshOutcome();
        notify();
        await save();
        return;
      }
      log('already recorded, ignoring', words);
      return;
    }
    STATE.entry.guesses.push({ words: words.map(D.norm), result, ts: Date.now(), ...(extra || {}) });
    STATE.notice = null;
    refreshOutcome();

    // Draw it before saving, not after. Showing the guess does not depend on
    // storing it, and tying the two together meant one failure hid both.
    notify();
    log('recorded', result, words);
    await save();
    if (STATE.entry.outcome === 'lost') captureAnswersIfOver();
  }

  // A group the game has revealed.
  //
  // Found by structure, not by text. The row renders each word as its own
  // element and its combined text runs them together, so "MONARCH" followed
  // by "VIXEN" reads as "MONARCHVIXEN" and no amount of word-boundary
  // matching will find either. What is reliable is a container whose
  // children are, exactly, four of this puzzle's words.
  //
  // The game also names the category on that row and colours it, so both
  // come back with the words.
  function revealedGroups() {
    if (!STATE.entry) return [];
    const words = STATE.entry.words.map(D.norm);
    const isWord = (text) => words.includes(D.norm(text));

    const found = new Map();
    for (const element of document.querySelectorAll('ol, ul, div')) {
      const children = [...element.children];
      if (children.length < 4) continue;

      const named = children.filter((c) => isWord(c.textContent || ''));
      if (named.length !== 4) continue;

      const groupWords = named.map((c) => D.norm(c.textContent));
      if (new Set(groupWords).size !== 4) continue;

      const key = D.key(groupWords);
      if (found.has(key)) continue;
      found.set(key, {
        words: groupWords,
        title: categoryTitleNear(element, isWord),
        colour: backgroundNear(element),
      });
    }
    return [...found.values()];
  }

  // The category name sits beside the words, as the only other short piece
  // of text in the block around them.
  function categoryTitleNear(element, isWord) {
    let parent = element.parentElement;
    for (let step = 0; step < 3 && parent; step += 1) {
      const candidate = [...parent.children]
        .filter((child) => child !== element && !child.contains(element))
        .map((child) => (child.textContent || '').trim())
        .find((text) => text && text.length <= 60 && !isWord(text));
      if (candidate) return candidate;
      parent = parent.parentElement;
    }
    return null;
  }

  // The colour is on one of the wrappers rather than the list itself.
  function backgroundNear(element) {
    let node = element;
    for (let step = 0; step < 4 && node; step += 1) {
      const colour = getComputedStyle(node).backgroundColor;
      if (colour && colour !== 'transparent' && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(colour)) {
        return colour;
      }
      node = node.parentElement;
    }
    return null;
  }

  // What the game called the group just solved, and the colour it gave it.
  function revealedGroupFor(words) {
    const key = D.key(words);
    return revealedGroups().find((group) => D.key(group.words) === key) || null;
  }

  async function captureAnswersIfOver() {
    const entry = STATE.entry;
    if (!entry || entry.solution || entry.words.length !== 16) return;

    // Either we watched the game end, or we have arrived at a board the
    // game itself says is finished, which is what opening a puzzle after
    // the fact looks like.
    const record = gameRecord();
    const over = entry.outcome === 'lost' || (record && record.complete);
    if (!over) return;

    // The reveal animates one group at a time, so wait for all four rather
    // than reading halfway through it.
    const groups = await waitForGroups(4);
    if (!groups) return;

    // solution stays the plain list of word groups, because that is what
    // practice and the history list read. answers carries the rest of what
    // the reveal showed.
    entry.solution = groups.map((group) => group.words);
    entry.answers = groups.map((group) => ({
      words: group.words,
      name: group.title || null,
      colour: group.colour || null,
    }));
    entry.solutionFrom = 'revealed';
    if (record && record.complete && entry.outcome === 'in_progress') {
      entry.outcome = record.won ? 'solved' : 'lost';
    }
    await save();
    log('captured the revealed answers');
    notify();
  }

  async function waitForGroups(count, { capMs = 20000, stepMs = 400 } = {}) {
    const deadline = Date.now() + capMs;
    while (Date.now() < deadline) {
      const groups = revealedGroups();
      if (groups.length >= count && new Set(groups.flatMap((g) => g.words)).size === 16) {
        // Let the last row settle so its colour is the final one.
        await sleep(400);
        return revealedGroups();
      }
      await sleep(stepMs);
    }
    log('the reveal never completed; leaving this puzzle without answers');
    return null;
  }

  // Noticing a guess
  //
  // Rather than intercept the Submit button, watch the board for what only a
  // guess causes: a mistake spent, a message raised, or four words leaving.
  // That covers every way a guess can be made, the button, the keyboard or a
  // tap, and it survives the page being rebuilt underneath.
  //
  // Hooking the button lost guesses silently. It read the selection at the
  // instant of the click and gave up unless it saw exactly four words, so
  // any disagreement between the checkboxes and the game's own idea of the
  // selection meant the guess vanished with nothing said.
  //
  // The four words come from the last moment four were selected, which is
  // what was submitted.

  const WATCH_MS = 200;

  let lastFour = [];
  let seen = { mistakes: null, message: null, words: [], submit: null, recorded: null };
  // The last guess count seen for each record the game keeps. More than one
  // can be in play: yesterday's, today's, an archive puzzle.
  const countSeen = new Map();
  let pageReactedAt = 0;
  // The record a guess from this tab was last seen to land in, which makes
  // it the game on screen and not yesterday's or another puzzle's.
  let liveRecord = null;
  const pending = [];
  let resolving = false;

  function watchBoard() {
    // Start from what the game has already written down. There are three
    // starting points and they have to be told apart:
    //
    //   a fresh board, where the game has written nothing yet, so nothing
    //     is the same as none and the first guess takes the count to one
    //   a reload part way through, where a count already exists and must
    //     not be mistaken for a guess that just happened
    //   a page that keeps no such record, where the count stays absent and
    //     the page itself is read instead
    //
    // Getting this wrong cost the first guess of every game: the baseline
    // was absent rather than zero, so the step from nothing to one guess
    // did not count as growth.
    const atStart = gameRecord();
    seen.recorded = atStart ? atStart.guesses.length : 0;
    if (atStart) atStart.counts.forEach((count, id) => countSeen.set(id, count));

    setInterval(() => {
      if (!STATE.entry) return;

      const selection = selectedWords();
      if (selection.length === 4) lastFour = selection;

      const mistakes = mistakesRemaining();
      const message = messageProbe();
      const words = boardWords();
      const canSubmit = submitIsEnabled();
      const record = gameRecord();
      const recorded = record ? record.guesses.length : null;

      // The count only means something against a count from the same
      // record. On the day after a game, the record found at load is
      // yesterday's, and today's first guess replaces it with one holding a
      // single guess: fewer than before, so measured against yesterday's
      // count it never looked like growth and the first guess of every day
      // after the first was dropped. So the last count is kept per record.
      // One never seen before that holds exactly one guess is that guess;
      // one that turns up holding more was not made here just now, so it
      // is only a new baseline.
      const baseline = !record ? seen.recorded
        : countSeen.has(record.id) ? countSeen.get(record.id)
        : (recorded === 1 ? 0 : recorded);
      if (record) record.counts.forEach((count, id) => countSeen.set(id, count));

      const spentAMistake =
        seen.mistakes != null && mistakes != null && mistakes < seen.mistakes;

      // The game stops accepting the selection the instant it is submitted,
      // because it has now been tried. Four words still selected tells this
      // apart from simply deselecting one, which also disables the button.
      //
      // This matters because every other signal needs a reading from before
      // the guess: a mistake spent is only visible against an earlier count.
      // If that count cannot be read yet, the first guess of the game goes
      // unnoticed and the second one works, which is exactly how it looks
      // when it goes wrong.
      const submitJustLocked =
        seen.submit === true && canSubmit === false && selection.length === 4;
      const freshMessage =
        !!message &&
        (!seen.message || message.node !== seen.message.node || message.text !== seen.message.text);
      const fourWordsLeft = seen.words.length >= 4 && words.length === seen.words.length - 4;

      // When the game keeps its own record, that record is the only thing
      // worth believing: it grows once per guess the game actually took.
      // Reading the page instead means a message that arrives while a new
      // selection is sitting there can be mistaken for a guess nobody made.
      const recordGrew = recorded != null && recorded > baseline;
      // Once the game has written a guess down, that record is the only
      // thing worth believing: it grows once per guess the game actually
      // took, so a message arriving while a new selection sits there
      // cannot be mistaken for a guess nobody made. Until then there is
      // nothing to believe yet, so the page is read as before. A guess
      // caught both ways is caught once, by the duplicate check below.
      if (spentAMistake || fourWordsLeft || submitJustLocked) pageReactedAt = Date.now();

      // The record is shared by every tab on the site, so it also grows
      // when another tab makes a guess, and four words merely selected
      // here were then written down as a guess nobody made. The guess is
      // this tab's if the game's own positions for it are the words last
      // selected here, or failing that, if this page visibly took a guess
      // in the last few seconds.
      const mine = !recordGrew || lastFour.length !== 4
        || cardsAre(record.guesses[record.guesses.length - 1], lastFour)
        || Date.now() - pageReactedAt < 5000;

      if (recordGrew && mine) liveRecord = record.id;
      if (record && record.complete && record.id === liveRecord && !STATE.entry.endedAs) {
        STATE.entry.endedAs = record.won ? 'solved' : 'lost';
        // After the last guess has been written down, so the reveal is
        // read with every guess in place.
        setTimeout(() => {
          refreshOutcome();
          notify();
          save();
          captureAnswersIfOver();
        }, 2500);
      }

      const reacted = recorded != null
        ? recordGrew && mine
        : spentAMistake || freshMessage || fourWordsLeft || submitJustLocked;
      // A guess already in the log is let through when the record speaks,
      // so a verdict entered by hand can be put right by the game's own.
      const known =
        pending.some((p) => D.key(p.picked) === D.key(lastFour)) ||
        (!recordGrew && D.alreadyTried(STATE.entry.guesses, lastFour));

      // The remembered four have to have been on the board a moment ago. If
      // they are words that left earlier, this is a stale selection, and
      // treating it as a guess would read "those words are gone" as a solve
      // and show a group that was never found.
      //
      // That check is about trusting what is on screen, so it does not
      // apply when the game's own record is the thing that spoke. The
      // record is written about a second after the guess, by which time a
      // solved group has already left the board, and requiring the words
      // to still have been there lost every guess that completed a group.
      const wereOnTheBoard =
        recordGrew || !seen.words.length || lastFour.every((w) => seen.words.includes(w));

      if (reacted && lastFour.length === 4 && wereOnTheBoard && !known) {
        pending.push({
          picked: lastFour,
          mistakes: seen.mistakes,
          message: seen.message,
          // The button going dead means the game took it: it will not offer
          // the same selection twice.
          accepted: submitJustLocked,
          recorded: baseline,
        });
        resolvePending();
      }

      seen = {
        mistakes, message, words, submit: canSubmit,
        // Keep the last real count. Before the first guess there is no
        // record to read, and forgetting the baseline would make the first
        // guess invisible all over again.
        recorded: recorded != null ? recorded : seen.recorded,
      };
    }, WATCH_MS);
  }

  async function resolvePending() {
    if (resolving) return;
    resolving = true;
    try {
      while (pending.length) {
        const before = pending.shift();
        await waitForResponse(before);

        const messageAfter = messageProbe();
        const onBoard = boardWords();

        // What the game wrote down beats anything read off the page.
        const written = verdictSince(before.recorded);

        const result = written || D.classifySubmit({
          message: messageAfter && messageAfter.kind,
          // The same element carrying the same message never changed, so it
          // belongs to an earlier guess.
          messageStale: !!(
            messageAfter &&
            before.message &&
            messageAfter.kind === before.message.kind &&
            messageAfter.node === before.message.node &&
            messageAfter.text === before.message.text
          ),
          // A solve is the only thing that takes words off the board.
          pickedGone: before.picked.every((w) => !onBoard.includes(w)),
          boardPresent: onBoard.length > 0,
          mistakesBefore: before.mistakes,
          mistakesAfter: mistakesRemaining(),
          accepted: before.accepted === true,
          // What was on screen when this went in, which decides whether a
          // silent result could be a one-away the game declined to repeat.
          priorMessage: before.message && before.message.kind,
        });

        // The game refused the guess, so there is nothing new to learn from
        // it. Say so rather than appearing to do nothing: a refusal and a
        // broken extension look identical from the outside, and deleting a
        // row and re-submitting the same four words is a quick way to get
        // one.
        if (result === 'ignore') {
          STATE.notice = `The game would not take ${before.picked.join(', ')}: it says you have already tried that.`;
          notify();
          continue;
        }

        // A solved group gets the game's own colour for it, read off the
        // row the game just revealed.
        let extra = null;
        if (result === 'correct') {
          const group = revealedGroupFor(before.picked);
          extra = { colour: (group && group.colour) || null, category: (group && group.title) || null };
        }

        // Anything we did not actually observe is stored as 'unknown' and
        // waits for a human. Defaulting to 'wrong' would quietly corrupt
        // every deduction downstream, which is the failure worth avoiding.
        await record(before.picked, result, extra, !!written);
      }
    } finally {
      resolving = false;
    }
  }

  // --- startup ---------------------------------------------------------

  // The grid does not exist until the splash screen's Play button is used, so
  // wait for it to show up instead of polling on a timer.
  function waitForBoard() {
    // One attempt at a time. The observer fires many times while the board
    // renders, and two attempts in flight both created a record and both
    // started a watcher.
    let attaching = null;
    const tryAttach = () => {
      if (!attaching) attaching = attachOnce().finally(() => { attaching = null; });
      return attaching;
    };
    const attachOnce = async () => {
      if (STATE.entry) return true;

      const words = boardWords();
      if (words.length && !words.some((w) => !w)) return attach(words);

      // A finished puzzle has no tiles left, only the four revealed rows.
      // Refusing to attach to that meant opening the board after a game
      // showed nothing at all, and meant a reveal that was missed the
      // first time, by closing the tab during it or by it running long,
      // could never be read on any later visit. The answers were gone for
      // good and the puzzle could never be practised.
      //
      // Nothing on the board. If the game says this puzzle is finished,
      // the panel should still come up and show what was recorded, rather
      // than the page looking as though the extension is not installed.
      //
      // The words cannot be read back off the page here. Reloading a
      // finished board renders no tiles and no revealed rows at all, only
      // the page's own furniture, so what is stored is the only source
      // for which puzzle this is. Checked on 7 December 2026: zero tiles,
      // and the only groups of four to be found were the navigation
      // drawer and the footer.
      const record = gameRecord();
      if (record && record.complete) return resumeFinished();

      return false;
    };

    tryAttach().then((ok) => {
      if (ok) { watchBoard(); captureAnswersIfOver(); return notify(); }
      let started = false;
      const obs = new MutationObserver(async () => {
        if ((await tryAttach()) && !started) {
          started = true;
          obs.disconnect();
          watchBoard();
          notify();
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
    });
  }

  // Exposed so the panel layer can read and correct what was recorded.
  globalThis.ConnectionsHelper = {
    STATE,
    record,
    save,
    refreshOutcome,
    notify,
    captureAnswersIfOver,
    // Called before a guess is removed, so a save cannot restore it.
    forget: (words) => forgotten.add(D.key(words)),
    tiles,
    boardWords,
    selectedWords,
    mistakesRemaining,
    messageProbe,
  };

  waitForBoard();
})();
