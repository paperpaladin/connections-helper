'use strict';
// Applies the shared tokens to an ordinary extension page. Loaded from the
// document head so the first paint already has them.
//
// Not used by the content script: the panel scopes the same tokens to its own
// shadow root instead, so that nytimes.com never has custom properties of
// ours added to its :root, where names like --bg could collide with theirs.
const tokenStyle = document.createElement('style');
tokenStyle.textContent = globalThis.designTokens(':root');
document.head.appendChild(tokenStyle);
