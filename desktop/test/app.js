'use strict';

/*
 * Starts the real app for a test, hidden and with its own empty profile, and lets the test run
 * code in its page. The board of whoever runs the tests is never touched.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(what, fn, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    let v = null;
    try { v = await fn(); } catch { /* not yet */ }
    if (v) return v;
  }
  throw new Error('Waited too long for ' + what);
}

const newProfile = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ideaboard-test-'));

function removeProfile(dir) {
  if (!path.basename(dir).startsWith('ideaboard-test-')) throw new Error('Not a test profile: ' + dir);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function launch(profile) {
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ closeToTray: true, trayExplained: true, updateCheck: false }));
  const portFile = path.join(profile, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const child = spawn(require('electron'), [path.join(__dirname, '..'), '--hidden', `--user-data-dir=${profile}`, '--remote-debugging-port=0'], { stdio: 'ignore' });
  const gone = new Promise((r) => child.once('exit', r));
  try {
    const target = await until('the app to start', async () => {
      const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      return list.find((t) => t.type === 'page' && t.url.startsWith('app://ideaboard/'));
    });
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('No connection to the page')); });
    let last = 0;
    const waiting = new Map();
    const errors = [];
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id) { waiting.get(d.id)(d); waiting.delete(d.id); }
      else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    };
    ws.onclose = () => { for (const f of waiting.values()) f({ error: { message: 'The page closed' } }); };
    const send = async (method, params = {}) => {
      const d = await new Promise((r) => { waiting.set(++last, r); ws.send(JSON.stringify({ id: last, method, params })); });
      if (d.error) throw new Error(`${method}: ${d.error.message}`);
      return d.result;
    };
    /** Runs a function in the page. Arguments and the result travel as JSON. */
    const run = async (fn, ...args) => {
      const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const ready = () => until('the page', () => run(() => document.readyState === 'complete' && !!window.IB && !window.leaving && localStorage.getItem('ideaboard.boards.v1') !== null));
    await send('Runtime.enable');
    await ready();
    return {
      profile, send, run, errors, ready,
      /** Fills this profile's storage, then opens the board with it. */
      async open(data) {
        await sleep(600);                       // anything the page still wanted to save is saved now
        await run((d) => {
          localStorage.clear();
          for (const [k, v] of Object.entries(d)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
          window.leaving = true;
          location.reload();
        }, data);
        await ready();
        await sleep(600);                       // the page saves once by itself after opening
      },
      /** Quits the way a person does, so everything is written to disk. */
      async quit() {
        if (process.platform === 'win32') {
          await run(() => ideaboardDesktop.setCloseToTray(false));
          await run(() => { setTimeout(() => window.close(), 0); }).catch(() => {});   // it may be gone before it answers
        } else child.kill('SIGTERM');           // Electron closes itself properly on this
        await Promise.race([gone, sleep(10_000).then(() => { throw new Error('The app did not quit'); })]);
      },
      async stop() { ws.close(); if (child.exitCode === null) { child.kill(); await gone; } },
    };
  } catch (err) {
    child.kill();
    await gone;
    throw err;
  }
}

module.exports = { launch, newProfile, removeProfile, until, sleep };
