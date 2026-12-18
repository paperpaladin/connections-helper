// Does the page keep its own record of this game anywhere readable?
(() => {
  const words = [...document.querySelectorAll('label')]
    .filter((l) => l.querySelector('input[type="checkbox"]'))
    .map((l) => (l.querySelector('input').getAttribute('aria-label') || '').trim().toUpperCase())
    .filter(Boolean);

  const hits = [];
  const allKeys = [];
  const look = (store, name) => {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      const value = store.getItem(key) || '';
      allKeys.push(`${name}:${key}`);
      const upper = value.toUpperCase();
      const found = words.filter((w) => w && upper.includes(w));
      if (found.length >= 3 || /guess|one.?away|mistake/i.test(value)) {
        hits.push({ where: `${name}:${key}`, words: found.length, sample: value.slice(0, 400) });
      }
    }
  };
  try { look(localStorage, 'local'); } catch (e) { hits.push({ where: 'local', sample: e.message }); }
  try { look(sessionStorage, 'session'); } catch (e) { hits.push({ where: 'session', sample: e.message }); }

  return JSON.stringify({
    boardWords: words.length,
    keyCount: allKeys.length,
    gameish: allKeys.filter((k) => /conn|game|puzzle|pz/i.test(k)),
    hits,
  }, null, 1);
})()
