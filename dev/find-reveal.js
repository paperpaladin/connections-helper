// Looks for the elements that hold a revealed group, using window.__words.
(() => {
  const words = (window.__words || []).map((w) => w.toUpperCase());
  const isWord = (text) => words.includes(text.trim().toUpperCase());

  const rows = [];
  document.querySelectorAll('div, section, ul, ol, article').forEach((el) => {
    const children = [...el.children];
    const named = children.filter((c) => isWord(c.textContent || ''));
    if (named.length !== 4) return;
    const cs = getComputedStyle(el);
    rows.push({
      tag: el.tagName,
      cls: String(el.className).slice(0, 44),
      bg: cs.backgroundColor,
      childCount: children.length,
      words: named.map((c) => c.textContent.trim()),
    });
  });

  // Also: what does a row's own text look like, in case it is run together.
  const sample = [];
  document.querySelectorAll('[class*="esult"], [class*="ategory"], [class*="olved"]').forEach((el) => {
    const text = (el.textContent || '').trim();
    if (text && text.length < 160) {
      sample.push({ cls: String(el.className).slice(0, 44), text: text.slice(0, 80) });
    }
  });

  return JSON.stringify({ groups: rows.length, rows: rows.slice(0, 6), sample: sample.slice(0, 6) }, null, 1);
})()
