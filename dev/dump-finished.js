// What a finished board looks like after a reload.
(() => {
  const groups = [];
  document.querySelectorAll('ol, ul, div').forEach((el) => {
    const kids = [...el.children];
    if (kids.length < 4) return;
    const texts = kids.map((k) => (k.textContent || '').trim()).filter((t) => t && t.length <= 30);
    if (texts.length !== 4) return;
    let node = el, colour = null;
    for (let i = 0; i < 4 && node; i += 1) {
      const c = getComputedStyle(node).backgroundColor;
      if (c && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(c)) { colour = c; break; }
      node = node.parentElement;
    }
    groups.push({ tag: el.tagName, cls: String(el.className).slice(0, 36), colour, texts });
  });
  return JSON.stringify({
    tiles: [...document.querySelectorAll('label')].filter((l) => l.querySelector('input[type=checkbox]')).length,
    candidates: groups.length,
    groups: groups.slice(0, 8),
  }, null, 1);
})()
