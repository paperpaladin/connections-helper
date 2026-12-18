'use strict';

// Test suite for the reasoning layer. No dependencies, no framework:
//
//   node test.js
//
// Exits non-zero on the first failure, with the failing case named.

const assert = require('assert');
const D = require('./deduce.js');

let passed = 0;
const groups = [];
let current = null;

function describe(name, fn) {
  current = { name, cases: 0 };
  groups.push(current);
  fn();
}

function it(name, fn) {
  try {
    fn();
    passed += 1;
    current.cases += 1;
  } catch (err) {
    console.error(`\nFAILED  ${current.name} › ${name}\n`);
    console.error(err.message);
    process.exit(1);
  }
}

const g = (words, result) => ({ words, result });
const keysOf = (trios) => trios.map((t) => t.words.join('|')).sort();

// ---------------------------------------------------------------------------
describe('norm and key', () => {
  it('uppercases and trims', () => {
    assert.strictEqual(D.norm('  acorn '), 'ACORN');
  });

  it('is order independent', () => {
    assert.strictEqual(D.key(['B', 'A']), D.key(['A', 'B']));
  });

  it('ignores case and padding when keying', () => {
    assert.strictEqual(D.key([' a ', 'B']), D.key(['A', 'b']));
  });

  it('keeps multi-word and punctuated answers intact', () => {
    // Connections does use answers like these.
    assert.strictEqual(D.norm("a la mode"), 'A LA MODE');
    assert.strictEqual(D.norm('co-op'), 'CO-OP');
    assert.strictEqual(D.norm("o'clock"), "O'CLOCK");
  });

  it('does not collapse a word that looks doubled', () => {
    // The guard against the un-doubling bug: TUTU must survive as TUTU.
    assert.strictEqual(D.norm('tutu'), 'TUTU');
    assert.strictEqual(D.norm('bonbon'), 'BONBON');
  });

  it('distinguishes different sets of the same length', () => {
    assert.notStrictEqual(D.key(['A', 'B', 'C', 'D']), D.key(['A', 'B', 'C', 'E']));
  });
});

// ---------------------------------------------------------------------------
describe('isSubset', () => {
  it('accepts a contained trio', () => {
    assert.ok(D.isSubset(['A', 'B', 'C'], ['A', 'B', 'C', 'D']));
  });

  it('rejects a trio with an outsider', () => {
    assert.ok(!D.isSubset(['A', 'B', 'X'], ['A', 'B', 'C', 'D']));
  });

  it('ignores order and case', () => {
    assert.ok(D.isSubset(['c', 'a'], ['A', 'B', 'C', 'D']));
  });

  it('treats the empty set as contained', () => {
    assert.ok(D.isSubset([], ['A']));
  });
});

// ---------------------------------------------------------------------------
describe('triplesOf', () => {
  it('returns the four 3-subsets', () => {
    const t = D.triplesOf(['A', 'B', 'C', 'D']);
    assert.strictEqual(t.length, 4);
    assert.deepStrictEqual(keysOf(t.map((w) => ({ words: w.slice().sort() }))), ['A|B|C', 'A|B|D', 'A|C|D', 'B|C|D']);
  });

  it('every subset is missing exactly one word', () => {
    for (const trio of D.triplesOf(['A', 'B', 'C', 'D'])) {
      assert.strictEqual(trio.length, 3);
      assert.ok(D.isSubset(trio, ['A', 'B', 'C', 'D']));
    }
  });
});

// ---------------------------------------------------------------------------
describe('alreadyTried', () => {
  const log = [g(['A', 'B', 'C', 'D'], 'wrong')];

  it('catches a reordered repeat', () => {
    assert.ok(D.alreadyTried(log, ['D', 'C', 'B', 'A']));
  });

  it('catches a repeat in different case or padding', () => {
    assert.ok(D.alreadyTried(log, [' d', 'c', 'b', 'a ']));
  });

  it('does not match a different set', () => {
    assert.ok(!D.alreadyTried(log, ['A', 'B', 'C', 'E']));
  });

  it('matches regardless of what the earlier guess scored', () => {
    for (const result of ['correct', 'one_away', 'wrong', 'unknown']) {
      assert.ok(D.alreadyTried([g(['A', 'B', 'C', 'D'], result)], ['A', 'B', 'C', 'D']));
    }
  });

  it('is false against an empty log', () => {
    assert.ok(!D.alreadyTried([], ['A', 'B', 'C', 'D']));
  });
});

