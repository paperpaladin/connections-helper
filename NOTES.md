# What the live page actually looks like

Recorded 24 November 2026 against https://www.nytimes.com/games/connections.
If detection ever breaks after an NYT deploy, start here.

## The grid

The splash screen has a Play button (`button.pz-moment__button`) and the grid
does not exist until it is clicked. There is also a "Start solving now" button
on the same page which goes somewhere else entirely, the bonus-puzzle hub, so
do not reach for the first button you find.

Once the game is running there are 16 tiles, each a `label` containing an
`input type="checkbox"`. Selection lives in the checkbox's `checked`; there is
no `aria-pressed`. Their common ancestor is the grid container and has exactly
16 children.

The word appears twice inside each label, once in a visible span and again in
a duplicate `Card-module_reference__*` span, so `label.textContent.trim()`
gives you `WORDWORD`. The checkbox's `aria-label` is the clean single word, it
matched the visible span on all 16 tiles, and it does not change when a tile
is selected, so that is what the code reads.

Hashed class names seen on this build: `Cards-module_cardsContainer__O3T5q`,
`Card-module_label__U_Q2H`, `Card-module_reference__s3ww6`. They change every
deploy. Do not select on them.

### Why the anchor is label plus checkbox

The obvious approach, finding the ancestor that holds exactly 16 short text
nodes, picks the wrong element: the site's own game navigation `LinkGroup`
also holds exactly 16 items, and that is what the first probe matched. A
`label` containing a checkbox is unique to the grid and is ordinary semantic
markup and not build output, so it survives a redeploy.

## Working out what a guess scored

These strings came out of NYT's own JS bundle, so they are exact:

`"One away..."` with plain ASCII dots, rendered into a toast.
`"Already guessed!"`, which must be ignored because it is not new information.
`"<n> mistakes remaining out of <m>"`, the screen-reader announcement.
`"Mistakes Remaining:"`, the visible label.

There are two `visually-hidden` live regions, one `aria-live="polite"` and one
`aria-live="assertive"`. Reading those beats scanning the page for toast text,
because `[aria-live]` is an attribute selector, not a class.

Mistakes show as four bubbles under `[class*="mistakesRemainingBubbles"]`.
Whether a miss removes a bubble node or just restyles it was never confirmed,
so the code parses the "n mistakes remaining" announcement when it is there
and counts bubble children otherwise.

A correct guess takes its tiles off the grid, so "the four words I just
submitted are no longer on the board" works as a signal without touching a
class name. It is read per word, not as a tile count, which keeps it
meaningful if the grid re-renders for some other reason. This one was never
confirmed by playing a group through on the real site, because driving the
board with synthetic events does not work. If NYT ever leaves solved tiles
mounted, correct guesses fall back to `unknown` and wait for a human instead
of being recorded wrongly.

### How messages behave, measured

This decides most of the detection logic, so it was measured on the live page
rather than guessed at. A message is a `Toast-module_toast__*` element that
carries its own `aria-live`.

- It fades in over about 240ms, holds for roughly 2.7 seconds, gets a
  `fadeOut` class, and is removed from the DOM at about 3.3 seconds.
- Nothing retains the text afterwards. The `visually-hidden` live regions
  hold the mistake count, not the message.
- Every message gets its own element. A repeated identical message does
  not reuse the old one.
- A different message queues. The same message twice does not. A
  message raised while another is still showing is held back until that one
  has gone. A repeat of the one already on screen is dropped instead, and
  never appears at all. Measured again on 7 December 2026: two one-away
  results inside the first message's life produce one message between them.
  Submitting the second one 2.6 seconds after the first spends a mistake
  and says nothing, and nothing arrives seventeen seconds later either.

  This line used to say that all messages queue, and that was wrong in the
  expensive direction. A real one-away with no message of its own looks
  exactly like a plain miss, and a plain miss rules out every trio inside
  the guess, so the panel struck out the one trio that was genuinely three
  quarters of a group.

That queueing is the whole reason the extension cannot read the result as
soon as the mistake counter moves. The counter moves at once; the message
belonging to this guess may be three seconds away, and the one on screen
belongs to the guess before. Reading then sees the old element and concludes
the guess could not be identified, which is how a run of one-away results
ended up recorded as undetected.

Because each message is a distinct element, a changed element is a reliable
way to tell this guess's message from the last one's. It only has to be
waited for.

## Waiting for the board

The board takes well over half a second to answer a submit, and getting the
wait wrong has produced the same bug three times, every one of them by
deciding the page had finished before it had.

The first version waited for the DOM to go quiet. The quiet timer expired
before the page had done anything, so a guess was filed as undetected while
the game had already counted the mistake.

The second waited for the first mutation and then for calm. The extension's
own panel rendering is a mutation, and a live page produces them constantly
from ads and timers, so the calm period passed while the board was still
thinking.

The third waited for the mistake counter to move. That is immediate, and it
reads the queued message situation above exactly backwards.

