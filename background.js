'use strict';

// What the toolbar button does.
//
// On the Connections board it shows or hides the panel, so the button is a
// toggle for the thing you are looking at. Anywhere else there is no panel
// to toggle, so it opens the history and practice page in a tab instead.
//
// It used to open that page as a popup hanging off the button, which meant
// pressing the button produced a large white box rather than doing anything
// to the panel.

const api = globalThis.browser || globalThis.chrome;
const BOARD = /^https:\/\/www\.nytimes\.com\/games\/connections/;

// The panel asks for this, since the button no longer opens the page while
// you are on the board.
api.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'open-history') {
    api.tabs.create({ url: api.runtime.getURL('popup.html') });
  }
});

api.action.onClicked.addListener(async (tab) => {
  if (tab && tab.url && BOARD.test(tab.url)) {
    try {
      await api.tabs.sendMessage(tab.id, { type: 'toggle-panel' });
      return;
    } catch (err) {
      // No content script in that tab yet, usually because the page was
      // open before the extension was loaded. Fall through and open the
      // page rather than doing nothing at all.
    }
  }
  await api.tabs.create({ url: api.runtime.getURL('popup.html') });
});