// ---------------------------------------------------------------------------
describe('analyze', () => {
  const ALL = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  it('handles an empty log', () => {
    const r = D.analyze([], ALL);
    assert.deepStrictEqual(r.remaining, ALL);
    assert.deepStrictEqual(r.impliedTrios, []);
    assert.deepStrictEqual(r.eliminatedTrios, []);
    assert.strictEqual(r.mistakes, 0);
    assert.strictEqual(r.unresolved, 0);
  });

  it('survives a missing word list', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away')], undefined);
    assert.deepStrictEqual(r.remaining, []);
    assert.strictEqual(r.impliedTrios.length, 4);
  });

  it('raises four candidate cores from one one-away', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away')], ALL);
    assert.deepStrictEqual(keysOf(r.impliedTrios), ['A|B|C', 'A|B|D', 'A|C|D', 'B|C|D']);
    assert.ok(r.impliedTrios.every((t) => t.count === 1));
  });

  it('kills every trio inside a wrong guess', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['A', 'B', 'C', 'E'], 'wrong')], ALL);
    assert.deepStrictEqual(keysOf(r.eliminatedTrios), ['A|B|C']);
    assert.deepStrictEqual(keysOf(r.impliedTrios), ['A|B|D', 'A|C|D', 'B|C|D']);
    assert.deepStrictEqual(r.eliminatedTrios[0].killedBy, ['A', 'B', 'C', 'E']);
  });

  it('kills a trio regardless of the order results arrived in', () => {
    const forward = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['A', 'B', 'C', 'E'], 'wrong')], ALL);
    const backward = D.analyze([g(['A', 'B', 'C', 'E'], 'wrong'), g(['A', 'B', 'C', 'D'], 'one_away')], ALL);
    assert.deepStrictEqual(keysOf(forward.impliedTrios), keysOf(backward.impliedTrios));
    assert.deepStrictEqual(keysOf(forward.eliminatedTrios), keysOf(backward.eliminatedTrios));
  });

  it('can rule out three of the four cores at once', () => {
    // Two wrong guesses between them disprove ABC, ABD and ACD.
    const r = D.analyze([
      g(['A', 'B', 'C', 'D'], 'one_away'),
      g(['A', 'B', 'C', 'E'], 'wrong'),
      g(['A', 'B', 'D', 'E'], 'wrong'),
      g(['A', 'C', 'D', 'E'], 'wrong'),
    ], ALL);
    assert.deepStrictEqual(keysOf(r.impliedTrios), ['B|C|D']);
    assert.strictEqual(r.eliminatedTrios.length, 3);
  });

  it('ranks a core implied twice above one implied once', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['A', 'B', 'C', 'E'], 'one_away')], ALL);
    assert.strictEqual(r.impliedTrios[0].words.join('|'), 'A|B|C');
    assert.strictEqual(r.impliedTrios[0].count, 2);
    assert.ok(r.impliedTrios.slice(1).every((t) => t.count === 1));
  });

  it('does not let a duplicated guess fake a second confirmation', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['D', 'C', 'B', 'A'], 'one_away')], ALL);
    assert.ok(r.impliedTrios.every((t) => t.count === 1), 'a repeat must not inflate confidence');
  });

  it('drops trios once their words are solved', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['A', 'B', 'E', 'F'], 'correct')], ALL);
    assert.deepStrictEqual(r.impliedTrios, []);
    assert.deepStrictEqual(r.remaining, ['C', 'D', 'G', 'H']);
    assert.deepStrictEqual(r.solvedGroups, [['A', 'B', 'E', 'F']]);
  });

  it('keeps trios whose words are all still in play', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['E', 'F', 'G', 'H'], 'correct')], ALL);
    assert.strictEqual(r.impliedTrios.length, 4);
    assert.deepStrictEqual(r.remaining, ['A', 'B', 'C', 'D']);
  });

  it('never reasons from an unresolved guess', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'unknown')], ALL);
    assert.strictEqual(r.unresolved, 1);
    assert.deepStrictEqual(r.impliedTrios, []);
    assert.deepStrictEqual(r.eliminatedTrios, []);
    assert.deepStrictEqual(r.ruledOut, []);
    assert.strictEqual(r.mistakes, 0, 'an unknown is not yet known to be a mistake');
  });

  it('counts a one-away as a mistake', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'one_away'), g(['A', 'E', 'F', 'G'], 'wrong')], ALL);
    assert.strictEqual(r.mistakes, 2);
  });

  it('does not count a correct guess as a mistake', () => {
    const r = D.analyze([g(['E', 'F', 'G', 'H'], 'correct')], ALL);
    assert.strictEqual(r.mistakes, 0);
  });

  it('normalises stored words so mixed case cannot split a group', () => {
    const r = D.analyze([g(['a', 'b', 'e', 'f'], 'correct')], ALL);
    assert.deepStrictEqual(r.solvedGroups, [['A', 'B', 'E', 'F']]);
    assert.deepStrictEqual(r.remaining, ['C', 'D', 'G', 'H']);
  });

  it('reports every wrong guess as ruled out', () => {
    const r = D.analyze([g(['A', 'B', 'E', 'G'], 'wrong'), g(['C', 'D', 'F', 'H'], 'wrong')], ALL);
    assert.strictEqual(r.ruledOut.length, 2);
  });

  it('walks a full solved game to an empty pool', () => {
    const r = D.analyze([
      g(['A', 'B', 'C', 'E'], 'one_away'),
      g(['A', 'B', 'C', 'D'], 'correct'),
      g(['E', 'F', 'G', 'H'], 'correct'),
      g(['A', 'B', 'C', 'D'], 'correct'),
    ], ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    assert.deepStrictEqual(r.remaining, []);
    assert.deepStrictEqual(r.impliedTrios, []);
    assert.strictEqual(r.mistakes, 1);
  });
});

