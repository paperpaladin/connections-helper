'use strict';

// A very small Chrome DevTools Protocol client, built on Node 22's global
// WebSocket so there is nothing to install.
//
// It exists for one reason: input dispatched through CDP is trusted, and
// NYT's React handlers ignore synthetic events. Clicking a tile any other way
// from a script does nothing, which makes a real end-to-end test impossible.

const http = require('http');

function httpJson(port, path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (!body) { resolve(null); return; }
        // Some endpoints, /json/close among them, answer in plain text.
        try { resolve(JSON.parse(body)); }
        catch (err) { resolve(body.trim()); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error(`could not connect to ${wsUrl}`));
  });

  let nextId = 0;
  const pending = new Map();
  const handlers = [];
  // Every execution context the page creates, so the content script's one can
  // be found later. See isolatedContext() below.
  const contexts = [];

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.executionContextCreated') contexts.push(msg.params.context);
    if (msg.method === 'Runtime.executionContextsCleared') contexts.length = 0;
    handlers.forEach((fn) => fn(msg));
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  // A content script does not run in the page's own world. Its globals are
  // invisible to an ordinary Runtime.evaluate, which looks like the extension
  // failing to load when it is in fact working perfectly. This finds the
  // separate context the content script was given.
  function isolatedContext(name) {
    const match = contexts
      .filter((c) => c.auxData && c.auxData.isDefault === false)
      .filter((c) => !name || (c.name || '').includes(name));
    return match.length ? match[match.length - 1].id : null;
  }

  // Returns the value, and throws with the page's own message if the
  // expression threw. Without this a failure surfaces as `undefined`.
  async function evaluate(expression, { contextId } = {}) {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      ...(contextId ? { contextId } : {}),
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text);
    }
    return res.result.value;
  }

  async function clickAt(x, y) {
    const base = { x, y, button: 'left', clickCount: 1, buttons: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...base, buttons: 0 });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
  }

  // Clicks the centre of whatever the selector function returns. The function
  // runs in the page and must return an element.
  async function clickElement(findExpression) {
    const box = await evaluate(`(() => {
      const el = (${findExpression});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    if (!box || box.w === 0) throw new Error(`nothing clickable for: ${findExpression}`);
    await clickAt(box.x, box.y);
    return box;
  }

  return {
    send,
    evaluate,
    clickAt,
    clickElement,
    isolatedContext,
    contexts,
    on: (fn) => handlers.push(fn),
    close: () => ws.close(),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, fn, { timeout = 20000, step = 250 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let value;
    try { value = await fn(); } catch (err) { value = null; }
    if (value) return value;
    await sleep(step);
  }
  throw new Error(`timed out waiting for ${label}`);
}

module.exports = { httpJson, connect, sleep, waitFor };
