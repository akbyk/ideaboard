'use strict';

/* Saving, backing up and restoring, tested in the real app. */

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launch, newProfile, removeProfile, until, sleep } = require('./app');

const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MAIN = 'ideaboard.v1', SECOND = 'ideaboard.board.second-1', BOOK = 'ideaboard.scrapbook.v1';

const note = (id, text, extra) => ({ id, text, paper: 'yellow', x: 3000, y: 2000, rot: 0, pinned: true, status: 'active', createdAt: 1, archivedAt: null, ...extra });
const board = (...notes) => ({ v: 1, notes, strings: [], areas: [], view: null });

/** One of everything a person can have. */
const EVERYTHING = {
  [MAIN]: {
    ...board(
      note('note-aa', 'Çay & "ideas" <b>', { tags: ['home'], details: 'line one\nline two', checks: [{ t: 'milk', done: true }], remindAt: 4e12 }),
      note('note-bb', 'an old one', { status: 'followed', archivedAt: 5 }),
      note('note-cc', '', { paper: 'image', img: 'pic-main', w: 200, h: 200 })),
    strings: [{ id: 'string-1', a: 'note-aa', b: 'note-cc', color: 'red', label: 'because' }],
  },
  [SECOND]: board(note('note-dd', 'on the second board'), note('note-ee', '', { paper: 'image', img: 'pic-second', w: 200, h: 200 })),
  'ideaboard.boards.v1': { active: 'main', list: [{ id: 'main', name: 'Work' }, { id: 'second-1', name: 'Holiday' }] },
  'ideaboard.settings.v1': { font: 'regular', lastPaper: 'yellow', postit: 'blue', stampArchives: true, review: false, lastReview: 1 },
  [BOOK]: { v: 1, title: 'Best ideas', at: -1, spreads: [{ id: 'spread-1', items: [{ id: 'item-one', type: 'photo', img: 'photo-one', x: 100, y: 100, rot: 0, s: 1, w: 200, h: 200, frame: 'polaroid', caption: 'sea', tape: null }] }] },
};

/** Runs a test with a fresh app, and always tidies up after it. */
const appTest = (name, fn) => test(name, { timeout: 60_000 }, async () => {
  const profile = newProfile();
  const running = [];
  const start = async () => { const a = await launch(profile); running.push(a); return a; };
  try {
    await fn(await start(), start);
    for (const a of running) assert.deepEqual(a.errors, [], 'errors in the page');
  } finally {
    for (const a of running) await a.stop();
    removeProfile(profile);
  }
});

const putPictures = (app) => app.run(async (pic) => {
  for (const k of ['pic-main', 'pic-second']) await IB.boardImages('readwrite', (s) => s.put(pic, k));
  await IB.bookPhotos('readwrite', (s) => s.put(pic, 'photo-one'));
}, PIC);

/** Everything saved, without the time of the backup, so two moments can be compared. */
const contents = (app) => app.run(async () => {
  const { data, images, photos } = JSON.parse(await IB.makeBackup());
  for (const k of Object.keys(data)) data[k] = JSON.parse(data[k]);
  return { data, images, photos };
});

/** Picks a file for Settings, Restore. Downloads are caught, so no Save window opens. */
async function chooseBackup(app, text) {
  await app.run(() => {
    window.downloads = 0;
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.downloads++; else click.call(this);
    };
    const make = URL.createObjectURL;
    URL.createObjectURL = (blob) => { window.lastBlob = blob; return make.call(URL, blob); };
  });
  const file = path.join(app.profile, 'chosen.json');
  fs.writeFileSync(file, text);
  const { root } = await app.send('DOM.getDocument');
  const { nodeId } = await app.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#backup-file' });
  await app.send('DOM.setFileInputFiles', { nodeId, files: [file] });
}