// ---------------------------------------------------------------------------
describe('classifySubmit', () => {
  // Shorthand: a board of 16 that did not change, nothing charged, no message.
  const base = {
    message: null,
    messageStale: false,
    pickedGone: false,
    boardPresent: true,
    mistakesBefore: 4,
    mistakesAfter: 4,
  };
  const c = (over) => D.classifySubmit({ ...base, ...over });

  it('calls it correct when the words leave the board', () => {
    assert.strictEqual(c({ pickedGone: true }), 'correct');
  });

  it('calls it correct on the final group, when the board is gone', () => {
    assert.strictEqual(c({ pickedGone: true, boardPresent: false }), 'correct');
  });

  it('reads a fresh one-away message as one away', () => {
    assert.strictEqual(c({ message: 'one_away', mistakesAfter: 3 }), 'one_away');
  });

  it('puts the message ahead of the mistake counter', () => {
    // The trap: one away also costs a mistake, so counter-first would file
    // the game's only real hint as a plain miss.
    assert.notStrictEqual(c({ message: 'one_away', mistakesAfter: 3 }), 'wrong');
  });

  it('reads a charged mistake with no message as wrong', () => {
    assert.strictEqual(c({ mistakesAfter: 3 }), 'wrong');
  });

  it('ignores a guess the game refused', () => {
    assert.strictEqual(c({ message: 'already_guessed' }), 'ignore');
  });

  it('ignores a refusal even if the counter looks like a miss', () => {
    assert.strictEqual(c({ message: 'already_guessed', mistakesAfter: 3 }), 'ignore');
  });

  it('refuses to guess when a leftover one-away toast is the only signal', () => {
    // Stale toast plus a charged mistake could be a new one-away or a plain
    // wrong guess. Inventing either would corrupt the deductions.
    assert.strictEqual(c({ message: 'one_away', messageStale: true, mistakesAfter: 3 }), 'unknown');
  });

  it('still trusts a repeated one-away whose toast actually re-rendered', () => {
    assert.strictEqual(c({ message: 'one_away', messageStale: false, mistakesAfter: 3 }), 'one_away');
  });

  it('honours a stale refusal when nothing at all changed', () => {
    assert.strictEqual(c({ message: 'already_guessed', messageStale: true }), 'ignore');
  });

  it('says unknown when nothing observable happened', () => {
    assert.strictEqual(c({}), 'unknown');
  });

  it('calls it wrong when the game took it and nothing else happened', () => {
    // No mistake counter to compare against, which is the first guess of a
    // game before any count can be read.
    assert.strictEqual(
      c({ accepted: true, mistakesBefore: null, mistakesAfter: null }), 'wrong');
  });

  it('still refuses to guess at an undateable one-away', () => {
    assert.strictEqual(
      c({ accepted: true, message: 'one_away', messageStale: true,
          mistakesBefore: null, mistakesAfter: null }), 'unknown');
  });

  it('will not call it a miss when a one-away was on screen as it went in', () => {
    // The game drops a repeated "One away..." rather than queueing it, so
    // this guess may have earned one and been given nothing. Both routes to
    // "wrong" have to hold back here.
    assert.strictEqual(
      c({ mistakesBefore: 4, mistakesAfter: 3, priorMessage: 'one_away' }), 'unknown');
    assert.strictEqual(
      c({ accepted: true, mistakesBefore: null, mistakesAfter: null,
          priorMessage: 'one_away' }), 'unknown');
  });

  it('still calls it a miss when nothing was on screen as it went in', () => {
    assert.strictEqual(
      c({ mistakesBefore: 4, mistakesAfter: 3, priorMessage: null }), 'wrong');
    assert.strictEqual(
      c({ accepted: true, mistakesBefore: null, mistakesAfter: null,
          priorMessage: 'already_guessed' }), 'wrong');
  });

  it('prefers a solve over calling an accepted guess a miss', () => {
    assert.strictEqual(
      c({ accepted: true, pickedGone: true, mistakesBefore: null, mistakesAfter: null }), 'correct');
  });

  it('detects a solve even with an unreadable mistake counter', () => {
    assert.strictEqual(c({ pickedGone: true, mistakesBefore: null, mistakesAfter: null }), 'correct');
  });

  it('will not invent a miss when the counter is unreadable', () => {
    assert.strictEqual(c({ mistakesBefore: null, mistakesAfter: null }), 'unknown');
  });

  it('says unknown when the board vanished and the counter is unreadable', () => {
    assert.strictEqual(
      c({ pickedGone: true, boardPresent: false, mistakesBefore: null, mistakesAfter: null }),
      'unknown'
    );
  });

  it('reads the losing guess as wrong, not as a solve', () => {
    // This pairing is real, not contradictory: the fourth mistake ends the
    // game, the board is replaced, so the picked words are "gone" while a
    // mistake was charged. Taking pickedGone at face value here would record
    // the guess that lost the game as a solved group.
    assert.strictEqual(c({ pickedGone: true, boardPresent: false, mistakesBefore: 1, mistakesAfter: 0 }), 'wrong');
    assert.strictEqual(c({ pickedGone: true, mistakesAfter: 3 }), 'wrong');
  });

  it('ignores a counter that somehow went up', () => {
    assert.strictEqual(c({ mistakesBefore: 3, mistakesAfter: 4 }), 'unknown');
  });

  it('never returns anything outside the known verdicts', () => {
    const allowed = new Set(['correct', 'one_away', 'wrong', 'ignore', 'unknown']);
    const options = [null, 'one_away', 'already_guessed', 'nonsense'];
    for (const message of options) {
      for (const messageStale of [true, false]) {
        for (const pickedGone of [true, false]) {
          for (const boardPresent of [true, false]) {
            for (const mistakesAfter of [null, 4, 3, 0]) {
              const out = D.classifySubmit({
                message, messageStale, pickedGone, boardPresent,
                mistakesBefore: 4, mistakesAfter,
              });
              assert.ok(allowed.has(out), `got ${out}`);
            }
          }
        }
      }
    }
  });

  it('tolerates a completely empty observation', () => {
    assert.strictEqual(D.classifySubmit({}), 'unknown');
  });
});