What it does now is wait for one of three things: the submitted words leaving
the board, a message that is not the one already on screen, or no message at
all once the board has visibly reacted. That last clause matters. A plain
miss shows no message, so "no message" only means something after the board
has moved; counting it from the click concludes before anything has happened,
which the stand-in board hid and the real one caught.

## Before the first guess there is no game state to read

This was first written down as "there is no game state to read", which was
wrong: it was checked on a fresh board, before any guess. See "The game
keeps its own record" below for what appears after the first one.

Both storages were checked. `localStorage` holds analytics keys only, statsig
entries plus `geo-location` and `pz-version`, and `sessionStorage` has two tab
markers. At that point there is no Connections progress object. Watching the DOM is
still the fallback, which is why detection has to fail loudly and never
guess.

## If you ever script this page yourself

Synthetic `.click()` on the tiles or on Submit is ignored by their React
handlers. A full pointerdown, mousedown, pointerup, mouseup, click sequence
registers. Setting `input.checked` directly puts the DOM out of step with
React's own selection state and leaves Submit disabled, which is a dead end.

## Things only a real install shows

A content script does not run in the page's own JavaScript world. Anything it
puts on `globalThis`, including `ConnectionsHelper`, is invisible to code
running in the page, so reading it with an ordinary `Runtime.evaluate` over
CDP returns `undefined` and looks exactly like the extension having failed to
load. It had in fact loaded and was working. `dev/cdp.js` watches for
`Runtime.executionContextCreated` and evaluates in the content script's own
context instead.

The panel is injected into the page's DOM rather than that isolated world, so
`#connections-helper-root` and its open shadow root can be read from the page
normally. That is a useful second way to check the extension is alive.

A fresh browser profile gets NYT's how-to-play modal over the board on the
first visit, `article.xwd__modal--content` on this build. Anything automating
the page has to dismiss it before the tiles can be clicked.

The board is centred and the panel is pinned right, so they overlap on a
narrower window. At 1280 wide the overlap is roughly 30px, which is enough
that the panel swallows clicks meant for the right hand column of tiles. The
panel now starts collapsed when there is not room for both.

## Running it in Firefox

Release Firefox refuses unsigned extensions permanently, so the only way in
is a temporary add-on. `dev/firefox-rdp.js` does what about:debugging does,
over a socket, and `dev/firefox-run.js` drives it.

Two things that cost time. A content script runs in its own sandbox, so
evaluating the extension's globals from the page returns undefined and looks
exactly like a failure to load; the panel in the page's DOM is the thing to
look for. And the screenshot actor hanging off the root is for the parent
process, not a tab, so it fails with a null browsing context; a desktop
screenshot tool was easier than finding the per-tab equivalent.

Also worth a warning: clicking every close control on the page to clear NYT's
modals is a bad idea. One pass took out a drop-down the game needed, and
hiding the Google sign-in prompt by walking three ancestors up from its
iframe hid the whole site, because on this page that reaches the wrapper.
Close controls inside a `[role=dialog]`, and hide the iframe itself.

## A temporary add-on dies with the connection that installed it

Worth knowing before debugging anything else in Firefox. `installTemporaryAddon`
ties the add-on to the debugging connection it was installed through. Close
that connection and the extension is unloaded at once.

What makes it nasty is how it looks. The content script has already injected
its panel into the page, and that DOM stays exactly where it was. So the
panel sits there fully drawn, with the word grid and everything else, and
simply never updates again. It reads as a frozen tool, not a missing
one, and it sent me off fixing recording logic that was never running.

Two ways to tell the difference. Reload the page: if the add-on is alive the
panel rebuilds itself, and if it has been unloaded nothing comes back. Or
check `about:debugging`, where it will no longer be listed.

So `dev/firefox-run.js` stays running, holding the connection, for as long as
the window is meant to be used. This is the same reason `web-ext run` sits in
the foreground and does not install and exit.

Related: reloading mid-game gives a "Welcome Back" splash with a Continue
button in place of Play, so anything scripting the page has to match both.

## A guess can be seen without the mistake counter

Everything that says "a guess just happened" needed a reading from before it:
a mistake spent is only visible against an earlier count. So if the counter
cannot be read when the board first appears, the first guess of the game is
invisible and the second one works. That is a distinctive symptom and worth
recognising.

The signal that needs no history is the Submit button. The game stops
accepting a selection the moment it is submitted, because it has now been
tried, so enabled turning to disabled means a guess went in. Four words still
selected tells that apart from simply deselecting one, which also disables
the button.

It also settles what the guess was. If the game accepted it, nothing left the
board and no message was raised, it was a plain miss, and that holds with no
counter at all.

Worth knowing alongside it: because the board refuses a selection it has
already been given, a guess cannot be submitted twice. Deleting a row from
the panel does not change that. The board remembers the attempt even though
the extension no longer does, so the button stays dead.

## How a revealed group is built

Checked on the live page on 29 November 2026, by losing a game on purpose.

A group the game reveals, whether you solved it or it was shown to you at the
end, renders roughly like this, with hashed class names as everywhere else:

