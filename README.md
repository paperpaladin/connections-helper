# Connections Helper

NYT Connections gives you sixteen words, four hidden groups of four, and four
mistakes. The only informative thing it ever says is "One away...", which tells
you three of the words you picked belong together without telling you which
three. Keeping track of that across eight guesses is where the puzzle is
usually lost. This extension does the bookkeeping.

It records every guess you make on the real board, works out what the game
scored it, and shows what your results rule in and out. It does not suggest a
guess.

Firefox and Chrome from the same source. Nothing leaves your machine.

This is an independent project. It is not affiliated with, endorsed by or
connected to The New York Times Company, and Connections is their game.

![The panel, listing guesses and the trio they point at](dist/screenshots/1-panel-light.png)

## What it does

Recording starts when the page loads. You do not have to open anything first,
and the panel is only a view of what has already been saved, so closing it or
forgetting the extension is there costs you no history. Reloading the tab
mid-puzzle picks up where you were.

Both kinds of miss are worth something. A one-away on four words means one of
its four trios is three quarters of a real group, so a trio that two separate
one-away results point at is almost certainly real. A plain wrong guess rules
out every trio inside it, because three words from one group would have
produced "One away..." instead. That second one is the most underused fact in
the game and it kills candidates quickly.

If a guess goes in and the result cannot be established, it is stored as
undetected and flagged for you to set with one click. A wrong verdict quietly
corrupts every deduction after it; a missing one costs you two seconds.

## How it knows what a guess scored

The game keeps its own record of the session in `localStorage`, under a key
beginning `games-state-connections/`, so that you can close the tab and come
back to it. Every guess in that record carries the category of each of its
four words:

```json
{"cards": [{"position": 0,  "level": 3}, {"position": 5,  "level": 1},
           {"position": 10, "level": 0}, {"position": 15, "level": 1}],
 "correct": false}
```

Four words of one level is a solve, three is one away. The verdict is a count,
not something inferred from a message on screen, and the message cannot be
relied on anyway. The game will not raise a second "One away..." while the
first one is still showing: it drops the repeat. It does not hold it back.
A real one-away played a few seconds after another therefore spends a mistake
and says nothing at all, which from the page alone looks exactly like a plain
miss. Filing it as a miss is the expensive way to be wrong, because a miss
rules out every trio inside the guess, and one of those trios is three
quarters of a real group.

Four things about that record decide how it can be used, each measured
against the live page.

Nothing is written until the first guess, so on a fresh board the key is
absent, where you might expect it present and empty. Treating absent as "no record" instead
of as zero loses the first guess of every game.

The write lands about a second after the submit, while the Submit button goes
dead within 145ms. A guess made faster than the watcher's own tick is caught
by the record and by nothing else, and a group solved a second ago has already
left the board by the time its guess is written down.

Yesterday's record is still there tomorrow. The game leaves it in place until
the first guess of the new day overwrites it, so what is found at page load
may belong to a different puzzle and hold more guesses than today's will for
a while. A count is therefore only compared with a count from the same
record. Comparing across them dropped the first guess of every day after the
first, and nothing here noticed, because every test ran in a fresh profile
where there is no yesterday. A leftover record under a second key is handled
the same way: the most recently written one is the one that is followed.

It may not be the only layout. A signed-in session could keep this somewhere
else and storage can be unavailable, so everything that reads the page is
still there as the fallback. In that fallback, a result that might be a
muffled one-away is recorded as undetected. It is not guessed at.

## Settings

The gear in the panel header switches the panel over to its settings and back,
so the options stay out of the way of what you are reading. One option so far:
whether the panel opens by itself when the board loads. Turned off, it starts
as just its title bar and waits for you. Opening or closing it by hand always
wins for that session.

Beside the gear is a sun or a moon, which switches the extension between light
and dark. The icon shows what pressing it will do, not what is already
on. The panel and the popup share the choice and it is remembered.

Dark is the extension's own idea, not the game's: NYT Connections is light
only on the web. The four category colours stay exactly as they are in both
themes, since they carry the game's identity, and anything sitting on them
keeps dark text because they are pale enough that light text on them cannot be
read.

## Practice

The toolbar button opens your puzzle history and a practice board that replays
a past puzzle: click four words, submit, same one-away rule as the real game.
A puzzle appears there once all four of its groups are known, which only
happens after you have finished it, so today's unfinished puzzle cannot spoil
itself. Practice attempts are not written into your real guess log.

![The practice board replaying a finished puzzle](dist/screenshots/4-practice.png)

## Install

The two browsers take different files and load them differently. Both buttons
fetch the newest release.

### Firefox

