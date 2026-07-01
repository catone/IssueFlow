/* Headless renderer smoke test (no TCC needed): boot the app under CDP, assert
   no load errors, and drive the ticket sheet through its states via window.__ms.
   Usage: node test/ticket-ui-smoke.js  (spawns its own electron). */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 9223;
const electronBin = require('electron');

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

async function waitForTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = JSON.parse(await get(`http://localhost:${PORT}/json/list`));
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('CDP target never appeared');
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve); ws.addEventListener('error', reject);
  });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  return { ws, ready, send, evaluate, errors };
}

(async () => {
  const proc = spawn(electronBin, ['.', `--remote-debugging-port=${PORT}`], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test' },
    stdio: 'ignore',
  });
  let failed = false;
  const fail = (m) => { console.error('  ✗', m); failed = true; };
  const ok = (m) => console.log('  ✓', m);

  try {
    const wsUrl = await waitForTarget();
    const c = cdp(wsUrl);
    await c.ready;
    await c.send('Runtime.enable');
    await new Promise((r) => setTimeout(r, 1500)); // let React mount + effects run

    const mounted = await c.evaluate('!!(window.IssueFlowApp && window.TicketSheet && window.TemplatesEditor && window.__ms)');
    mounted ? ok('renderer mounted; TicketSheet + TemplatesEditor + __ms present') : fail('renderer did not mount cleanly');

    // needkey state
    await c.evaluate("window.__ms.set({ ticketFlow: 'needkey', claudeApiKey: '' }); true");
    await new Promise((r) => setTimeout(r, 200));
    const needkey = await c.evaluate("document.body.innerText.includes('Connect Claude')");
    needkey ? ok('needkey → key form renders') : fail('needkey form did not render');

    // running state
    await c.evaluate("window.__ms.set({ ticketFlow: 'running', ticketStage: 'analyzing' }); true");
    await new Promise((r) => setTimeout(r, 200));
    const running = await c.evaluate("document.body.innerText.includes('Creating your ticket')");
    running ? ok('running → progress renders') : fail('running progress did not render');

    // done state with a fake result
    await c.evaluate(`window.__ms.set({ ticketFlow: 'done', ticketResult: {
      templateName: 'General Engineering Bug Ticket', titleText: 'BUG: Export 500',
      ticketDir: '/tmp/issueflow-fake',
      sections: [
        { key: 'title', label: 'Title', text: 'BUG: Export 500' },
        { key: 'description', label: 'Description of issue', text: 'Export errors on empty range.' },
        { key: 'steps', label: 'Steps to replicate (include any media)', text: '1. Open reports\\n2. Click export' },
        { key: 'acceptance', label: 'Desired Behavior (Acceptance Criteria):', text: '- [ ] Shows a validation message' },
      ],
      full: 'BUG: Export 500', metaNote: 'Suggested in Linear: Priority "Urgent", label "BUG".',
      screenshots: [{ path: '/tmp/a — ticket 1.png', timeLabel: '00:02' }],
    } }); true`);
    await new Promise((r) => setTimeout(r, 250));
    const draftOk = await c.evaluate(`(() => {
      const t = document.body.innerText;
      return t.includes('Ticket draft ready') && t.includes('Description of issue') && t.includes('Copy whole ticket') && t.includes('Screenshot 1');
    })()`);
    draftOk ? ok('done → draft renders (sections, screenshots, copy)') : fail('draft did not render fully');

    // templates editor opens and loads the seeded templates
    await c.evaluate("window.__ms.set({ ticketFlow: null, templatesOpen: true }); true");
    await new Promise((r) => setTimeout(r, 400));
    const tplOk = await c.evaluate(`(() => {
      const t = document.body.innerText;
      return t.includes('Ticket templates') && t.includes('General Engineering Bug Ticket');
    })()`);
    tplOk ? ok('templates editor opens and lists seeded templates') : fail('templates editor did not populate');

    if (c.errors.length) fail('renderer threw: ' + c.errors.join(' | '));
    else ok('no uncaught renderer exceptions');
  } catch (err) {
    fail(err.message);
  } finally {
    proc.kill('SIGTERM');
  }
  console.log(failed ? '\nUI SMOKE: FAIL' : '\nUI SMOKE: PASS');
  process.exit(failed ? 1 : 0);
})();
