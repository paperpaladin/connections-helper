'use strict';

// Pure reasoning about Connections guesses. No DOM, no storage, no browser
// APIs, so `node test.js` can exercise all of it directly.
//
// A guess is { words: [4 strings], result: 'correct'|'one_away'|'wrong'|'unknown' }.
// 'unknown' means we watched the page and could not tell what happened. Those
// contribute nothing to the reasoning until a human resolves them, which is
// the point: a wrong verdict is worse than no verdict.

(function (root) {
  const norm = (w) => String(w).trim().toUpperCase();
  const key = (words) => words.map(norm).sort().join('|');

  const isSubset = (inner, outer) => {
    const have = new Set(outer.map(norm));
    return inner.every((w) => have.has(norm(w)));
  };

  // The four 3-word subsets of a 4-word guess. When the game says "One
  // away...", exactly one of these is three-quarters of a real group.
  const triplesOf = (words) => words.map((_, i) => words.filter((__, j) => j !== i));

  const solvedWords = (guesses) =>
    new Set(
      guesses
        .filter((g) => g.result === 'correct')
        .flatMap((g) => g.words.map(norm))
    );

  const alreadyTried = (guesses, words) => {
    const k = key(words);
    return guesses.some((g) => key(g.words) === k);
  };

  // Everything the guess log implies, ready to render.
  function analyze(guesses, allWords) {
    const solved = solvedWords(guesses);
    const wrong = guesses.filter((g) => g.result === 'wrong').map((g) => g.words);
    const oneAway = guesses.filter((g) => g.result === 'one_away').map((g) => g.words);

    // live: still-possible group cores. dead: cores a wrong guess disproved.
    const live = new Map();
    const dead = new Map();

    // Counted per distinct guess. A trio's count is read as confidence, so
    // the same guess appearing twice in a record must not look like two
    // independent confirmations of it.
    const distinctOneAway = [...new Map(oneAway.map((g) => [key(g), g])).values()];

    for (const guess of distinctOneAway) {
      for (const trio of triplesOf(guess)) {
        // A solved word is off the board. Any trio mentioning one is either
        // already settled or was impossible, and either way it is not
        // something left to work out.
        if (trio.some((w) => solved.has(norm(w)))) continue;

        // The hard elimination, and the most underused fact in the game: a
        // plain wrong guess means no three of those four words share a group,
        // because three would have produced "One away..." instead.
        const killer = wrong.find((w) => isSubset(trio, w));
        const bucket = killer ? dead : live;
        const k = key(trio);
        if (!bucket.has(k)) {
          bucket.set(k, {
            words: trio.map(norm).sort(),
            count: 0,
            killedBy: killer ? killer.map(norm) : null,
          });
        }
        bucket.get(k).count++;
      }
    }

    // Disproved once is disproved regardless of what order we saw things in.
    for (const k of dead.keys()) live.delete(k);

    const rank = (a, b) =>
      b.count - a.count || a.words.join().localeCompare(b.words.join());

    return {
      remaining: (allWords || []).map(norm).filter((w) => !solved.has(w)),
      solvedGroups: guesses
        .filter((g) => g.result === 'correct')
        .map((g) => g.words.map(norm)),
      // Implied by more than one separate one-away guess is a near-certain
      // real category core.
      impliedTrios: [...live.values()].sort(rank),
      eliminatedTrios: [...dead.values()].sort(rank),
      ruledOut: wrong.map((w) => w.map(norm)),
      // A one-away guess costs a mistake exactly like any other miss, so it
      // counts here too - otherwise the panel would show 2 mistakes used
      // while the game is one guess from locking you out.
      mistakes: wrong.length + oneAway.length,
      unresolved: guesses.filter((g) => g.result === 'unknown').length,
    };
  }

  // What a submit scored, decided from what the page did.
  //
  // Kept here, pure and exhaustively tested, because the ordering is easy to
  // get wrong and expensive when it is. Two traps drive the order:
  //
  //  1. A one-away guess also costs a mistake, so the mistake counter cannot
  //     distinguish "one away" from "plain wrong" on its own.
  //  2. A guess can be identified without the mistake counter at all: if the
  //     game accepted it (`accepted`), nothing left the board and no message
  //     was raised, it was a plain miss.
  //  3. NYT's toast lingers for seconds after the guess that caused it. A
  //     stale "One away..." read as the verdict for the *next* guess would
  //     invent constraints that were never true, which is worse than having
  //     no verdict at all. So a message is only trusted while fresh, and an
  //     ambiguous one defers to a human instead of being guessed at.
  //
  // Returns 'ignore' for a guess the game refused, and 'unknown' whenever the
  // signals do not add up.
  function classifySubmit(o) {
    const mistakesDropped =
      o.mistakesBefore != null && o.mistakesAfter != null && o.mistakesAfter < o.mistakesBefore;
    const fresh = !o.messageStale;

    // The game will not raise a second "One away..." while the first one is
    // still on screen. It drops it rather than holding it back, so a guess
    // played into a live one-away can spend a mistake and say nothing at
    // all, which looks exactly like a plain miss. Measured on the live page
    // on 7 December 2026.
    //
    // Calling that a miss is the expensive way to be wrong, because a miss
    // rules out every trio inside the guess, and one of those trios is
    // three quarters of a real group. Better to ask.
    const couldBeMuffled = o.priorMessage === 'one_away' && o.message !== 'one_away';

    // The four words left the board and nothing was charged for it. On the
    // final group the board disappears altogether, which is why a readable
    // mistake counter stands in for a visible board in that case.
    if (o.pickedGone && !mistakesDropped && (o.boardPresent || o.mistakesAfter != null)) {
      return 'correct';
    }

    if (fresh && o.message === 'already_guessed') return 'ignore';
    if (fresh && o.message === 'one_away') return 'one_away';

    if (mistakesDropped) {
      // A mistake was charged, but a leftover one-away toast, or one that
      // was showing when this went in, means we cannot tell which kind of
      // miss this was. Ask rather than assume.
      if (o.message === 'one_away' || couldBeMuffled) return 'unknown';
      return 'wrong';
    }

    // The game took the guess, nothing left the board, and it raised no
    // message. That is a plain miss, and it can be told without ever reading
    // the mistake counter, which matters for the first guess of a game when
    // there is no earlier count to compare against. A one-away message that
    // cannot be dated is still ambiguous, so it is left alone.
    if (o.accepted && !o.pickedGone && o.message !== 'one_away') {
      return couldBeMuffled ? 'unknown' : 'wrong';
    }

    // Nothing changed at all and the game is saying it refused the guess.
    if (o.message === 'already_guessed') return 'ignore';

    return 'unknown';
  }

  // Scoring for the practice board, matching the real game's rule.
  function scorePracticeGuess(guess, solution) {
    const picked = guess.map(norm);
    let best = 0;
    for (const group of solution) {
      const inGroup = new Set(group.map(norm));
      best = Math.max(best, picked.filter((w) => inGroup.has(w)).length);
    }
    return best === 4 ? 'correct' : best === 3 ? 'one_away' : 'wrong';
  }

  const api = {
    norm,
    key,
    isSubset,
    triplesOf,
    alreadyTried,
    analyze,
    classifySubmit,
    scorePracticeGuess,
  };

  root.Deduce = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
