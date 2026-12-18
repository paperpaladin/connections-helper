'use strict';

// A very small client for Firefox's remote debugging protocol, enough to
// install an unpacked extension as a temporary add-on.
//
// Release Firefox will not install an unsigned extension permanently, so the
// only way to run this one there is the temporary route that
// about:debugging uses. This does the same thing over a socket so it can be
// scripted.
//
// Packets are "<byte length>:<json>".

const net = require('net');

function connect(port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    let buffer = Buffer.alloc(0);
    const waiting = [];
    const queue = [];

    const deliver = (message) => {
      if (waiting.length) waiting.shift()(message);
      else queue.push(message);
    };

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const colon = buffer.indexOf(0x3a); // ':'
        if (colon === -1) return;
        const length = Number(buffer.subarray(0, colon).toString());
        if (!Number.isFinite(length)) { reject(new Error('bad packet header')); return; }
        if (buffer.length < colon + 1 + length) return;
        const body = buffer.subarray(colon + 1, colon + 1 + length).toString();
        buffer = buffer.subarray(colon + 1 + length);
        try { deliver(JSON.parse(body)); } catch (err) { reject(err); }
      }
    });
    socket.on('error', reject);

    const next = () => new Promise((res) => {
      if (queue.length) res(queue.shift());
      else waiting.push(res);
    });

    // Every reply is matched by its "from" actor, because the protocol has no
    // request ids and replies can interleave with notifications.
    async function request(packet, { timeout = 20000 } = {}) {
      socket.write(encode(packet));
      const deadline = Date.now() + timeout;
      for (;;) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for a reply from ${packet.to}`);
        const message = await next();
        if (message.from !== packet.to) continue;          // a notification
        if (message.type === 'tabListChanged') continue;
        if (message.error) throw new Error(`${message.error}: ${message.message || ''}`);
        return message;
      }
    }

    socket.once('connect', async () => {
      try {
        await next();                                      // the server's greeting
        resolve({ request, raw: next, close: () => socket.end() });
      } catch (err) { reject(err); }
    });
  });
}

function encode(packet) {
  const json = JSON.stringify(packet);
  return Buffer.concat([Buffer.from(`${Buffer.byteLength(json)}:`), Buffer.from(json)]);
}

async function installTemporaryAddon(client, addonPath) {
  const root = await client.request({ to: 'root', type: 'getRoot' });
  if (!root.addonsActor) throw new Error('this Firefox exposes no addons actor');
  const installed = await client.request({
    to: root.addonsActor,
    type: 'installTemporaryAddon',
    addonPath,
    openDevTools: false,
  });
  return { root, addon: installed.addon || installed };
}

// evaluateJSAsync answers twice: an acknowledgement carrying a resultID,
// then the actual result as a notification with that id. Both come from the
// console actor, so the id is the only way to tell them apart.
async function evaluateJS(client, consoleActor, text, { timeout = 20000 } = {}) {
  const ack = await client.request({ to: consoleActor, type: 'evaluateJSAsync', text });
  const deadline = Date.now() + timeout;
  for (;;) {
    if (Date.now() > deadline) throw new Error('timed out waiting for an evaluation result');
    const message = await client.raw();
    if (message.resultID !== ack.resultID) continue;
    if (message.exception) {
      const detail = message.exceptionMessage || JSON.stringify(message.exception);
      throw new Error(`page threw: ${detail}`);
    }
    const value = message.result;
    // Primitives come back as themselves; objects arrive as grips.
    if (value && typeof value === 'object' && 'type' in value && !('value' in value)) {
      if (value.type === 'undefined') return undefined;
      if (value.type === 'null') return null;
      return value;
    }
    return value && typeof value === 'object' && 'value' in value ? value.value : value;
  }
}

async function currentTarget(client) {
  const tabs = await client.request({ to: 'root', type: 'listTabs' });
  const tab = tabs.tabs.find((t) => t.selected) || tabs.tabs[0];
  const target = await client.request({ to: tab.actor, type: 'getTarget' });
  return { tab, frame: target.frame || target };
}

async function screenshot(client, { fullPage = false } = {}) {
  const root = await client.request({ to: 'root', type: 'getRoot' });
  const shot = await client.request({
    to: root.screenshotActor,
    type: 'capture',
    fullpage: fullPage,
  });
  return shot;
}

module.exports = { connect, installTemporaryAddon, evaluateJS, currentTarget, screenshot };
