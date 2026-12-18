Connections Helper keeps track of every guess you make on NYT Connections,
what the game scored it, and what your results rule in and out. Everything
stays in the browser's own storage on your machine. It never suggests a guess.

## Download

Firefox and Chrome take different files.

### Firefox 140 or later

[connections-helper.xpi](https://github.com/paperpaladin/connections-helper/releases/download/v1.0.0/connections-helper.xpi)

1. Download the file. If Firefox offers to install it and then refuses,
   right-click the link and choose Save Link As.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click Load Temporary Add-on and pick the file.

This build is not signed by Mozilla, so Firefox unloads it when it quits and
you repeat steps 2 and 3 next session. Your stored puzzles are kept.

### Chrome, Edge, Brave

[connections-helper-chrome.zip](https://github.com/paperpaladin/connections-helper/releases/download/v1.0.0/connections-helper-chrome.zip)

1. Download the file and unzip it somewhere it can stay.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and pick the unzipped folder.

Then open https://www.nytimes.com/games/connections. If the tab was already
open, reload it.

## Checking the files

Both archives are built by `python3 dev/package.py` with pinned timestamps, so
building this tag yourself gives the same bytes:

```
a2268f0d3bd82cf7fd2ba2808031c7263128ca1ef175348a00bee34ec6d36774  connections-helper.xpi
32176f755ed4a504b98b2944f4183b51e4916de00cb912bc41fdaab40f1d83f5  connections-helper-chrome.zip
```

Not affiliated with The New York Times Company.