// ---------------------------------------------------------------------------
describe('scorePracticeGuess', () => {
  const solution = [
    ['A', 'B', 'C', 'D'],
    ['E', 'F', 'G', 'H'],
    ['I', 'J', 'K', 'L'],
    ['M', 'N', 'O', 'P'],
  ];

  it('scores an exact group as correct', () => {
    assert.strictEqual(D.scorePracticeGuess(['A', 'B', 'C', 'D'], solution), 'correct');
  });

  it('ignores order and case', () => {
    assert.strictEqual(D.scorePracticeGuess(['d', 'c', 'b', 'a'], solution), 'correct');
  });

  it('scores three of a group as one away', () => {
    assert.strictEqual(D.scorePracticeGuess(['A', 'B', 'C', 'E'], solution), 'one_away');
  });

  it('scores two of a group as wrong', () => {
    assert.strictEqual(D.scorePracticeGuess(['A', 'B', 'E', 'F'], solution), 'wrong');
  });

  it('scores one from each group as wrong', () => {
    assert.strictEqual(D.scorePracticeGuess(['A', 'E', 'I', 'M'], solution), 'wrong');
  });

  it('matches the real game on every possible 4-word pick', () => {
    // Exhaustive: all 1820 combinations of the 16 words, checked against the
    // rule the game itself uses.
    const words = solution.flat();
    let correct = 0, oneAway = 0, wrong = 0;
    for (let a = 0; a < 16; a++)
      for (let b = a + 1; b < 16; b++)
        for (let cc = b + 1; cc < 16; cc++)
          for (let d = cc + 1; d < 16; d++) {
            const pick = [words[a], words[b], words[cc], words[d]];
            const best = Math.max(...solution.map((grp) => pick.filter((w) => grp.includes(w)).length));
            const expected = best === 4 ? 'correct' : best === 3 ? 'one_away' : 'wrong';
            assert.strictEqual(D.scorePracticeGuess(pick, solution), expected);
            if (expected === 'correct') correct++;
            else if (expected === 'one_away') oneAway++;
            else wrong++;
          }
    assert.strictEqual(correct + oneAway + wrong, 1820);
    assert.strictEqual(correct, 4, 'exactly four winning picks exist');
    // 4 groups x 4 trios x 12 outside words
    assert.strictEqual(oneAway, 192);
  });
});

