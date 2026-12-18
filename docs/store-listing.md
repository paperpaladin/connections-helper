# Store listing

Everything the two stores ask for, written out so that submitting is a matter
of copying.

## Name

Connections Helper

## Summary, 132 characters or fewer

Chrome enforces the limit, so this is the version that fits:

> Remembers every NYT Connections guess you make and what it rules out. All
> of it stays on your own computer.

That is 107 characters.

## Description

> NYT Connections gives you four mistakes and one piece of real information:
> "One away...", which tells you three of the four words you picked belong
> together, without telling you which three. Keeping track of that across
> eight guesses is where the puzzle is usually lost.
>
> Connections Helper does the bookkeeping. It starts recording the moment the
> board loads, so there is nothing to open or switch on first, and it keeps
> what it recorded if you close the panel, reload the tab or come back
> tomorrow.
>
> What you get beside the board:
>
> Every guess you have made, with what the game said about it.
>
> The trios your results point at. A one-away result means one of the four
> trios inside your guess is three quarters of a real group, so a trio that
> two separate one-away results point at is almost certainly real. A plain
> wrong guess rules out every trio inside it, because three words from one
> group would have produced "One away..." instead. That second one is the
> most underused fact in the game.
>
> The groups you have solved, in the colours and under the names the game
> gives them, and the ones it revealed if the puzzle beat you.
>
> A practice board that replays puzzles you have already finished, so you can
> drill the sorting without spending today's four mistakes.
>
> It never suggests a guess. It shows you what you already know and leaves
> the thinking to you.
>
> Nothing is sent anywhere. There is no network code in the extension, no
> account and no analytics. Your history lives in the browser's own storage
> on your own machine.
>
> An independent project, not affiliated with The New York Times Company.

## Licence

GPL-3.0-or-later. AMO asks for this at submission.

## Category

Chrome Web Store: Workflow & Planning. AMO: Games, or Other.

## Permission justifications

Chrome asks for one per permission, in a text box, during submission.

`storage`: stores the guess history for each puzzle locally so it survives a
page reload and is still there the next day. Nothing is stored remotely.

`activeTab`: the toolbar button shows and hides the panel in the tab you are
looking at, which needs to send that tab a message. Granted only for the tab
you are on, only when the button is pressed.

Host access, `https://www.nytimes.com/games/connections`: the content script
reads the board to see which words are present and what the game said about
a guess. It runs on that one page and nowhere else. Firefox shows this in its
install prompt as access to www.nytimes.com, since it grants by host.

Remote code: none. Everything executed ships inside the package.

Data collection, which AMO asks for in the manifest itself: none, declared as
`data_collection_permissions: { required: ["none"] }`.

## Privacy

Both stores want a statement. PRIVACY.md in this repository is it, and
answers the Chrome "Privacy practices" tab as follows:

* no data collected, in any of the listed categories
* the single purpose is recording your own Connections guesses on the
  Connections page and showing them back to you
* not sold, not transferred, not used for anything unrelated

## Screenshots

`node dev/screenshots.js` writes them to `dist/screenshots/`, taken from
the stand-in board so no part of a real NYT page is republished. Chrome wants
1280x800 or 640x400; those are the sizes produced.

## Before submitting

Both stores ask for a contact address at submission. An email address in the
manifest's author field is public once published, which is why there is none.

Firefox will not install an unsigned build permanently, so the .xpi needs
signing through addons.mozilla.org, which needs an AMO account.
