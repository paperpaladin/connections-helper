# Privacy

Connections Helper collects nothing and sends nothing anywhere. It is an
independent project, not affiliated with The New York Times Company.

## What it stores, and where

Your guess history is written to the browser's own extension storage, on the
computer you are using. That is the whole of it:

* the sixteen words of each puzzle you played
* the four words of each guess, what the game said about it, and when it
  was recorded
* the answers, once a finished puzzle reveals them, with the name and colour
  the game gave each group
* two settings, being the theme and whether the panel opens by itself

Nothing in that list leaves the machine it was written on. There is no
account, no sync, and no server to sync with.

## What it does not do

There is no network code in the extension at all. No analytics, no crash
reporting, no remote configuration, no fonts or scripts loaded from anywhere.
The build refuses to produce a package if any of `fetch`, `XMLHttpRequest`,
`sendBeacon`, `WebSocket`, `EventSource`, `importScripts`, a dynamic `import`
or an absolute web address appears in the files being packaged.

You can confirm it yourself: open the browser's network tool while you play,
and the extension makes no requests of its own.

## Permissions, and why each one is asked for

`storage` keeps your guess history between page loads and between days.
Without it the history would vanish on every reload.

`activeTab` lets the toolbar button talk to the tab you are looking at, which
is how pressing the button shows and hides the panel. It grants access only
to the tab you are on, only when you press the button.

The content script is limited to `https://www.nytimes.com/games/connections`.
Browsers grant site access by host and not by page, so the install prompt names
www.nytimes.com as a whole. The script itself is only ever loaded on the
Connections addresses, and there is no code here that reaches any other page.

## Removing your data

Uninstalling the extension deletes the stored history along with it. Within
the extension, each guess has an ✕ that removes it.

## Contact

Questions about any of this go to the project's issue tracker.
