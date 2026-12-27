'use strict';

/*
 * Shared by the corkboard and the scrapbook: safe saving when more than one tab
 * is open, rescue of damaged data, picture storage, full backups and reminders.
 */
window.IB = (() => {
  const DESKTOP = window.ideaboardDesktop || null;
  const DATA_KEY_RE = /^ideaboard\.(?:v1|boards\.v1|board\.[a-z0-9-]{6,48}|settings\.v1|scrapbook\.v1)$/i;
  const BOARD_KEY_RE = /^ideaboard\.(?:v1|board\.[a-z0-9-]{6,48})$/i;
  const DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
  const ID_RE = /^[a-z0-9-]{6,48}$/i;
  const BACKUP_APP = 'ideaboard-backup';

  // When true nothing may be written: a restore is running, or damaged data could not be moved aside.
  let frozen = false;

  const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

  /** Enter that only confirms a word in a Chinese, Japanese or Korean keyboard is not "done". */
  const composing = (e) => e.isComposing || e.keyCode === 229;

  // ------------------------------------------------------ merging two tabs
  /**
   * Three-way merge of lists of { id }. base = what both sides started from.
   * My own edits win, otherwise the other tab's version is taken. Objects in
   * `mine` are updated in place, so anything holding on to them keeps working.
   */
  function mergeList(base, mine, theirs, mergeBoth) {
    const B = new Map(base.map((x) => [x.id, x]));
    const T = new Map(theirs.map((x) => [x.id, x]));
    const M = new Set(mine.map((x) => x.id));
    const out = [];
    for (const m of mine) {
      const b = B.get(m.id), t = T.get(m.id);
      const untouched = b && same(b, m);
      if (!t) { if (!untouched) out.push(m); continue; }     // deleted over there, unless I changed it
      if (untouched) {
        if (!same(m, t)) { for (const k of Object.keys(m)) delete m[k]; Object.assign(m, t); }
      } else if (b && mergeBoth) mergeBoth(b, m, t);
      out.push(m);
    }
    for (const t of theirs) if (!M.has(t.id) && !B.has(t.id)) out.push(t);
    const ids = (l) => l.map((x) => x.id).join();
    if (ids(base) === ids(mine)) {
      const at = new Map(theirs.map((x, i) => [x.id, i]));
      out.sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
    }
    return out;
  }

  // ------------------------------------------------------------ undo steps
  /**
   * Remembers lists of { id } for undo as pieces of JSON. A piece that did not change is
   * shared with the step before, so eighty steps cost little more than one.
   */
  function historyList() {
    let known = new Map();             // id -> its latest JSON
    let latest = [];
    return (list) => {
      const next = new Map();
      const out = list.map((x) => {
        const s = JSON.stringify(x), k = known.get(x.id);
        const keep = k === s ? k : s;
        next.set(x.id, keep);
        return keep;
      });
      known = next;
      if (!samePieces(out, latest)) latest = out;
      return latest;
    };
  }
  const samePieces = (a, b) => a === b || (a.length === b.length && a.every((s, i) => s === b[i]));
  const readPieces = (pieces) => JSON.parse(`[${pieces.join()}]`);

  // ---------------------------------------------------------- damaged data
  function allKeys() {
    try { return Object.keys(localStorage); } catch { return []; }
  }
  const damagedKeys = () => allKeys().filter((k) => /^ideaboard\..*\.damaged(-\d+)?$/.test(k));

  /** Moves unreadable saved data out of the way instead of overwriting it. */
  function setAside(key, raw) {
    const to = key + '.damaged' + (localStorage.getItem(key + '.damaged') === null ? '' : '-' + Date.now());
    try {
      localStorage.removeItem(key);       // first, so there is always room for the copy
      localStorage.setItem(to, raw);
      return true;
    } catch {
      try { localStorage.setItem(key, raw); } catch { /* ignore */ }
      frozen = true;
      return false;
    }
  }

  // --------------------------------------------------------------- pictures
  function database(name) {
    let opening = null;
    const open = () => {
      if (!opening) {
        opening = new Promise((res, rej) => {
          const r = indexedDB.open(name, 1);
          r.onupgradeneeded = () => r.result.createObjectStore('img');
          r.onsuccess = () => res(r.result);
          r.onerror = () => { opening = null; rej(r.error); };
        });
      }
      return opening;
    };
    return async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('img', mode);
        const req = fn(t.objectStore('img'));
        t.oncomplete = () => res(req ? req.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error);
      });
    };
  }
  const boardImages = database('ideaboard-images');
  const bookPhotos = database('ideaboard-scrapbook');

  /**
   * Deletes stored pictures nothing uses any more. Skipped while another tab is open
   * (it may be adding one right now) and while damaged data is waiting to be rescued.
   */
  async function cleanUp(db, usedIds) {
    const work = async () => {
      if (frozen || damagedKeys().length) return;
      const keys = await db('readonly', (s) => s.getAllKeys());   // before usedIds: newer pictures are left alone
      const used = usedIds();
      if (!used) return;
      for (const k of keys || []) if (!used.has(k)) await db('readwrite', (s) => s.delete(k));
    };
    try {
      if (!navigator.locks) { await work(); return; }
      await navigator.locks.request('ideaboard-open', { ifAvailable: true }, async (l) => { if (l) await work(); });
      navigator.locks.request('ideaboard-open', { mode: 'shared' }, () => new Promise(() => {})).catch(() => {});
    } catch { /* tidying can wait for the next start */ }
  }

  // ---------------------------------------------------------------- backups
  async function readAll(db) {
    const out = {};
    for (const k of (await db('readonly', (s) => s.getAllKeys())) || []) {
      const v = await db('readonly', (s) => s.get(k));
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  }

  /** Everything: all corkboards, archives, settings, the scrapbook and every picture. */
  async function makeBackup() {
    const data = {};
    for (const k of allKeys()) if (DATA_KEY_RE.test(k)) data[k] = localStorage.getItem(k);
    return JSON.stringify({
      app: BACKUP_APP, v: 1, at: new Date().toISOString(), data,
      images: await readAll(boardImages), photos: await readAll(bookPhotos),
    });
  }

  // ------------------------------------------------- text that fits its paper
  const toFit = new Set();
  let fitWaiting = false;
  const spills = (el) => el.clientHeight > 0 && (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);

  /** Makes the text smaller until all of it shows. Many texts are measured together, which is much faster. */
  function fitText(el) {
    toFit.add(el);
    if (fitWaiting) return;
    fitWaiting = true;
    queueMicrotask(fitNow);
  }
  function fitNow() {
    fitWaiting = false;
    let els = [...toFit].filter((el) => el.isConnected);
    toFit.clear();
    for (const el of els) el.style.removeProperty('--fit');
    for (const k of [0.92, 0.84, 0.76, 0.68, 0.6, 0.52, 0.44, 0.36]) {
      els = els.filter(spills);
      if (!els.length) return;
      for (const el of els) el.style.setProperty('--fit', k);
    }
  }
  /** After the font changed, or finished loading. */
  function refit() { document.querySelectorAll('.note-text, #editor-text, .on-paper #write-text').forEach(fitText); }
  document.fonts.addEventListener('loadingdone', refit);

  /** True for a key press that would write something in a text box. */
  const isWriting = (e) => e.key.length === 1 && ((!e.ctrlKey && !e.metaKey && !e.altKey) || e.getModifierState('AltGraph'));

  /** Checks a backup file. Returns { ok, msg } or { ok, data, images, photos, summary }. */
  function readBackup(text) {
    let d;
    try { d = JSON.parse(text); } catch { return { ok: false, msg: 'That file is not a readable backup.' }; }
    if (!d || d.app !== BACKUP_APP || !d.data || typeof d.data !== 'object') return { ok: false, msg: 'That is not an Idea Board backup file.' };
    const data = {};
    let notes = 0, pages = 0;
    for (const [k, raw] of Object.entries(d.data)) {
      if (!DATA_KEY_RE.test(k) || typeof raw !== 'string') continue;
      let v;
      try { v = JSON.parse(raw); } catch { return { ok: false, msg: 'Part of that backup is damaged, so nothing was changed.' }; }
      if (!v || typeof v !== 'object') continue;
      data[k] = raw;
      if (BOARD_KEY_RE.test(k) && Array.isArray(v.notes)) notes += v.notes.length;
      if (k === 'ideaboard.scrapbook.v1' && Array.isArray(v.spreads)) pages = v.spreads.length * 2;
    }
    if (!Object.keys(data).length) return { ok: false, msg: 'That backup is empty.' };
    const pics = (o) => Object.entries(o && typeof o === 'object' ? o : {})
      .filter(([k, v]) => ID_RE.test(k) && typeof v === 'string' && DATA_URL_RE.test(v));
    const images = pics(d.images), photos = pics(d.photos);
    const when = new Date(d.at);
    const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    return {
      ok: true, data, images, photos,
      summary: `${count(notes, 'note')}, ${count(pages, 'scrapbook page')} and ${count(images.length + photos.length, 'picture')}`
        + (Number.isNaN(when.getTime()) ? '' : `, saved ${when.toLocaleString()}`),
    };
  }

  /** Replaces everything with a checked backup. The page must reload afterwards. */
  async function restoreBackup(b) {
    for (const [k, v] of b.images) await boardImages('readwrite', (s) => s.put(v, k));
    for (const [k, v] of b.photos) await bookPhotos('readwrite', (s) => s.put(v, k));
    frozen = true;
    const old = {};
    for (const k of allKeys()) if (DATA_KEY_RE.test(k)) old[k] = localStorage.getItem(k);
    const swap = (from, to) => {
      for (const k of Object.keys(from)) localStorage.removeItem(k);
      for (const [k, v] of Object.entries(to)) localStorage.setItem(k, v);
    };
    try { swap(old, b.data); } catch (err) {
      swap(b.data, old);
      frozen = false;
      throw err;
    }
  }

  /** The desktop app keeps one automatic backup per day (the last seven). */
  async function autoBackup() {
    if (!DESKTOP || !DESKTOP.backupDue || frozen) return;
    try { if (await DESKTOP.backupDue()) await DESKTOP.saveBackup(await makeBackup()); } catch { /* tried again in an hour */ }
  }

  // -------------------------------------------------------------- reminders
  /** Notes on any corkboard whose reminder time has come. */
  function dueReminders(now = Date.now()) {
    const out = [];
    for (const k of allKeys()) {
      if (!BOARD_KEY_RE.test(k)) continue;
      for (const n of notesWithReminder(k)) {
        if (n.remindAt <= now) out.push({ boardId: k === 'ideaboard.v1' ? 'main' : k.slice('ideaboard.board.'.length), note: n });
      }
    }
    return out;
  }

  // This is asked after every save, so a board is only read again when it changed.
  const reminders = new Map();         // storage key -> { raw, notes }
  function notesWithReminder(k) {
    let raw = null;
    try { raw = localStorage.getItem(k); } catch { /* storage is blocked */ }
    if (!raw || !raw.includes('"remindAt"')) { reminders.delete(k); return []; }
    const before = reminders.get(k);
    if (before && before.raw === raw) return before.notes;
    let d = null;
    try { d = JSON.parse(raw); } catch { /* damaged: no reminders */ }
    const notes = (d && Array.isArray(d.notes) ? d.notes : []).filter((n) => n && n.status === 'active' && typeof n.remindAt === 'number');
    reminders.set(k, { raw, notes });
    return notes;
  }

  const announced = new Set();
  function announceReminders() {
    if (!DESKTOP || !DESKTOP.notify) return;
    const fresh = dueReminders().filter(({ note }) => !announced.has(note.id + note.remindAt));
    if (!fresh.length) return;
    fresh.forEach(({ note }) => announced.add(note.id + note.remindAt));
    const first = String(fresh[0].note.text || 'A note without text').slice(0, 120);
    DESKTOP.notify(fresh.length === 1 ? 'An idea to look at again' : `${fresh.length} ideas to look at again`, first);
  }

  function startBackground() {
    announceReminders();
    setInterval(announceReminders, 60_000);
    setTimeout(autoBackup, 4000);
    setInterval(autoBackup, 3_600_000);
  }
  if (DESKTOP) addEventListener('load', startBackground);

  // ask the browser not to clear the notes when the disk fills up (Firefox would show a question, so not there)
  if (!DESKTOP && navigator.storage?.persist && !/firefox/i.test(navigator.userAgent)) {
    addEventListener('load', () => { navigator.storage.persist().catch(() => {}); });
  }

  // the website also works offline and can be installed
  if (!DESKTOP && 'serviceWorker' in navigator && window.isSecureContext) {
    addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }

  return {
    fitText, fitNow, refit, isWriting,
    same, composing, mergeList, historyList, samePieces, readPieces, damagedKeys, setAside, boardImages, bookPhotos, cleanUp,
    makeBackup, readBackup, restoreBackup, dueReminders, allKeys, BOARD_KEY_RE, DATA_URL_RE,
    get frozen() { return frozen; },
  };
})();