// ---------------------------------------------------------------------------
describe('deducing a group core from misses alone', () => {
  // A worked example of the whole point of the extension. Feedback is
  // generated by scorePracticeGuess from a real solution, so the test cannot
  // encode a wrong expectation by hand.
  const SOLUTION = [
    ['A', 'B', 'C', 'D'],
    ['X', 'Y', 'Z', 'W'],
    ['E', 'F', 'G', 'H'],
    ['I', 'J', 'K', 'L'],
  ];
  const WORDS = SOLUTION.flat();
  const play = (picks) => {
    const log = picks.map((p) => g(p, D.scorePracticeGuess(p, SOLUTION)));
    return { log, view: D.analyze(log, WORDS) };
  };

  it('starts with four candidate cores after one one-away', () => {
    const { log, view } = play([['A', 'B', 'C', 'X']]);
    assert.strictEqual(log[0].result, 'one_away');
    assert.strictEqual(view.impliedTrios.length, 4);
  });

  it('narrows to the real core as wrong guesses rule the others out', () => {
    const { log, view } = play([
      ['A', 'B', 'C', 'X'], // one away: ABC is real, so one of 4 trios is
      ['A', 'B', 'X', 'Y'], // wrong: kills A|B|X
      ['A', 'C', 'X', 'Z'], // wrong: kills A|C|X
      ['B', 'C', 'X', 'W'], // wrong: kills B|C|X
    ]);
    assert.deepStrictEqual(log.map((x) => x.result), ['one_away', 'wrong', 'wrong', 'wrong']);
    assert.deepStrictEqual(keysOf(view.impliedTrios), ['A|B|C'], 'only the real core should survive');
    assert.deepStrictEqual(keysOf(view.eliminatedTrios), ['A|B|X', 'A|C|X', 'B|C|X']);
    assert.strictEqual(view.mistakes, 4);
  });

  it('is never the real core that gets ruled out', () => {
    const { view } = play([
      ['A', 'B', 'C', 'X'],
      ['A', 'B', 'X', 'Y'],
      ['A', 'C', 'X', 'Z'],
      ['B', 'C', 'X', 'W'],
    ]);
    assert.ok(!keysOf(view.eliminatedTrios).includes('A|B|C'));
  });

  it('confirms the core from two one-aways pointing at it', () => {
    const { view } = play([
      ['A', 'B', 'C', 'X'],
      ['A', 'B', 'C', 'Y'],
    ]);
    assert.strictEqual(view.impliedTrios[0].words.join('|'), 'A|B|C');
    assert.strictEqual(view.impliedTrios[0].count, 2);
  });
});