[![Download for Firefox](docs/download-firefox.svg)](https://github.com/paperpaladin/connections-helper/releases/latest/download/connections-helper.xpi)

Needs Firefox 140 or later, the first version that understands the manifest's
declaration that no data is collected.

1. Download `connections-helper.xpi` with the button. If Firefox offers to
   install it and then refuses, right-click the button and choose Save Link As.
2. Open `about:debugging#/runtime/this-firefox` in a new tab.
3. Click Load Temporary Add-on and pick the file.
4. Open [Connections](https://www.nytimes.com/games/connections). The panel
   appears at the top right once the puzzle loads.

This build is not signed by Mozilla, and release Firefox only installs an
unsigned extension temporarily. It unloads when Firefox quits, and you load it
again next session with steps 2 and 3. Your stored puzzles survive that.

Firefox for Android runs the same file, and the panel starts as just its title
bar on a phone so that it does not cover the board. Release Firefox on Android
only installs extensions from addons.mozilla.org, so there it has to wait for
the signed listing.

### Chrome

[![Download for Chrome](docs/download-chrome.svg)](https://github.com/paperpaladin/connections-helper/releases/latest/download/connections-helper-chrome.zip)

Edge, Brave and other Chromium browsers take the same file.

1. Download `connections-helper-chrome.zip` with the button and unzip it
   somewhere it can stay.
2. Open `chrome://extensions` and turn on Developer mode, top right.
3. Click Load unpacked and pick the unzipped folder.
4. Open [Connections](https://www.nytimes.com/games/connections).

Chrome loads the extension from that folder on every start, so moving or
deleting the folder removes it. This is a one-off.

### Either browser

If the Connections tab was already open, reload it. An extension that has just
been loaded does not reach into pages that were open before it arrived.

To update, download the newer file and load it the same way. Your history is
kept in Firefox. In Chrome it is kept as long as the folder you unzip into has
the same path as before, since Chrome ties an unpacked extension's storage to
where it lives on disk.

### From source

For development, load this folder unpacked in either browser. The checked-in
`manifest.json` carries the keys both browsers want, which is what makes that
work. The packages each get a manifest holding only their own browser's keys,
so a published build produces no warnings.

```
python3 dev/package.py
```

builds both. The same source always produces the same archive, since the zip
timestamps are pinned, so a published build can be checked against the source
it claims to come from.

The packages are built and not checked in. Each release has both attached,
which is what the buttons above download. `dist/install.html` is the same
instructions as a page, for handing the two files to somebody directly.

Test runs need a Chrome. Set `CHROME_PATH` if it is somewhere unusual,
otherwise the standard locations are tried. The Firefox run needs a Firefox,
found the same way or through `FIREFOX_PATH`.

## Your data

Two permissions. `storage` keeps your history between page loads and between
days. `activeTab` lets the toolbar button talk to the tab you are looking at,
which is how the button shows and hides the panel; it reaches only the tab you
are on, only when you press it. The content script runs on the Connections
board and nowhere else. Browsers grant site access by host and not by page, so
the install prompt names www.nytimes.com as a whole. The script itself is only
ever loaded on the Connections addresses, and there is no code here that
reaches any other page.

There is no `fetch`, no `XMLHttpRequest`, no telemetry, no account and no
sync, so nothing is sent anywhere because there is no code here that could
send it. The build refuses to produce a package if the usual ways of making a
request, or any absolute web address, appear in the files being packaged. That
is a search of the source and not a proof, so read it as a tripwire. Everything sits in
the browser's own extension storage on this machine, and removing the extension
removes it.

`PRIVACY.md` says the same at the length a store listing wants.

## Layout

| File | What it is |
|---|---|
| `manifest.json` | MV3, minimum Firefox 140 on desktop and 142 on Android, both browsers' background keys, and the declaration that no data is collected |
| `deduce.js` | The reasoning. No DOM, no storage, so it is directly testable |
| `content.js` | Reads the game's record and the board, works out what a guess scored, saves it. Runs with no UI present |
| `panel.js` | The on-page panel, which only reads what `content.js` saved |
| `storage.js` | One call that works whether the storage API returns promises or takes callbacks |
| `settings.js` | Theme and whether the panel opens by itself |
| `background.js` | What the toolbar button does |
| `popup.html`, `popup.js` | History and the practice board |
| `tokens.js` | Colours, type and spacing, taken from NYT's own stylesheet |
| `tokens-page.js` | Applies those to the popup page |
| `test.js` | The unit suite |
| `icons/` | The toolbar icon, drawn by `dev/make-icons.py` |
| `dev/` | Harnesses, probes and tools. Not part of the extension |
| `dist/` | The packages, the install page and the listing screenshots |
| `NOTES.md` | What the live page actually looks like, and the traps in it |
| `PRIVACY.md` | What is stored and what is not |
| `docs/store-listing.md` | Everything the two stores ask for at submission |
| `LICENCE` | The GNU General Public License, version 3 |

## Tests

Three layers, because each one can pass while the next is broken, and each
has caught something the one below it missed. Then the checks that keep those
three honest.

### The reasoning

```
node test.js
```

No framework and no dependencies. 76 test cases over the deduction rules, the
full table of what a submit can score, all 1820 possible four-word picks
against the practice scorer, and property tests over randomly generated
puzzles.

Two of the properties are worth knowing about. With truthful feedback,
elimination must never disprove a trio that really is part of a group, since
the panel would then be actively misleading; that is checked across 400
generated games, and the test also asserts that enough of those games reached
the elimination path, because a property test that never runs the code it
guards proves nothing. Solved words plus remaining words must always account
for the board exactly once, with no overlap and nothing lost.

### Against a stand-in board

`node test.js` cannot reach the code that reads the page, so a second harness
runs the real extension against a board written to behave like the real one:

```
node dev/run-harness.js
```

It starts the dev server, runs twenty scenarios headlessly and exits
non-zero if a check fails. To watch one instead, run `python3 dev/serve.py`
and open `http://127.0.0.1:8731/dev/harness.html?scenario=play`.

| Scenario | What it checks |
|---|---|
| `play` | A full game through every verdict, plus a repeat the game refuses and a stale message that must not be inherited |
| `resume` | Run straight after `play`, keeping the store: reloading resumes the same puzzle instead of starting over |
| `consecutive` | Two one-away results inside the first message's life, which is the case the page alone cannot tell apart |
| `muffled` | The same two, with the game's record unavailable, which has to say undetected and not guess |
| `stale` | Opening a board part way through a game: a record that already has guesses is not a guess that just happened |
| `coldstart` | The first guess of a game, with no mistake counter to compare against and no record to read |
| `rapid` | Two guesses in quick succession, neither dropped |
| `flaky` | A storage write that fails must not freeze the panel |
| `deleted` | Deleting a guess, then guessing again |
| `twotabs` | Two tabs on one puzzle, neither losing what the other recorded |
| `nextday` | The day after: yesterday's record is still under the key, and the first guess of the new day must not be lost to it |
| `otherkey` | A second, stale record under another key, which must not be the one that is followed |
| `archive` | Two puzzles under the key, the other played more recently: the first guess back on this one is still caught |
| `othertab` | A guess made in another tab grows the shared record, and four words merely selected here must not be written down for it |
| `byhand` | A guess entered by hand and then really submitted takes the game's verdict, not the one typed in |
| `midgame` | Installed part way through, a group already solved: it attaches to what is left and says the earlier guesses are missing |
| `colours` | A solved group takes the colour and the name the game gave it |
| `linger` | A one-away is trusted again once the previous message has cleared |
| `lose` | Four misses end the game and the revealed answers are captured |
| `play`, callback storage | The same game with storage answering in callbacks, not promises |

The stand-in copies the real page's awkward parts, since those are the only
ones worth testing against. Each tile renders its word twice, the class names
are hashed, the board takes about 600ms to answer, a revealed group puts each
word in its own element so the row's own text runs them together, the same
message twice over is dropped and never queued, and the game's record is
absent until the first guess, written about a second late, and can be
yesterday's.

Every one of those was added after the stand-in turned out to be kinder than
the real page and hid a bug that way. The reveal scrape passed here for weeks
while finding nothing at all on nytimes.com.

### On the real board

The harness above still uses a board I wrote. These do not.

```
node dev/e2e.js            41 checks, Chrome
node dev/e2e-endgame.js    11 checks, Chrome, plays a game to a loss
node dev/firefox-play.js --from dist/connections-helper.xpi    27 checks, Firefox
```

Each launches a browser with the packaged extension installed, goes to
nytimes.com and plays real guesses. NYT's React handlers ignore a bare
`.click()`. `e2e.js` sends trusted input over the DevTools protocol; the
endgame and Firefox runs dispatch the full pointer and mouse sequence from the
page, which the game also accepts. The Firefox run installs the packaged
`.xpi` over the remote debugging protocol and reads results out of the panel,
the way a person would.

Three guesses and not one, on purpose: a single guess proves very little,
and the failure people actually hit is the second and third going unrecorded.
The endgame run loses deliberately, which is the only ending reachable without
knowing the answers and the one with real work behind it, since the game
reveals all four groups and those get read off the page.

Every run uses a throwaway profile that is not signed in and deletes it
afterwards, so the mistakes it spends are spent in a browser profile you do
not own and your own game is left alone. A fresh profile also gets a fresh
puzzle, which is the only reason these can be run more than once in a day.
It is also why none of them can see a second day: that case is covered by the
`nextday` scenario above, and was confirmed by hand on the live page by moving
the browser's timezone between two launches of one profile. Add `--headful`
to the Chrome runs to watch.

Both load the built package, not this folder. They used to load the
folder, which meant the thing being tested was not the thing being shipped,
and a stale package once passed a whole run that way.

### Mutation testing

A test that cannot fail is worse than no test, so the suites are checked by
breaking the code on purpose and confirming they notice. Reinstating the
word-doubling bug, matching a revealed group by the row's combined text,
turning off the wrong-guess elimination, an off-by-one in the practice scorer,
assuming storage always returns promises, dropping the stale-message guard,
ignoring the game's record and leaving the record baseline absent instead of
zero have each been confirmed to make a suite fail.

Two checks have been caught passing while testing nothing. One looked only at
controls with a layout box, in a panel that is collapsed at the harness window
size, so it examined none of them. Another compared the files served by the
dev server against nothing in particular, and a server left running from a
week earlier quietly served a different copy of the repository to two runs.
Both now count what they looked at. A third compared nothing: it passed the
answer of a call that returns a non-empty word either way to a check that only
asked whether it was truthy.

### Probes

`dev/` also holds the scripts that settled how the live page behaves, each one
worth being able to re-run after an NYT deploy: `oneaway-probe.js` plays two
one-aways inside the first message's life, `timing-probe.js` measures when the
game writes its record, `count-probe.js` prints the extension's guesses beside
the game's own, and `win-probe.js` answers whether solving three groups makes
the fourth complete itself. It does not.

`node dev/screenshots.js` writes the listing screenshots, from the stand-in
board and made-up history, so no part of a real NYT page is republished and
nobody is handed today's answers.

## Notes on Firefox

A content script runs in its own sandbox, so evaluating
`window.ConnectionsHelper` from the page gives `undefined` even when the
extension is working perfectly. Look for the panel in the page's DOM instead.

The storage API differs too. Firefox's `browser.*` returns promises and its
`chrome.*` takes callbacks, while Chrome's MV3 `chrome.*` returns promises.
`storage.js` asks once and uses whichever it got, and the harness runs a whole
game through the callback path.

Firefox also reparents itself away from whatever launched it, so killing the
process group leaves the real browser running. Two of those, left over from
earlier runs, once held 600MB between them and the next run failed to attach
for want of memory. The test teardown matches on the run's own profile path
and waits until nothing is left.

## Design

It is meant to look like part of the game and not like something bolted onto
it, so the styling is theirs. `dev/extract-styles.js` reads the colours,
type and shapes off NYT's own Connections stylesheet and `tokens.js` holds
them, with their variable names kept in the comments. Run it again if the game
is ever restyled.

What that gives both surfaces: their beige tile `#EFEFE6`, the dark beige
`#5A594E` a selected tile turns, the four category colours from easiest to
hardest, their 6px tile corner and 32px pill button, and `nyt-franklin` itself
on the panel, because the page has already loaded it and a shadow root can use
it. The popup falls back to the nearest grotesque on the machine.

A guess shows its verdict as one of those four colours with the wording beside
it, so the colour never carries the meaning on its own. When a group is
solved, the game reveals which category it was by colouring its row and naming
it, and both are read back so the panel shows the same colour and the same
name. Neither is of the extension's choosing. Unsolved words are
small versions of the board's tiles, solved groups take the category colours in
the order they were found, and Submit greys out exactly the way theirs does
when fewer than four words are picked.

Two of NYT's greys are too thin for body text against white, `#8b8b8b` being
3.4:1, so they are used only where NYT uses them, on disabled controls.
Everything that carries meaning clears 4.5:1 and the measurements are listed at
the top of `tokens.js`.

Each view still has one thing meant to catch your eye. On the panel it is a
group core that more than one one-away result points at, drawn as a tile.

![The panel in dark mode, showing a confirmed trio and a solved group](dist/screenshots/2-panel-dark.png)

## If it stops working

The game's own record is the first thing to check, since it is what verdicts
now come from. `NOTES.md` has its shape and the key it lives under, and
`dev/count-probe.js` prints the extension's guesses beside the game's after
each one, which is the quickest way to see where they diverge.

Reading the page is the fallback and the part most likely to rot. NYT ships
hashed class names like `Card-module_label__U_Q2H` that change on every
deploy, so nothing here selects on them. Tiles are found as `label` elements
containing a checkbox, the word comes from the checkbox's `aria-label`, and
results come from `[aria-live]` regions, the mistake counter and which words
are still on the board. A revealed group is found by structure, as a container
whose children are exactly four of this puzzle's words, because the row's own
text runs those words together with no separator between them.

`NOTES.md` records what the page looked like when each of those was checked
and which assumptions to re-check. The panel's per-guess dropdown lets you
record results by hand in the meantime, so nothing is lost.

## Publishing

`docs/store-listing.md` holds the description, the permission justifications
and the privacy answers both stores ask for. The manifest has no author field.

## Licence

Copyright (C) 2026 the Connections Helper authors

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version.

This program is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU General Public License in `LICENCE` for
more details.