describe('saving and backups', { concurrency: 3 }, () => {
  appTest('an edited note is still there after closing and opening the app', async (app, start) => {
    await app.open({ [MAIN]: board(note('note-aa', 'before')) });
    await app.run(() => {
      const n = document.querySelector('.note');
      n.focus();
      n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await until('the editor', () => app.run(() => !document.querySelector('#editor-backdrop').hidden));
    await sleep(500);
    await app.run(() => {
      const t = document.querySelector('#editor-text');
      t.value = 'after';
      t.dispatchEvent(new Event('input', { bubbles: true }));
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    const text = (a) => a.run((k) => JSON.parse(localStorage.getItem(k)).notes.map((n) => n.text), MAIN);
    await until('the change to be saved', async () => (await text(app))[0] === 'after');
    await app.quit();
    assert.deepEqual(await text(await start()), ['after']);
  });

  appTest('a backup brings back every board, the archive, settings, the scrapbook and pictures', async (app) => {
    await app.open(EVERYTHING);
    await putPictures(app);
    const before = await contents(app);
    assert.deepEqual(Object.keys(before.data).sort(), Object.keys(EVERYTHING).sort());
    assert.deepEqual(before.images, { 'pic-main': PIC, 'pic-second': PIC });
    assert.deepEqual(before.photos, { 'photo-one': PIC });
    const saved = before.data[MAIN];
    assert.equal(saved.notes[0].text, 'Çay & "ideas" <b>');
    assert.equal(saved.notes[1].status, 'followed');
    assert.equal(saved.strings[0].label, 'because');

    const backup = await app.run(() => IB.makeBackup());
    await app.open({ [MAIN]: board(note('note-zz', 'a different computer')) });
    await app.run(async () => {
      await IB.boardImages('readwrite', (s) => s.clear());
      await IB.bookPhotos('readwrite', (s) => s.clear());
    });
    const summary = await app.run(async (text) => {
      const b = IB.readBackup(text);
      await IB.restoreBackup(b);
      return b.summary;
    }, backup);
    assert.match(summary, /^5 notes, 2 scrapbook pages and 3 pictures/);
    assert.deepEqual(await contents(app), before);
  });

  appTest('Restore in Settings asks first, keeps a copy of what was there, and opens the backup', async (app) => {
    await app.open(EVERYTHING);
    await putPictures(app);
    const backup = await app.run(() => IB.makeBackup());
    await app.open({ [MAIN]: board(note('note-zz', 'written after the backup')) });
    await chooseBackup(app, backup);
    await until('the question', () => app.run(() => !document.querySelector('#restore-backdrop').hidden));
    assert.match(await app.run((k) => localStorage.getItem(k), MAIN), /written after the backup/, 'nothing may change before the answer');

    await app.run(() => { window.leaving = true; document.querySelector('#restore-go').click(); });
    const copy = await until('the safety copy', () => app.run(() => (window.downloads === 1 ? window.lastBlob.text() : null)));
    assert.match(copy, /written after the backup/);
    await app.ready();
    const shown = await until('the restored board', () => app.run(() => {
      const t = [...document.querySelectorAll('.note')].map((n) => n.textContent).join('|');
      return t.includes('Çay') && t;
    }));
    assert.doesNotMatch(shown, /written after the backup/);
    assert.equal(await app.run(() => document.querySelector('#tb-board').textContent), 'Work');
    await until('the picture', () => app.run(() => [...document.querySelectorAll('.note img')].some((i) => i.src.startsWith('data:image/png') && i.naturalWidth === 1)));
  });

  appTest('a wrong or damaged file is refused and changes nothing', async (app) => {
    await app.open(EVERYTHING);
    await putPictures(app);
    const before = await contents(app);
    const wrap = (data) => JSON.stringify({ app: 'ideaboard-backup', v: 1, at: '', data });
    const good = await app.run(() => IB.makeBackup());
    for (const [what, text] of [
      ['not JSON', 'hello'],
      ['cut off half way', good.slice(0, good.length / 2)],
      ['from another program', '{"app":"other","data":{}}'],
      ['empty', wrap({})],
      ['one damaged board', wrap({ [MAIN]: '{"v":1,"notes":[', [SECOND]: '{}' })],
      ['nothing of ours inside', wrap({ password: '{}' })],
    ]) {
      const res = await app.run((t) => IB.readBackup(t), text);
      assert.equal(res.ok, false, what);
      assert.ok(res.msg, what);
    }
    await chooseBackup(app, 'hello');
    await until('the message', () => app.run(() => document.querySelector('#hint').textContent.includes('not a readable backup')));
    assert.equal(await app.run(() => document.querySelector('#restore-backdrop').hidden), true);
    assert.deepEqual(await contents(app), before);
  });

  appTest('a backup that does not fit is undone completely', async (app) => {
    await app.open(EVERYTHING);
    await putPictures(app);
    const before = await contents(app);
    const failed = await app.run(async (k) => {
      // Electron gives a page about 100 MB, a browser about 5
      const huge = JSON.stringify({ v: 1, notes: [], filler: 'x'.repeat(120_000_000) });
      const b = IB.readBackup(JSON.stringify({ app: 'ideaboard-backup', v: 1, at: '', data: { [k]: '{"v":1,"notes":[]}', 'ideaboard.board.too-big': huge } }));
      try { await IB.restoreBackup(b); return false; } catch { return true; }
    }, MAIN);
    assert.equal(failed, true, 'the browser should have run out of room');
    assert.deepEqual(await contents(app), before);
    assert.equal(await app.run(() => IB.frozen), false, 'saving must work again');
  });

  appTest('damaged saved data is set aside, not overwritten, and pictures are kept', async (app) => {
    const broken = '{"v":1,"notes":[{"id":"note-aa","text":"precious';
    await app.run(async (pic) => { await IB.boardImages('readwrite', (s) => s.put(pic, 'pic-main')); }, PIC);
    await app.open({ [MAIN]: broken });
    await sleep(1000);                          // long enough for the start-up save and clean-up
    assert.equal(await app.run((k) => localStorage.getItem(k + '.damaged'), MAIN), broken);
    assert.equal(await app.run(() => IB.boardImages('readonly', (s) => s.get('pic-main'))), PIC);
  });

  appTest('when storage is full the last good save stays and the person is told', async (app) => {
    await app.open({ [MAIN]: board(note('note-aa', 'safe')) });
    await sleep(600);
    await app.run(() => {
      let size = 4_000_000;
      for (let i = 0; size >= 1; i++) {
        try { localStorage.setItem('filler' + i, 'x'.repeat(size)); } catch { size = Math.floor(size / 2); }
      }
      // a copy of the note needs room that is not there
      const n = document.querySelector('.note');
      n.focus();
      n.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }));
      [...document.querySelectorAll('#menu button')].find((b) => /copy|duplicate/i.test(b.textContent)).click();
    });
    await until('the warning', () => app.run(() => document.querySelector('#hint').textContent.startsWith('Storage is full')));
    const kept = await app.run((k) => JSON.parse(localStorage.getItem(k)).notes.map((n) => n.text), MAIN);
    assert.deepEqual(kept, ['safe']);
  });

  appTest('the daily backup is complete, and only the last seven are kept', async (app, start) => {
    await app.open(EVERYTHING);
    await putPictures(app);
    const before = await contents(app);
    await app.quit();
    const dir = path.join(app.profile, 'backups');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    for (let d = 1; d <= 9; d++) fs.writeFileSync(path.join(dir, `ideaboard-2020-01-0${d}.json`), '{}');
    fs.writeFileSync(path.join(dir, 'my own copy.json'), 'mine');

    const again = await start();
    const today = await until('the daily backup', () => fs.readdirSync(dir).find((f) => /^ideaboard-\d{4}-\d\d-\d\d\.json$/.test(f) && !f.includes('-2020-')));
    await until('old ones to go', () => fs.readdirSync(dir).length === 8);
    assert.deepEqual(fs.readdirSync(dir).sort(), [4, 5, 6, 7, 8, 9].map((d) => `ideaboard-2020-01-0${d}.json`).concat(today, 'my own copy.json').sort());
    const text = fs.readFileSync(path.join(dir, today), 'utf8');
    assert.equal(await again.run((t) => IB.readBackup(t).ok, text), true);
    const saved = JSON.parse(text);
    for (const k of Object.keys(saved.data)) saved.data[k] = JSON.parse(saved.data[k]);
    assert.deepEqual({ data: saved.data, images: saved.images, photos: saved.photos }, before);
  });
});
