Bug fix for Android Firefox compatibility.

On a phone, or any window too narrow for the board and the panel side by side,
the panel opened at full size when the page loaded and covered every tile, so
no guess could be made. It now starts as its title bar there and stays out of
the way. The extension is marked as compatible with Firefox for Android.

Also in this release:

The panel starts below the site's own header however tall that is. On days the
site showed a banner, the panel sat on top of its Log in button.

The six warnings from Mozilla's validator are dealt with. Icons are built as
nodes and nothing assigns markup from a variable. The minimum Firefox is now
140 on desktop and 142 on Android, the first versions that understand the
manifest's declaration that no data is collected.

## Download

### Firefox 140 or later

[connections-helper.xpi](https://github.com/paperpaladin/connections-helper/releases/download/v1.0.1/connections-helper.xpi)

1. Download the file. If Firefox offers to install it and then refuses,
   right-click the link and choose Save Link As.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click Load Temporary Add-on and pick the file.

This build is not signed by Mozilla, so Firefox unloads it when it quits and
you repeat steps 2 and 3 next session. Your stored puzzles are kept.

### Chrome, Edge, Brave

[connections-helper-chrome.zip](https://github.com/paperpaladin/connections-helper/releases/download/v1.0.1/connections-helper-chrome.zip)

1. Download the file and unzip it somewhere it can stay.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and pick the unzipped folder.

Then open https://www.nytimes.com/games/connections. If the tab was already
open, reload it.

## Checking the files

Both archives are built by `python3 dev/package.py` with pinned timestamps, so
building this tag yourself gives the same bytes:

```
d32a9ed51dee45907b3c8a79f262d71bc54301977e92e3fcdcaae95c73c0fbe8  connections-helper.xpi
70ff46d2912996394470b4f098c2c6ae9df22863692e4058da90240402453fe0  connections-helper-chrome.zip
```

Not affiliated with The New York Times Company.
