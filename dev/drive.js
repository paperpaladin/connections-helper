'use strict';

// Drives the real extension against the stand-in board, the way a player
// would: click four tiles, press Submit, wait for the board to respond, then
// check what actually ended up in storage.
//
// Run a scenario from the console or the test runner:
//   await runScenario('play')
//
// Scenarios are separate page loads on purpose, because "does a reload resume
// the right puzzle" is one of the things being tested.

(function () {
  const CH = () => globalThis.ConnectionsHelper;
  const B = () => globalThis.FakeBoard;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(label, test, timeout = 8000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      // Awaited, so a test that is itself async is waited for rather than
      // counted as passed the moment it hands back a promise.
      if (await test()) return true;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${label}`);
  }

  const guesses = () => (CH().STATE.entry ? CH().STATE.entry.guesses : []);
  const last = () => guesses()[guesses().length - 1];

  // Play one guess and wait for the extension to record a verdict for it.
  async function guess(words, { expectNoRecord = false } = {}) {
    const before = guesses().length;
    B().pick(words);
    B().submit();
    if (expectNoRecord) {
      // Long enough for the board to respond and the extension to settle.
      await sleep(B().RESPONSE_DELAY + 2200);
      return null;
    }
    await waitFor(`a verdict for ${words.join(' ')}`, () => guesses().length > before);
    return last().result;
  }

  // Read it back the way the extension does, through storage.js. Going
  // straight to chrome.storage here would assume a calling convention, which
  // is the very thing being tested.
  async function storedEntries() {
    const data = await globalThis.ConnectionsStorage.get('puzzles');
    return (data && data.puzzles) || {};
  }

  const checks = [];
  const check = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    checks.push({ name, ok, actual, expected });
  };
  const checkThat = (name, ok, detail) => checks.push({ name, ok: !!ok, actual: detail });

  const SCENARIOS = {
    // The main run: every verdict the extension can reach, in one game.
    async play() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const entry = CH().STATE.entry;

      // Which calling convention storage.js settled on. Both must work.
      const wantedCallbacks = new URLSearchParams(location.search).get('storage') === 'callback';
      check('storage used the right calling convention',
        globalThis.ConnectionsStorage.style(), !wantedCallbacks);

      check('16 words captured', entry.words.length, 16);
      checkThat(
        'words are not doubled',
        entry.words.every((w) => w === 'MARBLE' || !w.startsWith(w.slice(0, w.length / 2).repeat(2))),
        entry.words.slice(0, 3)
      );
      check('a word reads cleanly', entry.words.includes('MARBLE'), true);
      check('starts with no guesses', entry.guesses.length, 0);

      check('a plain miss is recorded as wrong',
        await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']), 'wrong');
      check('mistake counter moved', B().mistakes(), 3);

      check('three of a group is recorded as one away',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');

      // The regression that matters. The "One away..." message from the guess
      // above is still on screen when this one is submitted, and it must not
      // be read as this guess's verdict. Waiting for the message to be
      // replaced or to go makes a plain miss identifiable rather than
      // ambiguous, so this now resolves properly instead of asking a human.
      const lingering = B().toastText();
      checkThat('the previous message is still on screen', /one away/i.test(lingering), lingering);
      const verdict = await guess(['COPPER', 'PEWTER', 'GLIMMER', 'CABLE']);
      checkThat('the old message is not taken as this guess\'s verdict', verdict !== 'one_away', verdict);
      check('and the miss is identified rather than left for a human', verdict, 'wrong');

      // A repeat is refused by the game and must not be logged twice.
      const countBefore = guesses().length;
      await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR'], { expectNoRecord: true });
      check('a refused repeat is not recorded again', guesses().length, countBefore);
      check('a refusal costs no mistake', B().mistakes(), 1);

      check('a solved group is recorded as correct',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ']), 'correct');
      checkThat('solved words leave the board', !B().onBoard().includes('MARBLE'), B().onBoard().length);

      // The panel is drawn before the write completes, on purpose, so give
      // storage a moment to catch up rather than reading it the instant the
      // guess appears.
      await waitFor('storage to catch up', async () => {
        const all = await storedEntries();
        const entry = Object.values(all)[0];
        return entry && entry.guesses.length === guesses().length;
      }, 8000).catch(() => null);

      const stored = await storedEntries();
      const only = Object.values(stored)[0];
      check('one puzzle in storage', Object.keys(stored).length, 1);
      check('storage has every guess', only.guesses.length, guesses().length);
      check('storage survives outside memory', only.words.length, 16);
      // Every control in the panel needs a name a screen reader can say.
      // The icon buttons and the per-row controls are all symbols, so none
      // of them gets one from its own text.
      const shadow = document.getElementById('connections-helper-root').shadowRoot;
      const controls = [...shadow.querySelectorAll('button, select, input')];
      // How a name is actually arrived at: an explicit label, else the
      // label wrapped around the control, else the control's own text.
      const named = (c) => (
        c.getAttribute('aria-label')
        || (c.closest('label') || {}).textContent
        || c.textContent || ''
      ).trim();
      const nameless = controls
        .filter((c) => !named(c) || /^[^a-zA-Z0-9]+$/.test(named(c)))
        .map((c) => `${c.tagName.toLowerCase()}.${c.className}`);
      // Counted as well as filtered. An earlier version of this looked only
      // at controls with a layout box, and the panel is collapsed here, so
      // it passed while examining nothing at all.
      checkThat('there are controls to check', controls.length > 5, controls.length);
      check('every control in the panel has a name', nameless, []);

      return 'played';
    },

    // Second load, same words: the extension must pick the game back up.
    async resume() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const entry = CH().STATE.entry;
      check('resumed rather than starting over', entry.guesses.length > 0, true);
      check('resumed the same 16 words', entry.words.length, 16);
      checkThat('kept the earlier verdicts',
        entry.guesses.some((g) => g.result === 'one_away') && entry.guesses.some((g) => g.result === 'correct'),
        entry.guesses.map((g) => g.result));

      const stored = await storedEntries();
      check('did not create a second record', Object.keys(stored).length, 1);
      return 'resumed';
    },

    // The first guess of the game, with the mistake counter not readable
    // until after it. This is the reported failure: first guess missed,
    // second one fine.
    async coldstart() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      checkThat('the counter is not readable yet',
        CH().mistakesRemaining() === null || CH().mistakesRemaining() === 0,
        CH().mistakesRemaining());

      const first = await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']);
      check('the very first guess is still recorded', first, 'wrong');
      check('and it is the only one', guesses().length, 1);

      const second = await guess(['GRANITE', 'COPPER', 'FLICKER', 'CABLE']);
      check('the second as well', second, 'wrong');
      check('both are there', guesses().length, 2);
      return 'coldstart';
    },

    // A solved group should be shown in the colour the game gave it, not a
    // colour of the panel's own choosing.
    async colours() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const root = () => {
        const host = document.getElementById('connections-helper-root');
        return host && host.shadowRoot;
      };

      check('the group is solved', await guess(['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ']), 'correct');
      await sleep(700);

      const recorded = guesses()[guesses().length - 1];
      const expected = B().CATEGORY_COLOURS[0];
      check('the game\'s colour was read back', recorded.colour, expected);

      const swatch = root().querySelector('.tried .row.correct .swatch');
      checkThat('the colour box matches', swatch && swatch.style.background === expected,
        swatch && swatch.style.background);

      const row = root().querySelector('.solved');
      checkThat('and so does the solved row', row && row.style.background === expected,
        row && row.style.background);

      // The game names the group as well as colouring it.
      check('the category name was read back', recorded.category, B().CATEGORY_NAMES[0]);
      const name = root().querySelector('.solved .solved-name');
      checkThat('and the panel shows it', name && name.textContent === B().CATEGORY_NAMES[0],
        name && name.textContent);
      return 'colours';
    },

    // Deleting a recorded guess with the row's x, then guessing again. The
    // report is that nothing records after that.
    async deleted() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const root = () => {
        const host = document.getElementById('connections-helper-root');
        return host && host.shadowRoot;
      };
      const rows = () => (root() ? root().querySelectorAll('.tried .row').length : -1);

      check('first guess recorded', await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      await sleep(500);
      check('and shown', rows(), 1);

      // Press the x on that row, the way a person would.
      const x = root().querySelector('.tried .row .del');
      checkThat('the row has an x to press', !!x, !!x);
      x.click();
      await sleep(800);
      check('the row went away', rows(), 0);
      check('and so did the stored guess', guesses().length, 0);

      // Re-submitting the same four is what a person reaches for after
      // deleting a row, and the game will not allow it: the board remembers
      // the attempt even though the extension no longer does, so the button
      // stays dead.
      B().pick(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']);
      // Compared, not merely truthy: submit() answers with a word either way.
      check('the game will not re-offer a guess it already took',
        B().submit(), 'submit unavailable');
      check('so nothing is recorded for it', guesses().length, 0);

      // Now guess again. This is what is said to stop working.
      const second = await guess(['GLIMMER', 'FLICKER', 'SPARKLE', 'COPPER']);
      await sleep(600);
      check('the next guess is still recorded', second, 'one_away');
      check('and drawn', rows(), 1);
      checkThat('and the notice cleared', !CH().STATE.notice, CH().STATE.notice);

      const third = await guess(['ANCHOR', 'CABLE', 'PEACOCK', 'MARBLE']);
      await sleep(600);
      check('and the one after that', third, 'one_away');
      check('both are listed', rows(), 2);
      return 'deleted';
    },

    // One failed write must not take the panel down with it. The old code
    // chained each save onto the last, so a single rejection poisoned the
    // chain for good, and because the redraw came after that await the panel
    // froze on whatever it was showing. That is what "it records the first
    // guess then stops" looked like.
    async flaky() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const panel = () => {
        const host = document.getElementById('connections-helper-root');
        return host && host.shadowRoot ? host.shadowRoot.querySelectorAll('.tried .row').length : -1;
      };

      check('first guess recorded', await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']), 'wrong');
      await sleep(400);
      check('and drawn, despite the write failing', panel(), 1);
      checkThat('the panel says storage is in trouble', !!CH().STATE.saveError, CH().STATE.saveError);

      check('second guess still recorded', await guess(['GRANITE', 'COPPER', 'FLICKER', 'CABLE']), 'wrong');
      await sleep(400);
      check('and drawn', panel(), 2);

      check('third guess still recorded', await guess(['SLATE', 'PEWTER', 'SPARKLE', 'PEACOCK']), 'wrong');
      await sleep(600);
      check('and drawn', panel(), 3);

      // Only the first write failed, so the later ones should have landed.
      const stored = await storedEntries();
      const only = Object.values(stored)[0];
      checkThat('writing recovered after the failure', !!only && only.guesses.length === 3,
        only ? only.guesses.length : 'nothing stored');
      checkThat('and the warning cleared', !CH().STATE.saveError, CH().STATE.saveError);
      return 'flaky';
    },

    // Two guesses in quick succession, the second submitted while the
    // extension is still working out the first. A person iterating on a
    // one-away does this constantly: deselect a word, pick another, submit.
    async rapid() {
      await waitFor('the extension to attach', () => CH().STATE.entry);

      B().pick(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']);
      B().submit();
      await sleep(900);                 // the extension is still waiting
      B().pick(['GLIMMER', 'FLICKER', 'SPARKLE', 'COPPER']);
      B().submit();

      await waitFor('both guesses to be recorded', () => guesses().length >= 2, 20000)
        .catch(() => null);

      check('both guesses were recorded', guesses().length, 2);
      check('the first was kept', guesses()[0] && guesses()[0].result, 'one_away');
      check('the second was not dropped', guesses()[1] && guesses()[1].result, 'one_away');
      return 'rapid';
    },

    // Two one-away results in a row, the second submitted while the first
    // message is still on screen. The game queues the second message behind
    // the first, so this is the case that used to come back undetected, and
    // it is a common one in real play: you get one away, swap a word, and
    // try again.
    async consecutive() {
      await waitFor('the extension to attach', () => CH().STATE.entry);

      check('the first one away is recorded',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');

      await sleep(1200);   // well inside the message's life
      checkThat('the first message is still on screen', /one away/i.test(B().toastText()), B().toastText());

      check('the second one away is recorded too, with no help',
        await guess(['MARBLE', 'GRANITE', 'QUARTZ', 'COPPER']), 'one_away');

      check('neither was left for a human', guesses().filter((g) => g.result === 'unknown').length, 0);
      check('both were counted as mistakes', B().mistakes(), 2);
      return 'consecutive';
    },

    // Two tabs open on the same puzzle. Each holds its own copy of the
    // entry and a save writes the whole thing, so without care the second
    // tab to save drops whatever the first recorded meanwhile. The other
    // tab is stood in for by writing to storage behind this one's back,
    // which is exactly what it would look like from here.
    async twotabs() {
      await waitFor('the extension to attach', () => CH().STATE.entry);

      check('this tab records its own guess',
        await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']), 'wrong');

      const all = await storedEntries();
      const date = Object.keys(all)[0];
      all[date].guesses.push({
        words: ['GRANITE', 'COPPER', 'FLICKER', 'CABLE'], result: 'wrong', ts: Date.now(),
      });
      await globalThis.ConnectionsStorage.set({ puzzles: all });
      check('the other tab has written a second', all[date].guesses.length, 2);

      check('this tab records a third',
        await guess(['SLATE', 'PEWTER', 'SPARKLE', 'PEACOCK']), 'wrong');

      const after = (await storedEntries())[date].guesses.map((g) => g.words.join('+'));
      check('all three survived', after.length, 3);
      checkThat('including the one this tab never saw',
        after.some((w) => w.includes('GRANITE')), after.join(' | '));

      // Deleting here must still mean deleted, rather than coming back
      // from the copy on disk that has not caught up yet.
      CH().forget(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']);
      CH().STATE.entry.guesses = CH().STATE.entry.guesses.filter(
        (g) => !g.words.includes('MARBLE'));
      await CH().save();
      const left = (await storedEntries())[date].guesses.map((g) => g.words.join('+'));
      check('a deleted guess stays deleted', left.length, 2);
      checkThat('and it is the right one that went',
        !left.some((w) => w.includes('MARBLE')), left.join(' | '));
      return 'twotabs';
    },

    // Opening the board part way through a game. The game's record
    // already holds guesses, and none of them happened just now, so none
    // of them is a guess to record.
    async stale() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const held = JSON.parse(localStorage.getItem('games-state-connections/ANON'))
        .states[0].data.guesses.length;
      check('the game is already part way through', held, 2);

      await sleep(1600);
      check('nothing was invented from what was already there', guesses().length, 0);

      check('and a real guess still lands',
        await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']), 'wrong');
      check('exactly one recorded', guesses().length, 1);
      return 'stale';
    },

    // The day after. The record found at load belongs to yesterday's
    // puzzle and holds more guesses than today's will for a while, so
    // counting against it made the first guess of the day invisible.
    async nextday() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const held = JSON.parse(localStorage.getItem('games-state-connections/ANON')).states[0];
      check('yesterday\'s record is still there at load', held.data.guesses.length, 6);
      check('and it is a different puzzle', held.puzzleId, '9999');
      check('nothing is recorded from it', guesses().length, 0);

      check('the first guess of the new day is recorded',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      check('and it is the only one', guesses().length, 1);
      check('the second as well',
        await guess(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']), 'wrong');
      check('and a solve',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ']), 'correct');
      check('three in all', guesses().length, 3);
      return 'nextday';
    },

    // Back on the daily puzzle after an archive one. Both are under the
    // key, the other was played more recently and holds more guesses.
    async archive() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const states = JSON.parse(localStorage.getItem('games-state-connections/ANON')).states;
      check('two puzzles are under the key', states.length, 2);
      check('the first guess back is recorded',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      check('and it is the only one', guesses().length, 1);
      return 'archive';
    },

    // A guess made in another tab while four words sit selected in this
    // one. The record is shared, so it grows here too, and the selection
    // used to be written down as a guess nobody made.
    async othertab() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      B().pick(['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR']);
      await sleep(600);
      B().guessElsewhere(['GRANITE', 'COPPER', 'FLICKER', 'CABLE']);
      await sleep(2500);
      check('a selection is not a guess', guesses().length, 0);
      check('and a real one from here still lands',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      check('one in all', guesses().length, 1);
      return 'othertab';
    },

    // Installed part way through, with a group already solved and nothing
    // of ours stored. It used to wait for sixteen tiles that never came.
    async midgame() {
      await waitFor('the extension to attach', () => CH().STATE.entry, 5000).catch(() => null);
      checkThat('it attaches to a board with a group already gone', !!CH().STATE.entry, 'not attached');
      if (!CH().STATE.entry) return 'midgame';
      check('with the twelve words that are left', CH().STATE.entry.words.length, 12);
      checkThat('and says the earlier guesses are missing', /already under way/.test(CH().STATE.notice || ''), CH().STATE.notice);
      check('a guess from here on is recorded',
        await guess(['BRONZE', 'COPPER', 'PEWTER', 'GLIMMER']), 'one_away');
      check('and a solve',
        await guess(['BRONZE', 'COPPER', 'PEWTER', 'NICKEL']), 'correct');
      check('two in all', guesses().length, 2);

      // The game ends on its fourth miss, of which only two are ours.
      check('the miss that ends the game',
        await guess(['GLIMMER', 'FLICKER', 'ANCHOR', 'CABLE']), 'wrong');
      await waitFor('the ending to be believed', () => CH().STATE.entry.outcome === 'lost', 6000).catch(() => null);
      check('is known to have ended it, on two misses of our own', CH().STATE.entry.outcome, 'lost');
      return 'midgame';
    },

    // Recorded by hand with the wrong verdict, then submitted for real.
    // What the game says is what it scored.
    async byhand() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      await CH().record(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE'], 'wrong');
      check('entered by hand as a miss', last().result, 'wrong');
      B().pick(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']);
      check('the game still takes it', B().submit(), 'submitted');
      await waitFor('the game to put it right', () => last().result === 'one_away', 6000).catch(() => null);
      check('and its verdict replaces the one entered by hand', last().result, 'one_away');
      check('without a second row', guesses().length, 1);
      return 'byhand';
    },

    // A second key with the same prefix, holding somebody's old game. The
    // live game writes to the usual key, and that is the one to follow.
    async otherkey() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      checkThat('a second record is lying around',
        !!localStorage.getItem('games-state-connections/00000000'), 'none');

      check('the first guess is recorded all the same',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      check('and a solve after it',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'QUARTZ']), 'correct');
      check('two in all', guesses().length, 2);
      return 'otherkey';
    },

    // The same two guesses with the game's own record unavailable, which
    // is what blocked storage or a layout that keeps it elsewhere looks
    // like. Reading the page alone cannot tell a muffled one-away from a
    // plain miss, so the honest answer is to ask rather than to pick the
    // one that rules out a real group.
    async muffled() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      checkThat('the game is keeping no record to read',
        !localStorage.getItem('games-state-connections/ANON'), 'none');

      check('the first one away is recorded',
        await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');

      await sleep(1200);   // well inside the message's life
      checkThat('its message is still on screen', /one away/i.test(B().toastText()), B().toastText());

      const second = await guess(['MARBLE', 'GRANITE', 'QUARTZ', 'COPPER']);
      check('the second is not called a miss', second, 'unknown');
      check('it is left for a human to settle',
        guesses().filter((g) => g.result === 'unknown').length, 1);
      check('and nothing has been ruled out on the strength of it',
        CH().STATE.entry.guesses.filter((g) => g.result === 'wrong').length, 0);
      return 'muffled';
    },

    // A one-away after the toast has cleared is a fresh signal again.
    async linger() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      check('first one away', await guess(['MARBLE', 'GRANITE', 'SLATE', 'BRONZE']), 'one_away');
      await sleep(B().TOAST_LIFE + 400);
      checkThat('toast has cleared', B().toastText() === '', B().toastText());
      check('a fresh one away is still trusted',
        await guess(['GLIMMER', 'FLICKER', 'SPARKLE', 'COPPER']), 'one_away');
      return 'lingered';
    },

    // Four misses ends the game and reveals the answers.
    async lose() {
      await waitFor('the extension to attach', () => CH().STATE.entry);
      const misses = [
        ['MARBLE', 'BRONZE', 'GLIMMER', 'ANCHOR'],
        ['GRANITE', 'COPPER', 'FLICKER', 'CABLE'],
        ['SLATE', 'PEWTER', 'SPARKLE', 'PEACOCK'],
        ['QUARTZ', 'NICKEL', 'SHIMMER', 'HERALD'],
      ];
      const results = [];
      for (const m of misses) results.push(await guess(m));
      check('every miss recorded as wrong', results, ['wrong', 'wrong', 'wrong', 'wrong']);
      check('game recorded as lost', CH().STATE.entry.outcome, 'lost');

      await waitFor('the revealed answers to be captured',
        () => CH().STATE.entry.solution, 9000);
      const solution = CH().STATE.entry.solution;
      check('all four groups captured', solution.length, 4);
      check('covering all sixteen words', new Set(solution.flat()).size, 16);
      check('marked as coming from the reveal', CH().STATE.entry.solutionFrom, 'revealed');

      const real = B().SOLUTION.map((g) => g.slice().sort().join('|')).sort();
      const got = solution.map((g) => g.slice().sort().join('|')).sort();
      check('and they are the right groups', got, real);
      check('with the names the game gave them',
        (CH().STATE.entry.answers || []).map((a) => a.name).sort(), B().CATEGORY_NAMES.slice().sort());
      check('and the colours it gave them',
        (CH().STATE.entry.answers || []).map((a) => a.colour).sort(), B().CATEGORY_COLOURS.slice().sort());

      // Having captured them, the panel has to actually show them.
      const shadow = document.getElementById('connections-helper-root').shadowRoot;
      await waitFor('the panel to show the answers',
        () => shadow.querySelectorAll('.solved').length === 4, 5000);
      check('the panel shows all four groups', shadow.querySelectorAll('.solved').length, 4);
      check('each with its name',
        [...shadow.querySelectorAll('.solved .solved-name')].map((n) => n.textContent).sort(),
        B().CATEGORY_NAMES.slice().sort());
      check('and the heading says what they are',
        shadow.querySelector('.solved-heading').textContent, 'The groups');
      return 'lost';
    },
  };

  globalThis.runScenario = async function runScenario(name) {
    checks.length = 0;
    try {
      await SCENARIOS[name]();
    } catch (err) {
      checks.push({ name: `scenario ${name} threw`, ok: false, actual: err.message });
    }
    const failed = checks.filter((c) => !c.ok);
    return {
      scenario: name,
      passed: checks.length - failed.length,
      total: checks.length,
      failures: failed,
    };
  };

  globalThis.resetStore = () => globalThis.__clearStore();

  function show(result) {
    const box = document.getElementById('results');
    if (!box) return;
    const ok = result.failures.length === 0;
    box.hidden = false;
    box.className = ok ? 'pass' : 'fail';
    const lines = [`${result.scenario}: ${result.passed}/${result.total} checks passed`];
    result.failures.forEach((f) => {
      lines.push(`  FAILED  ${f.name}` + (f.expected !== undefined
        ? `\n          wanted ${JSON.stringify(f.expected)}, got ${JSON.stringify(f.actual)}`
        : `\n          ${JSON.stringify(f.actual)}`));
    });
    box.textContent = lines.join('\n');
  }

  // A scenario named in the URL runs on its own, so each one is a single
  // page load: harness.html?scenario=play
  const wanted = new URLSearchParams(location.search).get('scenario');
  if (wanted && SCENARIOS[wanted]) {
    globalThis.__result = null;
    runScenario(wanted).then((r) => {
      globalThis.__result = r;
      show(r);
    });
  }
})();