```
div.SolvedCategory-module_solvedCategory__8phN   <- the colour is here
  div.SolvedCategory-module_categoryTitle__UJ5pY <- the category name
  ol
    li.SolvedCategory-module_cardListItem__YZ56v <- one word each
```

The trap is the combined text. Each word is its own element with no
separator between them, so the row's `textContent` reads

```
CATEGORY NAMEFIRST WORDSECONDTHIRDFOURTH WORD
```

Matching puzzle words against that finds nothing, because the words run into
each other and word boundaries never line up. Read the children instead: a
container whose children are exactly four of this puzzle's words is a group,
whatever it is called this week. The name is the only other short piece of
text in the block around it, and the colour is on a wrapper two or three
levels up, not on the list.

On a loss the remaining groups arrive one at a time over several seconds, so
anything reading them has to wait for all four rather than reading halfway
through the animation.

## The last group is not given to you

Checked on the live page on 29 November 2026 with `dev/win-probe.js`, which
loses one game to learn the answers and then uses them in a second session.

Solving three groups leaves the last four tiles sitting on the board. The
game does not complete them for you, and nothing happens until you submit
them yourself. That matters because a win is recorded by counting four
correct guesses: if the fourth group completed itself, a won puzzle would
stop at three, never be marked solved, and never reach the practice list.

It does not, so the count is right. Worth re-checking if NYT ever changes
the ending.

## The game keeps its own record, and it is better than the page

In `localStorage`, under a key starting `games-state-connections/`, which
is `games-state-connections/ANON` when nobody is signed in:

```json
{"states":[{"puzzleId":"1394","data":{
  "puzzleComplete":false,"puzzleWon":false,"mistakes":1,
  "guesses":[{"cards":[{"position":0,"level":3},{"position":5,"level":1},
                       {"position":10,"level":0},{"position":15,"level":1}],
              "correct":false}],
  "solvedCategories":[]},"printDate":"2026-12-07"}]}
```

Every guess carries the category of each of its four words, so the verdict
is a count: four of one level is a solve, three is one away. That is worth
more than any amount of reading the page, because it cannot be muffled by
a message the game decided not to repeat.

Four things about it decide how it has to be used, the first three measured
on 7 December 2026 and the last on 17 December:

- Nothing is written until the first guess. The key is absent on a
  fresh board, not present and empty. A baseline of "absent" rather than
  zero loses the first guess of every game, which is a mistake already made
  once here.
- The write lands about a second after the submit. The Submit button is
  dead by 145ms; the record appears at about 1100ms. By then a solved group
  has already left the board, so anything that insists the guessed words
  were on the board a moment ago will throw the guess away.
- Yesterday's record is still there the next day. Same profile, clean
  shutdown, next calendar day: the key still holds yesterday's state, with
  yesterday's `puzzleId` and `printDate`, until the first guess of the new
  day replaces it with a state holding one guess. Taking yesterday's count
  as the baseline made that first guess look like no growth, and it was
  dropped, every day after the first. Counts are now only compared within
  one record, identified by key, `puzzleId` and `printDate`. Every test
  profile is fresh, so nothing saw this until it was looked for.
- There can be more than one key with the prefix. A stale one must not
  be followed. The newest `timestamp` across all of them wins.
- It is not the only possible layout. A signed-in session may keep this
  elsewhere, and storage can be unavailable. Everything that reads the page
  is still there as the fallback, and the fallback says "undetected" rather
  than guessing when a message may have been muffled.

## What a press of the toolbar button was checked with

Checked on 17 December 2026. In Firefox through Marionette with system
access, which can press the button in the browser's own toolbar: on the
board it closes and reopens the panel, and on any other tab it opens the
history page. Headless Chrome has no toolbar, so there the click event was
fired inside the service worker with the tab a press would hand it, which
exercises everything except Chrome granting `activeTab` on a real press.
Firefox reports no manifest warnings for the package. It lists the site
access as `https://www.nytimes.com/*`: granted by host, not by page.

## More about that record, from two tabs and a late install

Checked on the live page on 17 December 2026.

- The record is shared by every tab on the site. A guess made in one tab
  grows it in all of them, while nothing on the other tabs' pages moves. Four
  words merely selected in a second tab were written down there as a guess
  nobody made. A grown record is now only taken as this tab's guess if its
  card positions are the words last selected here, or the page itself
  visibly took a guess in the last few seconds.
- Card positions are positions on the board as first dealt. They held
  after a solve and a reload, so the stored word list of a board attached to
  fresh maps a position to its word. A list stored from a board found part
  way through is not known to be in that order, which is why the page's own
  reaction is accepted as well.
- Two tabs on one puzzle is broken in the game itself. Each tab keeps its
  own state in memory and writes the whole record, so the second tab to
  guess overwrites what the first wrote. Nothing here can mend that. The
  second tab's guess may go unrecorded, and reloading it is the cure.
- Installed part way through. With a group already solved there are
  twelve tiles and no way to learn the other four words, and the extension
  used to wait for sixteen that never came. It now starts from what is
  left, provided the game's record agrees that many groups are gone, and
  says that earlier guesses are missing. Such a puzzle cannot be practised
  later, since its full answer was never seen.
