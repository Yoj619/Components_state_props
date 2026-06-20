const WebSocket = require('ws');

const wsUrl = process.argv[2];
const ws = new WebSocket(wsUrl);
let id = 1;
function send(method, params = {}) {
  const msgId = id++;
  ws.send(JSON.stringify({ id: msgId, method, params }));
  return msgId;
}

ws.on('open', () => {
  send('Runtime.enable');
  send('Console.enable');
  send('Log.enable');
});

ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.method === 'Runtime.consoleAPICalled') {
    const args = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    console.log('[console.' + msg.params.type + ']', args);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    console.log('[exception]', JSON.stringify(msg.params.exceptionDetails));
  }
  if (msg.method === 'Log.entryAdded') {
    console.log('[log]', msg.params.entry.level, msg.params.entry.text);
  }
  if (msg.id && msg.result) {
    console.log('[result]', JSON.stringify(msg.result));
  }
});

setTimeout(() => {
  // Click the "+" button: find element whose text is "+"
  const expr = `
    (function() {
      const all = Array.from(document.querySelectorAll('div'));
      const plus = all.find(el => el.textContent.trim() === '+' && el.children.length === 0);
      if (!plus) return 'NOT_FOUND';
      const target = plus.closest('[role="button"]') || plus.parentElement;
      const rect = target.getBoundingClientRect();
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
      target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      setTimeout(() => {
        target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
        target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      }, 100);
      return 'CLICKED:' + target.tagName + ':' + JSON.stringify(rect);
    })()
  `;
  send('Runtime.evaluate', { expression: expr, awaitPromise: false });
}, 2500);

setTimeout(() => {
  ws.close();
  process.exit(0);
}, 6000);