// ---------------------------------------------------------------------------
// Property tests. Random puzzles, truthful feedback, invariants that must
// hold for every run. Seeded so a failure is reproducible.
describe('properties over random puzzles', () => {
  const seeded = (seed) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  const puzzle = (rand) => {
    const words = Array.from({ length: 16 }, (_, i) => `W${i}`);
    for (let i = words.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [words[i], words[j]] = [words[j], words[i]];
    }
    return {
      words,
      solution: [words.slice(0, 4), words.slice(4, 8), words.slice(8, 12), words.slice(12, 16)],
    };
  };

  const randomPick = (pool, rand) => {
    const copy = pool.slice();
    const out = [];
    while (out.length < 4 && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]);
    return out;
  };

  // Purely random picks rarely produce eliminations, so this builds the
  // shape that does: a near-miss on a real group, then guesses that reuse
  // part of it. Verified to exercise the elimination path on most runs.
  const temptingLog = (words, solution, rand) => {
    const log = [];
    const group = solution[Math.floor(rand() * 4)];
    const outsiders = words.filter((w) => !group.includes(w));
    const trio = D.triplesOf(group)[Math.floor(rand() * 4)];
    const outsider = outsiders[Math.floor(rand() * outsiders.length)];

    const push = (pick) => {
      if (pick.length === 4 && !D.alreadyTried(log, pick)) {
        log.push(g(pick, D.scorePracticeGuess(pick, solution)));
      }
    };

    push([...trio, outsider]); // a one-away, raising four candidate cores
    for (let i = 0; i < 4; i++) {
      // Two of the trio plus the outsider plus a stranger: usually wrong,
      // and when it is, it disproves one of those cores.
      const pair = trio.filter((_, idx) => idx !== Math.floor(rand() * 3)).slice(0, 2);
      const stranger = outsiders[Math.floor(rand() * outsiders.length)];
      push([...new Set([...pair, outsider, stranger])]);
    }
    for (let i = 0; i < 3; i++) push(randomPick(words, rand));
    return log;
  };

  it('never disproves a trio that really is part of a group', () => {
    // The safety property that matters: with truthful feedback, elimination
    // must never kill a real group core. If it can, the panel actively
    // misleads.
    let runsWithEliminations = 0;
    for (let run = 0; run < 400; run++) {
      const rand = seeded(run + 1);
      const { words, solution } = puzzle(rand);
      const log = run % 2 === 0
        ? temptingLog(words, solution, rand)
        : (() => {
            const l = [];
            for (let turn = 0; turn < 8; turn++) {
              const pick = randomPick(words, rand);
              if (!D.alreadyTried(l, pick)) l.push(g(pick, D.scorePracticeGuess(pick, solution)));
            }
            return l;
          })();
      const r = D.analyze(log, words);
      if (r.eliminatedTrios.length) runsWithEliminations += 1;
      const killed = new Set(r.eliminatedTrios.map((t) => t.words.join('|')));
      for (const group of solution) {
        for (const trio of D.triplesOf(group)) {
          const k = trio.map(D.norm).sort().join('|');
          assert.ok(!killed.has(k), `run ${run}: real core ${k} was wrongly disproved`);
        }
      }
    }
    // A property test that never reaches the code it guards proves nothing.
    assert.ok(runsWithEliminations > 100, `only ${runsWithEliminations} runs exercised elimination`);
  });

  it('keeps implied and disproved cores disjoint', () => {
    for (let run = 0; run < 300; run++) {
      const rand = seeded(run + 500);
      const { words, solution } = puzzle(rand);
      const log = [];
      for (let turn = 0; turn < 10; turn++) {
        const pick = randomPick(words, rand);
        if (D.alreadyTried(log, pick)) continue;
        log.push(g(pick, D.scorePracticeGuess(pick, solution)));
      }
      const r = D.analyze(log, words);
      const live = new Set(r.impliedTrios.map((t) => t.words.join('|')));
      for (const t of r.eliminatedTrios) {
        assert.ok(!live.has(t.words.join('|')), 'a core cannot be both live and disproved');
      }
    }
  });

  it('always accounts for every word exactly once', () => {
    for (let run = 0; run < 200; run++) {
      const rand = seeded(run + 900);
      const { words, solution } = puzzle(rand);
      const log = [];
      for (let turn = 0; turn < 12; turn++) {
        const pick = randomPick(words, rand);
        if (D.alreadyTried(log, pick)) continue;
        log.push(g(pick, D.scorePracticeGuess(pick, solution)));
      }
      const r = D.analyze(log, words);
      const solvedWords = r.solvedGroups.flat();
      assert.strictEqual(
        new Set([...solvedWords, ...r.remaining]).size, 16,
        'solved plus remaining must cover the board with no overlap'
      );
      assert.strictEqual(solvedWords.length + r.remaining.length, 16);
    }
  });

  it('reports a trio count no higher than the one-away guesses that imply it', () => {
    for (let run = 0; run < 200; run++) {
      const rand = seeded(run + 1300);
      const { words, solution } = puzzle(rand);
      const log = [];
      for (let turn = 0; turn < 10; turn++) {
        const pick = randomPick(words, rand);
        if (D.alreadyTried(log, pick)) continue;
        log.push(g(pick, D.scorePracticeGuess(pick, solution)));
      }
      const oneAways = log.filter((x) => x.result === 'one_away').length;
      const r = D.analyze(log, words);
      for (const t of [...r.impliedTrios, ...r.eliminatedTrios]) {
        assert.ok(t.count >= 1 && t.count <= Math.max(1, oneAways), `count ${t.count} out of range`);
      }
    }
  });

  it('solves every random puzzle when guessing the real groups', () => {
    for (let run = 0; run < 100; run++) {
      const rand = seeded(run + 2000);
      const { words, solution } = puzzle(rand);
      const log = solution.map((grp) => g(grp, D.scorePracticeGuess(grp, solution)));
      assert.ok(log.every((x) => x.result === 'correct'));
      const r = D.analyze(log, words);
      assert.deepStrictEqual(r.remaining, []);
      assert.strictEqual(r.mistakes, 0);
      assert.strictEqual(r.solvedGroups.length, 4);
    }
  });
});

