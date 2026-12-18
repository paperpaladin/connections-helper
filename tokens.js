'use strict';

// The palette, type and spacing, in one place, because there are two
// surfaces: the panel injected into the NYT page (inside a shadow root, so
// it needs :host) and the extension popup (an ordinary page, so :root).
//
// The values are NYT's own, read out of the Connections stylesheet on
// 25 November 2026 so that the panel does not look like a foreign object
// sitting on their board. Their variable names are kept in the comments.
// dev/extract-styles.js re-reads them if the game is ever restyled.
//
// Two of their greys are too thin for body text against white, so they are
// used only where NYT uses them, on disabled controls. Everything that
// carries meaning clears 4.5:1, measured:
//
//   #121212 on #FFFFFF  18.7:1      #121212 on #F9DF6D  14.1:1
//   #5A594E on #FFFFFF   7.1:1      #121212 on #A0C35A   9.3:1
//   #727272 on #FFFFFF   4.8:1      #121212 on #B0C4EF  10.7:1
//   #121212 on #EFEFE6  16.2:1      #121212 on #BA81C5   6.3:1
//   #5A594E on #EFEFE6   6.1:1      #F8F8F8 on #5A594E   6.7:1

(function (root) {
  const TOKENS = `
  /* surfaces */
  --bg: #FFFFFF;
  --surface: #EFEFE6;        /* --connections-lightest-beige, the tile */
  --surface-dim: #F8F8F8;    /* --cool-gray */
  --line: #DFDFDF;           /* --extra-light-gray */
  --surface-hover: #E4E4D8;  /* the tile, a shade down, for hover */
  --ink-hover: #2A2A2A;      /* --black */
  --line-firm: #121212;      /* --dark-black, the pill button border */

  /* text, three weights of emphasis and nothing else */
  --ink: #121212;            /* --dark-black */
  --ink-2: #5A594E;          /* --connections-darkest-beige */
  --ink-3: #727272;          /* --dark-gray, the quietest that still passes */
  --ink-disabled: #8B8B8B;   /* --gray2, only ever on a disabled control */
  --line-disabled: #979797;  /* --gray */
  --on-dark: #F8F8F8;

  /* the four category colours, easiest to hardest, exactly as the game
     orders them */
  --cat-1: #F9DF6D;          /* --connections-yellow */
  --cat-2: #A0C35A;          /* --connections-green */
  --cat-3: #B0C4EF;          /* --connections-blue */
  --cat-4: #BA81C5;          /* --connections-maroon */

  /* Text on any of those four. Deliberately the same in both themes: the
     colours are pale, so light text on them is unreadable. Dark text clears
     6.3:1 on the darkest of them. */
  --on-category: #121212;

  /* verdicts, drawn from the same four so the panel reads as part of the
     game. They are fills with dark text, never coloured text: these are
     pale colours and text in them would fail contrast on white. */
  --correct: #A0C35A;
  --one-away: #F9DF6D;
  --wrong: #5A594E;
  --unknown: #B0C4EF;

  /* type. nyt-franklin is loaded by the page, so the panel gets the real
     thing; the popup falls back to the nearest grotesque available. */
  --font: nyt-franklin, "Libre Franklin", "Franklin Gothic Medium", Helvetica, Arial, sans-serif;
  --t-label: 12px;
  --t-sm: 13px;
  --t-base: 15px;
  --t-tile: 20px;            /* the board's own size */
  --w-normal: 400;
  --w-medium: 600;           /* their buttons */
  --w-bold: 700;             /* their tiles */

  /* spacing */
  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 16px;
  --sp-5: 24px;

  /* shape: 6px is the tile, 8px the card, 32px the pill button */
  --r-tile: 6px;
  --r-card: 8px;
  --r-pill: 32px;

  --shadow: 0 2px 16px rgba(18, 18, 18, 0.16);
`;

  // Dark is the extension's own, not the game's: NYT Connections is light
  // only on the web. The category colours are left exactly as they are,
  // since they carry the game's identity and still take dark text.
  //
  //   #EFEFE6 on #121212  16.2:1      #EFEFE6 on #2A2A2A  12.4:1
  //   #BBBBBB on #121212   9.8:1      #BBBBBB on #2A2A2A   7.5:1
  //   #979797 on #121212   6.4:1      #979797 on #2A2A2A   4.9:1
  const DARK = `
  --bg: #121212;
  --surface: #2A2A2A;
  --surface-dim: #1B1B1B;
  --surface-hover: #343434;
  --line: #3A3A3A;
  --line-firm: #EFEFE6;

  --ink: #EFEFE6;
  --ink-2: #BBBBBB;
  --ink-3: #979797;
  --ink-disabled: #727272;
  --line-disabled: #5A5A5A;
  --ink-hover: #FFFFFF;

  --primary-fill: #EFEFE6;
  --primary-ink: #121212;

  --near-tint: #3A3214;
  --good-tint: #1F3324;
  --bad-tint: #3A2B2B;

  --shadow: 0 2px 20px rgba(0, 0, 0, 0.55);
`;

  // The light values are the baseline and dark overrides them, so anything
  // the dark set does not name keeps its light value rather than vanishing.
  //
  // The two surfaces need different syntax for "this element, when dark".
  // A shadow root has to use :host(...) with the condition inside the
  // brackets; :host[data-theme="dark"] parses but never matches, which looks
  // exactly like the dark rules being ignored.
  const whenDark = (selector) =>
    selector === ':host' ? ':host([data-theme="dark"])' : `${selector}[data-theme="dark"]`;

  const designTokens = (selector) =>
    `${selector} {${TOKENS}}\n${whenDark(selector)} {${DARK}}`;

  root.designTokens = designTokens;
  if (typeof module !== 'undefined' && module.exports) module.exports = { designTokens, TOKENS, DARK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