// ---------------------------------------------------------------------------
describe('robustness against odd stored data', () => {
  it('does not throw on a guess with fewer than four words', () => {
    const r = D.analyze([g(['A', 'B'], 'one_away')], ['A', 'B', 'C']);
    assert.ok(Array.isArray(r.impliedTrios));
  });

  it('does not throw on an empty guess', () => {
    const r = D.analyze([g([], 'wrong')], ['A']);
    assert.deepStrictEqual(r.ruledOut, [[]]);
  });

  it('does not throw on an unrecognised result value', () => {
    const r = D.analyze([g(['A', 'B', 'C', 'D'], 'bogus')], ['A', 'B', 'C', 'D']);
    assert.strictEqual(r.mistakes, 0);
    assert.deepStrictEqual(r.impliedTrios, []);
  });

  it('ignores a guess naming words not on the board', () => {
    const r = D.analyze([g(['X', 'Y', 'Z', 'Q'], 'correct')], ['A', 'B', 'C', 'D']);
    assert.deepStrictEqual(r.remaining, ['A', 'B', 'C', 'D']);
  });

  it('scores a practice guess against a short solution without throwing', () => {
    assert.strictEqual(D.scorePracticeGuess(['A', 'B', 'C', 'D'], []), 'wrong');
  });
});

// ---------------------------------------------------------------------------
const total = groups.reduce((n, grp) => n + grp.cases, 0);
console.log('');
for (const grp of groups) console.log(`  ${String(grp.cases).padStart(3)}  ${grp.name}`);
console.log(`\n  ${total} cases passed in ${groups.length} groups\n`);
