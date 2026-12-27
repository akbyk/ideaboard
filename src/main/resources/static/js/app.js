'use strict';

/*
 * Idea Board
 * Everything lives on the visitor's own device (localStorage, and IndexedDB for
 * pictures). All user text is rendered with textContent /
 * value only, never as HTML.
 *
 * The same file runs on the website and in the desktop app. Desktop-only
 * features (corkboards, the global shortcut, the system tray) check for the small
 * bridge that desktop/preload.js provides (window.ideaboardDesktop).
 */
(() => {
  // ---------------------------------------------------------------- constants
  const BOARD_W = 6000;
  const BOARD_H = 4000;
  const MAX_TEXT = 120;
  const MAX_NOTES = 2000;
  const MAX_STRINGS = 4000;
  const MAX_AREAS = 60;
  const MAX_DETAILS = 4000;
  const MAX_CHECKS = 50;
  const MAX_TAGS = 6;
  const MAX_LABEL = 40;
  const DAY = 86_400_000;
  const REVIEW_EVERY = 7 * DAY;                // the weekly look at older ideas
  const REVIEW_AGE = 14 * DAY;
  const REVIEW_SIZE = 5;
  const LONG_PRESS_MS = 500;
  const DRAFT_KEY = 'ideaboard.draft.v1';
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 2.5;
  const STORAGE_KEY = 'ideaboard.v1';          // the first board (also the only board on the website)
  const BOARDS_KEY = 'ideaboard.boards.v1';
  const SETTINGS_KEY = 'ideaboard.settings.v1';
  const MAX_BOARDS = 5;
  const PIN_Y = 20;                            // default pin point distance from the top of a note
  const DOUBLE_TAP_MS = 350;
  const DRAG_THRESHOLD = 5;
  const HISTORY_MAX = 80;
  const DRAW_UNIT = 10;                        // drawings are stored in tenths of a note pixel
  const DRAW_W = 26;                           // pen width in drawing units
  const MAX_STROKES = 300;
  const MAX_DRAW_POINTS = 6000;
  const IMG_MIN = 70;                          // picture size limits (longest side, board pixels)
  const IMG_MAX = 1400;
  const DATA_START = '----- IDEA BOARD DATA (keep everything below this line) -----';
  const DATA_END = '----- END OF IDEA BOARD DATA -----';

  const PAPERS = {
    yellow: { w: 200, h: 200 },
    pink:   { w: 200, h: 200 },
    blue:   { w: 200, h: 200 },
    green:  { w: 200, h: 200 },
    orange: { w: 200, h: 200 },
    purple: { w: 200, h: 200 },
    white:  { w: 232, h: 185 },
    grid:   { w: 420, h: 71, pinY: 15 },
    spiral: { w: 360, h: 132, pinY: 26 },
  };
  const POSTITS = ['yellow', 'pink', 'blue', 'green', 'orange', 'purple'];
  const COLORS = {
    red:   '#b8302a',
    blue:  '#2d5aa8',
    green: '#2f7d4c',
    black: '#262626',
  };
  const STAMPS = {
    dismissed: 'DISMISSED',
    followed:  'FOLLOWED UP',
  };
  const STATUSES = ['active', 'dismissed', 'followed'];

  // rope physics
  const GRAVITY = 0.55;
  const DAMPING = 0.975;
  const SLACK = 1.07;
  const ITERATIONS = 14;
  const MANY_STRINGS = 60;                     // from here on small details are left out while dragging
  const REST = 0.03;                           // less movement than this counts as none
  const CALM_FRAMES = 45;                      // a string this long without movement is left alone

  // --------------------------------------------------------------- elements
  const $ = (sel) => document.querySelector(sel);
  const viewport = $('#viewport');
  const board = $('#board');
  const notesLayer = $('#notes');
  const gShadows = $('#string-shadows');
  const gLines = $('#string-lines');
  const gHits = $('#string-hits');
  const gLabels = $('#string-labels');
  const areasLayer = $('#areas');
  const tray = $('#tray');
  const trash = $('#trash');
  const archiveBox = $('#archive-box');
  const hintEl = $('#hint');
  const zoomLabel = $('#zoom-label');
  const archiveBtn = $('#archive-btn');
  const archivePanel = $('#archive-panel');
  const archiveList = $('#archive-list');
  const backdrop = $('#editor-backdrop');
  const editor = $('#editor');
  const editorText = $('#editor-text');
  const editorCount = $('#editor-count');
  const editorCanvas = $('#editor-canvas');
  const pencilBtn = $('#editor-pencil');
  const clearDrawBtn = $('#editor-clear');
  const dragLayer = $('#drag-layer');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const settingsPanel = $('#settings-panel');
  const settingsBtn = $('#settings-btn');
  const boardsPanel = $('#boards-panel');
  const boardsBtn = $('#boards-btn');
  const postitStack = $('#postit-stack');

  // In the desktop app a small bridge (desktop/preload.js) is available; on the website it is not.
  const DESKTOP = window.ideaboardDesktop || null;
  if (DESKTOP) {
    document.documentElement.classList.add('desktop');
    if (DESKTOP.platform === 'darwin') {
      document.documentElement.classList.add('mac');
      $('#tray-word').textContent = 'menu bar';
    }
  }

  // ------------------------------------------------------------------ state
  const state = { notes: [], strings: [], areas: [], view: { x: 0, y: 0, s: 1 } };
  const noteEls = new Map();     // note id -> element
  const ropes = new Map();       // string id -> Rope

  let gesture = null;            // current pointer gesture
  let carrying = null;           // note following the cursor (new note, or a picture being placed)
  let stringMode = null;         // { color, from }
  let tempRope = null;           // rope following the cursor in string mode
  let editing = null;            // { mode, paper, noteId }
  let stampDragging = false;
  let tearing = null;            // picture tear editor state (desktop)
  let archiveFilter = 'all';
  let buildGen = 0;              // bumps on every full re-render, so old animations know to stop
  let hoverId = null;            // note under the pointer
  let landing = false;           // the paper is shrinking down to the cursor
  let areaMode = false;          // the next drag on the board marks an area
  const picked = new Set();      // ids of the selected notes
  const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  const touches = new Map();

  // ---------------------------------------------------------------- helpers
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const isId = (v) => typeof v === 'string' && /^[a-z0-9-]{6,48}$/i.test(v);
  const has = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const getNote = (id) => state.notes.find((n) => n.id === id);
  const isTyping = (t) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function cleanText(t) {
    return String(t).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  }

  function cleanName(t) {
    return String(t || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  function cleanLong(t) {
    return String(t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_DETAILS);
  }

  function cleanTags(list) {
    const out = [];
    for (const t of Array.isArray(list) ? list : []) {
      const c = cleanText(typeof t === 'string' ? t.replace(/[#,]/g, ' ') : '').slice(0, 24).trim();
      if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
      if (out.length >= MAX_TAGS) break;
    }
    return out;
  }

  const cleanLabel = (t) => cleanText(typeof t === 'string' ? t : '').slice(0, MAX_LABEL).trim();

  /** Fits a picture's longest side into the allowed range and keeps its proportions. */
  function fitPicture(w, h) {
    const long = Math.max(w, h, 1);
    const k = clamp(long, IMG_MIN, IMG_MAX) / long;
    return { w: Math.max(4, Math.round(w * k)), h: Math.max(4, Math.round(h * k)) };
  }

  function inRect(x, y, r, pad = 0) {
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  }

  function toBoard(cx, cy) {
    const v = state.view;
    return { x: (cx - v.x) / v.s, y: (cy - v.y) / v.s };
  }

  function toScreen(bx, by) {
    const v = state.view;
    return { x: bx * v.s + v.x, y: by * v.s + v.y };
  }

  function sizeOf(n) {
    return n.paper === 'image' ? { w: n.w, h: n.h } : PAPERS[n.paper];
  }

  function pinYOf(n) {
    if (n.paper === 'image') return Math.min(PIN_Y, Math.round(n.h * 0.25));
    return PAPERS[n.paper].pinY || PIN_Y;
  }

  function pinPoint(n) {
    return { x: n.x + sizeOf(n).w / 2, y: n.y + pinYOf(n) };
  }

  function restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // ------------------------------------------------------------------- hint
  let hintTimer = 0;
  function hint(text, ms = 2600) {
    clearTimeout(hintTimer);
    if (!text) { hintEl.classList.remove('show'); return; }
    hintEl.textContent = text;
    hintEl.classList.add('show');
    if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
  }

  // ------------------------------------------------------------- corkboards
  // The website has one board. The desktop app can have up to MAX_BOARDS.
  const boards = { active: 'main', list: [{ id: 'main', name: 'My corkboard' }] };

  function boardKey(id) {
    return id === 'main' ? STORAGE_KEY : 'ideaboard.board.' + id;
  }

  function loadBoards() {
    if (!DESKTOP) return;
    try {
      const raw = localStorage.getItem(BOARDS_KEY);
      if (!raw || raw.length > 20_000) return;
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.list)) return;
      const list = [];
      for (const b of d.list) {
        if (!b || (b.id !== 'main' && !isId(b.id)) || list.some((x) => x.id === b.id)) continue;
        list.push({ id: b.id, name: cleanName(b.name) || 'Corkboard' });
        if (list.length >= MAX_BOARDS) break;
      }
      if (!list.length) return;
      boards.list = list;
      boards.active = list.some((b) => b.id === d.active) ? d.active : list[0].id;
    } catch { /* keep the default single board */ }
  }

  function saveBoards() {
    if (!DESKTOP) return;
    try { localStorage.setItem(BOARDS_KEY, JSON.stringify(boards)); } catch { /* ignore */ }
  }

  function activeBoard() {
    return boards.list.find((b) => b.id === boards.active) || boards.list[0];
  }

  // ------------------------------------------------------------ persistence
  function cleanDraw(d, paper) {
    if (!Array.isArray(d) || !has(PAPERS, paper)) return null;
    const W = PAPERS[paper].w * DRAW_UNIT, H = PAPERS[paper].h * DRAW_UNIT;
    const out = [];
    let total = 0;
    for (const s of d.slice(0, MAX_STROKES)) {
      if (!Array.isArray(s) || s.length < 2) continue;
      const pts = [];
      for (let i = 0; i + 1 < s.length && total < MAX_DRAW_POINTS; i += 2) {
        const x = s[i], y = s[i + 1];
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) { pts.length = 0; break; }
        pts.push(clamp(Math.round(x), 0, W), clamp(Math.round(y), 0, H));
        total++;
      }
      if (pts.length >= 2) out.push(pts);
    }
    return out.length ? out : null;
  }

  function cleanNote(n) {
    if (!n || typeof n !== 'object' || !isId(n.id)) return null;
    const isImg = n.paper === 'image';
    if (isImg && !isId(n.img)) return null;
    const paper = isImg ? 'image' : (has(PAPERS, n.paper) ? n.paper : 'yellow');
    const text = !isImg && typeof n.text === 'string' ? cleanText(n.text) : '';
    const draw = isImg ? null : cleanDraw(n.draw, paper);
    if (!isImg && !text && !draw) return null;
    const { w, h } = isImg ? fitPicture(Math.max(1, num(n.w, 240)), Math.max(1, num(n.h, 240))) : PAPERS[paper];
    const out = {
      id: n.id,
      text,
      paper,
      x: clamp(num(n.x, 100), 0, BOARD_W - w),
      y: clamp(num(n.y, 100), 0, BOARD_H - h),
      rot: clamp(num(n.rot, 0), -8, 8),
      pinned: n.pinned !== false,
      status: STATUSES.includes(n.status) ? n.status : 'active',
      createdAt: num(n.createdAt, Date.now()),
      archivedAt: n.archivedAt == null ? null : num(n.archivedAt, Date.now()),
    };
    if (isImg) { out.img = n.img; out.w = w; out.h = h; }
    if (draw) out.draw = draw;
    if (out.status === 'active' && has(STAMPS, n.stamp)) out.stamp = n.stamp;
    const details = typeof n.details === 'string' ? cleanLong(n.details) : '';
    if (details) out.details = details;
    const checks = (Array.isArray(n.checks) ? n.checks.slice(0, MAX_CHECKS) : [])
      .map((c) => ({ t: c && typeof c.t === 'string' ? cleanText(c.t) : '', done: !!(c && c.done) })).filter((c) => c.t);
    if (checks.length) out.checks = checks;
    const tags = cleanTags(n.tags);
    if (tags.length) out.tags = tags;
    if (num(n.remindAt, 0) > 0) out.remindAt = n.remindAt;
    if (num(n.reviewedAt, 0) > 0) out.reviewedAt = n.reviewedAt;
    return out;
  }

  function cleanArea(a) {
    if (!a || typeof a !== 'object' || !isId(a.id)) return null;
    const w = Math.round(clamp(num(a.w, 400), 160, BOARD_W)), h = Math.round(clamp(num(a.h, 300), 120, BOARD_H));
    return {
      id: a.id, x: Math.round(clamp(num(a.x, 0), 0, BOARD_W - w)), y: Math.round(clamp(num(a.y, 0), 0, BOARD_H - h)), w, h,
      label: cleanLabel(a.label) || 'Area', color: POSTITS.includes(a.color) ? a.color : 'yellow',
    };
  }

  /** Validates a whole board (from storage, an undo step or an import). */
  function parseBoard(data) {
    const res = { notes: [], strings: [], areas: [], view: null };
    if (!data || typeof data !== 'object') return res;
    const ids = new Set();
    for (const n of Array.isArray(data.notes) ? data.notes.slice(0, MAX_NOTES) : []) {
      const c = cleanNote(n);
      if (c && !ids.has(c.id)) { ids.add(c.id); res.notes.push(c); }
    }
    const seen = new Set();
    for (const s of Array.isArray(data.strings) ? data.strings.slice(0, MAX_STRINGS) : []) {
      if (!s || typeof s !== 'object' || !isId(s.id)) continue;
      if (!ids.has(s.a) || !ids.has(s.b) || s.a === s.b || !has(COLORS, s.color)) continue;
      const key = pairKey(s.a, s.b);
      if (seen.has(key)) continue;
      seen.add(key);
      const str = { id: s.id, a: s.a, b: s.b, color: s.color };
      if (cleanLabel(s.label)) str.label = cleanLabel(s.label);
      res.strings.push(str);
    }
    for (const a of Array.isArray(data.areas) ? data.areas.slice(0, MAX_AREAS) : []) {
      const c = cleanArea(a);
      if (c && !res.areas.some((x) => x.id === c.id)) res.areas.push(c);
    }
    if (data.view && typeof data.view === 'object') {
      res.view = {
        x: num(data.view.x, 0),
        y: num(data.view.y, 0),
        s: clamp(num(data.view.s, 1), MIN_ZOOM, MAX_ZOOM),
      };
    }
    return res;
  }

  /** Saved data of any board: null when there is none, undefined when it cannot be read. */
  function readBoard(id) {
    let raw = null;
    try { raw = localStorage.getItem(boardKey(id)); } catch { return null; }
    if (raw == null) return null;
    try { return JSON.parse(raw); } catch { return undefined; }
  }

  let lastRaw = null;            // what this tab last read from or wrote to storage
  let baseSnap = null;           // the same, cleaned: the starting point for merging with another tab

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(boardKey(boards.active)); } catch { return false; }
    if (raw == null) { lastRaw = null; baseSnap = null; return false; }
    let data = {};
    try { data = JSON.parse(raw); } catch {
      // never write an empty board over data that may still be rescued
      const moved = IB.setAside(boardKey(boards.active), raw);
      setTimeout(() => hint(moved
        ? 'This board could not be read. The damaged data was set aside: see Settings, Backup.'
        : 'This board could not be read, so nothing will be saved until it is fixed.', 9000), 300);
    }
    const b = parseBoard(data);
    state.notes = b.notes;
    state.strings = b.strings;
    state.areas = b.areas;
    if (b.view) state.view = b.view;
    lastRaw = raw;
    baseSnap = JSON.stringify({ notes: state.notes, strings: state.strings, areas: state.areas });
    return true;
  }

  /** Takes in changes another tab has saved since this one last looked. */
  function mergeFromStorage() {
    let raw = null;
    try { raw = localStorage.getItem(boardKey(boards.active)); } catch { return; }
    if (raw == null || raw === lastRaw || baseSnap == null) return;
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    const theirs = parseBoard(data);
    const base = JSON.parse(baseSnap);
    const before = snapshot();
    for (const k of ['notes', 'strings', 'areas']) state[k] = IB.mergeList(base[k], state[k], theirs[k]);
    const ids = new Set(state.notes.map((n) => n.id));
    state.strings = state.strings.filter((x) => ids.has(x.a) && ids.has(x.b));
    lastRaw = raw;
    baseSnap = JSON.stringify({ notes: theirs.notes, strings: theirs.strings, areas: theirs.areas });
    if (sameSnap(snapshot(), before)) return;
    if (gesture && ((gesture.note && !getNote(gesture.note.id)) || (gesture.area && !state.areas.includes(gesture.area)))) gesture = null;
    if (carrying && !getNote(carrying.id)) state.notes.push(carrying);
    rebuild();
    resetHistory();
  }

  let saveTimer = 0;
  let saveWarned = false;
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (IB.frozen) return;
    mergeFromStorage();
    const raw = JSON.stringify({ v: 1, notes: state.notes, strings: state.strings, areas: state.areas, view: state.view });
    try {
      localStorage.setItem(boardKey(boards.active), raw);
      lastRaw = raw;
      baseSnap = raw;
      saveWarned = false;
    } catch (err) {
      if (saveWarned) return;
      saveWarned = true;
      const full = err && (err.name === 'QuotaExceededError' || err.code === 22);
      hint(full
        ? 'Storage is full, so the latest change was not saved. Trash or delete a few notes or drawings.'
        : 'Your browser is blocking storage, so this board will not be saved.', 6000);
    }
    updateReviewCount();
  }

  addEventListener('storage', (e) => {
    if (IB.frozen) return;
    if (e.key === boardKey(boards.active)) mergeFromStorage();
    else if (e.key === SETTINGS_KEY) { loadSettings(); applySettings(); }
  });
  // coming back with the browser's Back button can revive an old copy of this page
  addEventListener('pageshow', (e) => {
    if (!e.persisted || IB.frozen) return;
    mergeFromStorage();
    loadSettings();
    applySettings();
  });

  // ---------------------------------------------------------------- history
  // Every saved change keeps the board as it was before, so Ctrl+Z can bring it back.
  let undoStack = [];
  let redoStack = [];
  let lastSnap = null;
  const SNAP_KEYS = ['notes', 'strings', 'areas'];
  const pieces = { notes: IB.historyList(), strings: IB.historyList(), areas: IB.historyList() };
  const snapshot = () => Object.fromEntries(SNAP_KEYS.map((k) => [k, pieces[k](state[k])]));
  const sameSnap = (a, b) => SNAP_KEYS.every((k) => IB.samePieces(a[k], b[k]));

  function recordHistory() {
    const s = snapshot();
    if (lastSnap !== null && !sameSnap(s, lastSnap)) {
      undoStack.push(lastSnap);
      if (undoStack.length > HISTORY_MAX) undoStack.shift();
      redoStack = [];
    }
    lastSnap = s;
  }

  function resetHistory() {
    undoStack = [];
    redoStack = [];
    lastSnap = snapshot();
  }

  /** Saves soon. record=false for in-between steps (a note still in the hand) that should not be their own undo step. */
  let batching = 0;
  function save(record = true) {
    if (batching) { if (record) batching = 2; return; }
    if (record) recordHistory();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  }
  /** Several changes that belong together become one undo step. */
  function batch(fn) {
    batching = 1;
    try { fn(); } finally {
      const record = batching === 2;
      batching = 0;
      save(record);
    }
  }
  const saveView = () => save(false);
  addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

  function busy() {
    return !!(editing || carrying || gesture || tearing || stampDragging || landing || openModal());
  }

  function restoreSnap(s) {
    const b = parseBoard(Object.fromEntries(SNAP_KEYS.map((k) => [k, IB.readPieces(s[k])])));
    state.notes = b.notes;
    state.strings = b.strings;
    state.areas = b.areas;
    lastSnap = snapshot();
    exitStringMode();
    rebuild();
    save(false);
  }

  function undo() {
    if (busy()) return;
    recordHistory();
    if (!undoStack.length) { hint('Nothing to undo.', 1200); return; }
    redoStack.push(lastSnap);
    closeMenu();
    lastSnap = undoStack.pop();
    restoreSnap(lastSnap);
    hint('Undone.', 900);
  }

  function redo() {
    if (busy()) return;
    recordHistory();
    if (!redoStack.length) { hint('Nothing to redo.', 1200); return; }
    undoStack.push(lastSnap);
    lastSnap = redoStack.pop();
    restoreSnap(lastSnap);
    hint('Redone.', 900);
  }

  function seedBoard() {
    const cx = BOARD_W / 2, cy = BOARD_H / 2 - 80;
    const mk = (text, paper, dx, dy, rot) => ({
      id: uid(), text, paper, x: cx + dx, y: cy + dy, rot, pinned: true,
      status: 'active', createdAt: Date.now(), archivedAt: null,
    });
    // side by side, so the string hangs between them and not across the text
    const a = mk('Click a paper below to catch an idea', 'yellow', -250, -190, -3);
    const b = mk('Drag to move, double-click to edit', 'white', 30, -190, 2.5);
    const c = mk('Right-click or hold a note for tags, reminders and more', 'yellow', -60, 90, 1.5);
    state.notes.push(a, b, c);
    state.strings.push(
      { id: uid(), a: a.id, b: b.id, color: 'red' },
    );
  }

  // --------------------------------------------------------------- settings
  const FONTS = ['hand', 'dyslexic', 'regular'];
  const settings = { font: 'hand', lastPaper: 'yellow', postit: 'yellow', stampArchives: true, review: true, lastReview: 0 };

  const shortcutGroup = $('#shortcut-group');
  const shortcutKeys = $('#shortcut-keys');
  const shortcutChange = $('#shortcut-change');
  const shortcutReset = $('#shortcut-reset');
  const shortcutStatus = $('#shortcut-status');
  const stampArchiveBox = $('#set-stamp-archive');
  let recordingShortcut = false;
  let statusTimer = 0;

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw || raw.length > 2000) return;
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return;
      if (FONTS.includes(d.font)) settings.font = d.font;
      if (has(PAPERS, d.lastPaper)) settings.lastPaper = d.lastPaper;
      if (POSTITS.includes(d.postit)) settings.postit = d.postit;
      if (typeof d.stampArchives === 'boolean') settings.stampArchives = d.stampArchives;
      if (typeof d.review === 'boolean') settings.review = d.review;
      if (num(d.lastReview, 0) > 0) settings.lastReview = d.lastReview;
    } catch { /* corrupt or blocked storage: keep the defaults */ }
  }

  function saveSettings() {
    if (IB.frozen) return;
    let other = {};                // the scrapbook keeps its ink colour in the same place
    try { other = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { /* start fresh */ }
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...other, ...settings })); } catch { /* ignore */ }
  }

  function applySettings() {
    applyFont();
    applyArchiveMode();
    renderSwatches();
    renderFontOptions();
    $('#set-review').checked = settings.review;
  }

  function applyFont() {
    document.documentElement.dataset.font = settings.font;
    IB.refit();
  }

  function renderFontOptions() {
    document.querySelectorAll('.font-opt').forEach((b) => {
      const on = b.dataset.font === settings.font;
      b.setAttribute('aria-checked', String(on));
      b.classList.toggle('selected', on);
    });
  }

  /** The archive box sits on the tray only when stamps leave notes on the board. */
  function applyArchiveMode() {
    archiveBox.hidden = settings.stampArchives;
    stampArchiveBox.checked = settings.stampArchives;
  }

  function prettyKey(part) {
    if (part === 'Control') return 'Ctrl';
    if (part === 'Super') return DESKTOP && DESKTOP.platform === 'darwin' ? '⌘' : 'Win';
    return part;
  }

  function showShortcut(accel, active) {
    shortcutKeys.textContent = '';
    shortcutKeys.classList.remove('recording');
    shortcutKeys.classList.toggle('inactive', active === false);
    for (const part of String(accel).split('+')) {
      const k = document.createElement('kbd');
      k.className = 'keycap';
      k.textContent = prettyKey(part);
      shortcutKeys.append(k);
    }
  }

  function shortcutMessage(text, bad = false) {
    clearTimeout(statusTimer);
    shortcutStatus.textContent = text;
    shortcutStatus.classList.toggle('bad', bad);
    if (text && !bad) statusTimer = setTimeout(() => { shortcutStatus.textContent = ''; }, 3500);
  }

  async function refreshShortcut() {
    if (!DESKTOP) return;
    shortcutGroup.hidden = false;
    try {
      const s = await DESKTOP.getSettings();
      if (!s) return;
      showShortcut(s.shortcut, s.active);
      if (typeof s.version === 'string') $('#app-version').textContent = `Version ${s.version}.`;
      if (typeof s.closeToTray === 'boolean') {
        $('#tray-group').hidden = false;
        $('#set-tray').checked = s.closeToTray;
      }
      if (typeof s.openAtLogin === 'boolean') {
        $('#login-group').hidden = false;
        $('#set-login').checked = s.openAtLogin;
      }
      if (typeof s.updateCheck === 'boolean') {
        $('#update-group').hidden = false;
        $('#set-updates').checked = s.updateCheck;
      }
      if (!s.active) shortcutMessage('Another program is using this shortcut right now. Pick a different one.', true);
    } catch { /* ignore */ }
  }

  function acceleratorKey(code) {
    let m;
    if ((m = /^Key([A-Z])$/.exec(code))) return m[1];
    if ((m = /^Digit([0-9])$/.exec(code))) return m[1];
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
    const named = { Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
    return has(named, code) ? named[code] : null;
  }

  function stopRecording(refresh = true) {
    if (!recordingShortcut) return;
    recordingShortcut = false;
    window.removeEventListener('keydown', onRecordKey, true);
    shortcutChange.textContent = 'Change';
    shortcutKeys.classList.remove('recording');
    if (refresh) refreshShortcut();
  }

  function startRecording() {
    if (!DESKTOP) return;
    if (recordingShortcut) { stopRecording(); return; }
    recordingShortcut = true;
    shortcutMessage('');
    shortcutKeys.textContent = 'Press the new shortcut…';
    shortcutKeys.classList.add('recording');
    shortcutChange.textContent = 'Cancel';
    window.addEventListener('keydown', onRecordKey, true);
  }

  function onRecordKey(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') { stopRecording(); return; }
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS'].includes(e.key)) return;  // wait for the real key
    const key = acceleratorKey(e.code);
    if (!key) { shortcutMessage('Use a letter, number, F-key, Space or an arrow key.', true); return; }
    const mods = [];
    if (e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    if (!mods.some((m) => m !== 'Shift')) {
      shortcutMessage('Include Ctrl, Alt or the Windows key so it never clashes with normal typing.', true);
      return;
    }
    stopRecording(false);
    saveShortcut(DESKTOP.setShortcut([...mods, key].join('+')));
  }

  async function saveShortcut(request) {
    try {
      const res = await request;
      if (!res) return;
      showShortcut(res.shortcut, res.active);
      if (res.ok) shortcutMessage('Saved. Try it from any program.');
      else shortcutMessage(res.error || 'That shortcut could not be used.', true);
    } catch {
      shortcutMessage('Could not change the shortcut.', true);
    }
  }

  // ------------------------------------------------------------ new versions
  const updateLink = $('#tb-update');

  /** force: the person asked, so look right away and always say what came out. */
  async function checkUpdates(force = false) {
    if (!DESKTOP || !DESKTOP.checkUpdates) return;
    const status = $('#update-status');
    if (force) status.textContent = 'Looking…';
    let res = null;
    try { res = await DESKTOP.checkUpdates(force); } catch { /* same as offline */ }
    if (res && res.ok) {
      updateLink.hidden = !res.version;
      if (res.version) {
        updateLink.href = res.url;
        updateLink.textContent = `Version ${res.version} is out`;
        updateLink.title = 'Open the download page';
      }
    }
    if (!force) return;
    if (!res || !res.ok) status.textContent = 'Could not reach GitHub. Try again later.';
    else status.textContent = res.version ? `Version ${res.version} is out. The link is in the title bar.` : 'You have the newest version.';
  }
  $('#update-now').addEventListener('click', () => checkUpdates(true));
  $('#set-updates').addEventListener('change', async (e) => {
    try { e.target.checked = await DESKTOP.setUpdateCheck(e.target.checked); } catch { return; }
    if (e.target.checked) checkUpdates(); else updateLink.hidden = true;
  });
  $('#set-login').addEventListener('change', async (e) => {
    const wanted = e.target.checked;
    let on = !wanted;
    try { on = await DESKTOP.setOpenAtLogin(wanted) === true; } catch { /* stays as it was */ }
    e.target.checked = on;
    if (on !== wanted) hint('Windows did not allow that change.', 3000);
  });

  // Only one side panel or popup is open at a time.
  function closePanels(except) {
    if (except !== 'settings') closeSettings();
    if (except !== 'archive') closeArchive();
    if (except !== 'boards') closeBoards();
    if (except !== 'search') closeSearch();
    if (except !== 'help') closeHelp();
    closeMenu();
  }

  function openSettings() {
    closePanels('settings');
    exitStringMode();
    settingsPanel.hidden = false;
    settingsBtn.setAttribute('aria-expanded', 'true');
    renderFontOptions();
    applyArchiveMode();
    $('#set-review').checked = settings.review;
    $('#damaged-row').hidden = !IB.damagedKeys().length;
    refreshShortcut();
  }

  function closeSettings() {
    stopRecording(false);
    settingsPanel.hidden = true;
    settingsBtn.setAttribute('aria-expanded', 'false');
  }

  settingsBtn.addEventListener('click', () => {
    if (carrying) return;
    if (settingsPanel.hidden) openSettings(); else closeSettings();
  });
  $('#settings-close').addEventListener('click', closeSettings);
  document.addEventListener('pointerdown', (e) => {
    if (settingsPanel.hidden) return;
    if (settingsPanel.contains(e.target) || settingsBtn.contains(e.target)) return;
    closeSettings();
  }, true);

  document.querySelectorAll('.font-opt').forEach((b) => b.addEventListener('click', () => {
    if (!FONTS.includes(b.dataset.font)) return;
    settings.font = b.dataset.font;
    saveSettings();
    applyFont();
    renderFontOptions();
  }));

  stampArchiveBox.addEventListener('change', () => {
    settings.stampArchives = stampArchiveBox.checked;
    saveSettings();
    applyArchiveMode();
  });

  shortcutChange.addEventListener('click', startRecording);
  shortcutReset.addEventListener('click', () => {
    if (!DESKTOP) return;
    stopRecording(false);
    saveShortcut(DESKTOP.resetShortcut());
  });

  // The global shortcut (desktop app) opens the editor on the paper used last.
  function quickNote() {
    if (editing || carrying || tearing || landing) return;
    closeModals();
    closePanels();
    const paper = has(PAPERS, settings.lastPaper) ? settings.lastPaper : 'yellow';
    const stack = document.querySelector(`.stack[data-paper="${paper}"]`) || postitStack;
    openEditor({ paper, fromRect: stack.getBoundingClientRect() });
  }
  if (DESKTOP) DESKTOP.onQuickNote(quickNote);

  // ------------------------------------------------------------ post-it colour
  function renderSwatches() {
    document.querySelectorAll('#swatches .swatch').forEach((b) => {
      const on = b.dataset.color === settings.postit;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    for (const c of POSTITS) postitStack.classList.toggle('paper-' + c, c === settings.postit);
    postitStack.dataset.paper = settings.postit;
    postitStack.setAttribute('aria-label', `New ${settings.postit} sticky note`);
  }

  document.querySelectorAll('#swatches .swatch').forEach((b) => b.addEventListener('click', () => {
    if (!POSTITS.includes(b.dataset.color)) return;
    settings.postit = b.dataset.color;
    saveSettings();
    renderSwatches();
  }));

  // ------------------------------------------------------------------- view
  function centerView(bx = BOARD_W / 2, by = BOARD_H / 2) {
    const v = state.view;
    v.x = innerWidth / 2 - bx * v.s;
    v.y = (innerHeight - 110) / 2 - by * v.s;
    clampView();
  }

  function clampView() {
    const v = state.view;
    const m = 160;
    const bw = BOARD_W * v.s, bh = BOARD_H * v.s;
    const vw = innerWidth, vh = innerHeight;
    v.x = bw + 2 * m < vw ? (vw - bw) / 2 : clamp(v.x, vw - bw - m, m);
    v.y = bh + 2 * m < vh ? (vh - bh) / 2 : clamp(v.y, vh - bh - m - 100, m);
  }

  function applyView() {
    const v = state.view;
    board.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
    board.classList.toggle('far', v.s < 0.5);
    const zoom = Math.round(v.s * 100) + '%';
    if (zoomLabel.textContent !== zoom) zoomLabel.textContent = zoom;
  }

  let smoothTimer = 0;
  /** While the view moves the graphics card only shifts and scales the board; it is drawn sharply again once that stops. */
  function smoothView() {
    if (!smoothTimer) { board.style.willChange = 'transform'; board.classList.add('moving'); }
    clearTimeout(smoothTimer);
    smoothTimer = setTimeout(() => { smoothTimer = 0; board.style.willChange = ''; board.classList.remove('moving'); }, 180);
  }

  function zoomAt(cx, cy, factor) {
    smoothView();
    const v = state.view;
    const ns = clamp(v.s * factor, MIN_ZOOM, MAX_ZOOM);
    const k = ns / v.s;
    v.x = cx - (cx - v.x) * k;
    v.y = cy - (cy - v.y) * k;
    v.s = ns;
    clampView();
    applyView();
    followPointer();
    saveView();
  }

  // ------------------------------------------------------------------ notes
  function sizeClass(text) {
    const l = text.length;
    if (l <= 28) return 'sz-1';
    if (l <= 56) return 'sz-2';
    if (l <= 88) return 'sz-3';
    return 'sz-4';
  }

  function makePin() {
    const img = document.createElement('img');
    img.className = 'pin';
    img.src = '/assets/pin-shadow.webp';
    img.alt = '';
    img.draggable = false;
    return img;
  }

  /** SVG path for one stroke; also used for canvas drawing through Path2D. */
  function strokePath(p) {
    if (p.length <= 2) return `M${p[0]} ${p[1]} l0.5 0`;
    let d = `M${p[0]} ${p[1]}`;
    if (p.length === 4) return d + ` L${p[2]} ${p[3]}`;
    for (let i = 2; i < p.length - 2; i += 2) {
      const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
      d += ` Q${p[i]} ${p[i + 1]} ${mx} ${my}`;
    }
    return d + ` L${p[p.length - 2]} ${p[p.length - 1]}`;
  }

  function makeDrawingSvg(draw, paper) {
    const p = PAPERS[paper];
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'note-draw');
    svg.setAttribute('viewBox', `0 0 ${p.w * DRAW_UNIT} ${p.h * DRAW_UNIT}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    for (const s of draw) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', strokePath(s));
      svg.append(path);
    }
    return svg;
  }

  function makeInk(kind, fresh) {
    const ink = document.createElement('div');
    ink.className = 'ink ' + kind + (fresh ? ' fresh' : '');
    ink.textContent = STAMPS[kind];
    return ink;
  }

  function createNoteEl(n) {
    const el = document.createElement('div');
    el.className = 'note';
    el.dataset.id = n.id;
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    if (n.paper === 'image') {
      const img = document.createElement('img');
      img.className = 'note-img';
      img.alt = '';
      img.draggable = false;
      el.append(img);
    } else {
      const t = document.createElement('div');
      t.className = 'note-text';
      el.append(t);
    }
    noteEls.set(n.id, el);
    notesLayer.append(el);
    updateNoteEl(n);
    return el;
  }

  function updateNoteEl(n, freshInk = false) {
    const el = noteEls.get(n.id);
    if (!el) return;
    const s = sizeOf(n);
    const py = pinYOf(n);
    for (const c of [...el.classList]) if (c.startsWith('paper-')) el.classList.remove(c);
    el.classList.add('paper-' + n.paper);
    el.classList.toggle('pinned', n.pinned);
    el.classList.toggle('loose', !n.pinned);
    el.classList.toggle('picked', picked.has(n.id));
    el.setAttribute('aria-label', describeNote(n));
    el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
    el.style.width = s.w + 'px';
    el.style.height = s.h + 'px';
    el.style.transformOrigin = `${s.w / 2}px ${py}px`;
    el.style.setProperty('--rot', n.rot + 'deg');
    el.style.setProperty('--pin-top', (py - 42) + 'px');

    if (n.paper === 'image') {
      const img = el.querySelector('.note-img');
      showImage(img, n.img);
    } else {
      const t = el.querySelector('.note-text');
      t.textContent = n.text;
      t.className = 'note-text ' + sizeClass(n.text);
      const fits = n.paper + ' ' + n.text;
      if (el._fits !== fits) { el._fits = fits; IB.fitText(t); }
      if (el._draw !== n.draw) {
        el.querySelector('.note-draw')?.remove();
        if (n.draw) t.after(makeDrawingSvg(n.draw, n.paper));
        el._draw = n.draw;
      }
    }

    const badges = badgeList(n);
    const key = JSON.stringify(badges);
    if (el._badges !== key) {
      el._badges = key;
      el.querySelector('.badges')?.remove();
      if (badges.length) el.append(makeBadges(badges));
    }

    const ink = el.querySelector('.ink');
    const want = n.status === 'active' ? n.stamp : null;
    if (ink && (!want || !ink.classList.contains(want) || freshInk)) ink.remove();
    if (want && (!el.querySelector('.ink'))) {
      const pin = el.querySelector('.pin');
      const fresh = makeInk(want, freshInk);
      if (pin) pin.before(fresh); else el.append(fresh);
    }

    const pin = el.querySelector('.pin:not(.pop)');
    if (n.pinned && !pin) el.append(makePin());
    if (!n.pinned && pin) pin.remove();
  }

  function noteTitle(n) {
    return n.text || (n.paper === 'image' ? 'Picture' : 'Drawing');
  }

  function badgeList(n) {
    const out = (n.tags || []).map((t) => ['tag', '#' + t]);
    if (n.checks) out.push(['more', `✓ ${n.checks.filter((c) => c.done).length}/${n.checks.length}`]);
    else if (n.details) out.push(['more', '≡ more']);
    if (n.remindAt) out.push([n.remindAt <= Date.now() ? 'due' : 'when', (n.remindAt <= Date.now() ? 'look again' : fmtDate(n.remindAt))]);
    return out;
  }

  function makeBadges(list) {
    const box = document.createElement('div');
    box.className = 'badges';
    for (const [kind, text] of list) {
      const b = document.createElement('span');
      b.className = 'badge ' + kind;
      b.textContent = text;
      box.append(b);
    }
    return box;
  }

  function describeNote(n) {
    let t = noteTitle(n);
    if (n.stamp) t += ', stamped ' + STAMPS[n.stamp].toLowerCase();
    for (const [, b] of badgeList(n)) t += ', ' + b;
    return t;
  }

  function moveNote(n, x, y) {
    const s = sizeOf(n);
    n.x = clamp(x, 0, BOARD_W - s.w);
    n.y = clamp(y, 0, BOARD_H - s.h);
    const el = noteEls.get(n.id);
    if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
    wakeRopes();
  }

  function bringToFront(n) {
    const i = state.notes.indexOf(n);
    if (i >= 0 && i !== state.notes.length - 1) {
      state.notes.splice(i, 1);
      state.notes.push(n);
    }
    const el = noteEls.get(n.id);
    if (el && el !== notesLayer.lastElementChild) notesLayer.append(el);
  }

  function pinNote(n) {
    n.pinned = true;
    const el = noteEls.get(n.id);
    el.classList.remove('dragging', 'carried', 'over-trash');
    updateNoteEl(n);
    const pin = el.querySelector('.pin:not(.pop)');
    restart(pin, 'drop');
    pin.addEventListener('animationend', () => pin.classList.remove('drop'), { once: true });
    restart(el, 'thump');
    const stop = (e) => { if (e.target === el) { el.classList.remove('thump'); el.removeEventListener('animationend', stop); } };
    el.addEventListener('animationend', stop);
    save();
  }

  /** Takes the pin out while a note is being dragged. Dropping it pins it again. */
  function unpinNote(n) {
    if (!n.pinned) return;
    n.pinned = false;
    const el = noteEls.get(n.id);
    const pin = el.querySelector('.pin');
    if (pin) {
      pin.classList.remove('drop');
      pin.classList.add('pop');
      pin.addEventListener('animationend', () => pin.remove(), { once: true });
    }
    updateNoteEl(n);
  }

  function removeNote(n) {
    state.notes = state.notes.filter((x) => x !== n);
    for (const s of state.strings.filter((s) => s.a === n.id || s.b === n.id)) removeRope(s.id);
    state.strings = state.strings.filter((s) => s.a !== n.id && s.b !== n.id);
    noteEls.delete(n.id);
    if (picked.delete(n.id)) updateMultiBar();
  }

  function trashNote(n) {
    const el = noteEls.get(n.id);
    removeNote(n);
    trash.classList.remove('hot');
    restart(trash, 'gulp');
    if (el) {
      el.classList.remove('dragging', 'carried', 'over-trash');
      el.classList.add('trashed');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }
    hint('Thrown away. Undo brings it back.', 1800);
    updateCounters();
    save();
  }

  /** Dropped over the tray (but not the trash): lift it back onto the visible board. */
  function liftAboveTray(n) {
    const trayTop = tray.getBoundingClientRect().top;
    const s = sizeOf(n);
    const maxY = toBoard(0, trayTop - 16).y - s.h * 1.05;
    if (n.y > maxY) moveNote(n, n.x, maxY);
  }

  const overTrash = (x, y) => inRect(x, y, trash.getBoundingClientRect(), 14);
  const overBox = (x, y) => !archiveBox.hidden && inRect(x, y, archiveBox.getBoundingClientRect(), 14);

  function markDropTargets(x, y, el) {
    const t = overTrash(x, y), b = overBox(x, y);
    trash.classList.toggle('hot', t);
    archiveBox.classList.toggle('hot', b);
    if (el) el.classList.toggle('over-trash', t);
  }

  function clearDropTargets() {
    trash.classList.remove('hot');
    archiveBox.classList.remove('hot');
  }

  /** Drops several selected notes at once. */
  function dropGroup(notes, cx, cy) {
    clearDropTargets();
    batch(() => {
      if (overTrash(cx, cy)) { notes.forEach(trashNote); hint(`${notes.length} notes thrown away. Undo brings them back.`, 2200); return; }
      if (overBox(cx, cy)) {
        const ready = notes.filter((n) => n.stamp);
        ready.forEach(archiveIntoBox);
        if (ready.length < notes.length) hint('Only stamped notes go in the archive box.', 2600);
        notes = notes.filter((n) => n.status === 'active');
      }
      if (inRect(cx, cy, tray.getBoundingClientRect())) notes.forEach(liftAboveTray);
      notes.forEach(pinNote);
    });
  }

  function dropNote(n, cx, cy) {
    clearDropTargets();
    if (overTrash(cx, cy)) { trashNote(n); return; }
    if (overBox(cx, cy)) {
      if (n.stamp) { archiveIntoBox(n); return; }
      hint('Stamp it first (dismissed or followed up), then drop it in the archive box.', 3200);
      liftAboveTray(n);
    } else if (inRect(cx, cy, tray.getBoundingClientRect())) {
      liftAboveTray(n);
    }
    pinNote(n);
  }

  // ---------------------------------------------------------------- strings
  class Rope {
    constructor(id, color, a, b, segments, label = '') {
      this.id = id;
      this.label = '';
      this.color = color;
      this.n = segments;
      this.pts = [];
      this.freeEnd = false;
      this.calm = 0;               // frames without movement
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        this.pts.push({ x, y, px: x, py: y });
      }
      this.makeEls();
      this.setLabel(label);
    }

    setLabel(text) {
      this.label = text;
      if (this.tag) { this.tag.remove(); this.tag = null; }
      if (!text) return;
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'string-label');
      const rect = document.createElementNS(SVG_NS, 'rect');
      const t = document.createElementNS(SVG_NS, 'text');
      t.textContent = text;
      g.append(rect, t);
      gLabels.append(g);
      const w = Math.max(24, t.getComputedTextLength()) + 18;
      for (const [k, v] of [['x', -w / 2], ['y', -13], ['width', w], ['height', 26], ['rx', 2]]) rect.setAttribute(k, v);
      this.tag = g;
      this.placeTag();
    }

    placeTag() {
      const m = this.pts[Math.round(this.n / 2)];
      this.tag.setAttribute('transform', `translate(${m.x.toFixed(1)} ${m.y.toFixed(1)})`);
    }

    makeEls() {
      const mk = (cls, parent) => {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('class', cls);
        parent.append(p);
        return p;
      };
      this.shadow = document.createElementNS(SVG_NS, 'g');       // two lines, wide and narrow, look like a soft edge
      this.shadow.setAttribute('transform', 'translate(5 9)');
      gShadows.append(this.shadow);
      this.shades = [mk('string-shadow wide', this.shadow), mk('string-shadow', this.shadow)];
      this.line = mk('string-line', gLines);
      this.line.setAttribute('stroke', COLORS[this.color]);
      this.twist = mk('string-twist', gLines);
      this.knots = [0, 1].map(() => {
        const c = document.createElementNS(SVG_NS, 'circle');
        c.setAttribute('class', 'string-knot');
        c.setAttribute('r', '4');
        c.setAttribute('fill', COLORS[this.color]);
        gLines.append(c);
        return c;
      });
      if (this.id !== 'temp') {
        this.hit = mk('string-hit', gHits);
        this.hit.dataset.id = this.id;
        const title = document.createElementNS(SVG_NS, 'title');
        title.textContent = 'Double-click to cut, right-click to label';
        this.hit.append(title);
        this.hit.addEventListener('pointerenter', () => this.line.classList.add('hover'));
        this.hit.addEventListener('pointerleave', () => this.line.classList.remove('hover'));
      }
    }

    step(a, b, damping = DAMPING) {
      const pts = this.pts, n = this.n;
      const last = this.freeEnd ? n + 1 : n;
      let motion = 0;
      for (let i = 1; i < last; i++) {
        const p = pts[i];
        const vx = (p.x - p.px) * damping;
        const vy = (p.y - p.py) * damping;
        p.px = p.x; p.py = p.y;
        p.x += vx;
        p.y += vy + GRAVITY;
        motion += Math.abs(vx) + Math.abs(vy);
      }
      const ends = [[pts[0], a], [pts[n], b]];
      for (const [p, target] of ends) {
        if (!target) continue;
        motion += Math.abs(p.x - target.x) + Math.abs(p.y - target.y);
        p.x = p.px = target.x;
        p.y = p.py = target.y;
      }
      const span = b ? Math.hypot(b.x - a.x, b.y - a.y) : this.restSpan;
      if (b) this.restSpan = span;
      const seg = (span * SLACK + 14) / n;
      for (let k = 0; k < ITERATIONS; k++) {
        for (let i = 0; i < n; i++) {
          const p = pts[i], q = pts[i + 1];
          const dx = q.x - p.x, dy = q.y - p.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1e-4;     // much faster than Math.hypot
          if (d <= seg) continue;                 // string is slack: no push, only pull
          const wp = i === 0 ? 0 : 1;
          const wq = i + 1 === n && !this.freeEnd ? 0 : 1;
          const tot = wp + wq;
          if (!tot) continue;
          const c = (d - seg) / d / tot;
          p.x += dx * c * wp; p.y += dy * c * wp;
          q.x -= dx * c * wq; q.y -= dy * c * wq;
        }
      }
      return motion / (n + 1);
    }

    /** Lets it hang still at once, so opening a board does not show every string falling. */
    settle(a, b) {
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      const sag = Math.sqrt(3 / 8 * (span * (SLACK - 1) + 14) * Math.max(Math.abs(b.x - a.x), span * 0.15));
      this.pts.forEach((p, i) => {
        const t = i / this.n;
        p.y += 4 * sag * t * (1 - t);
        p.py = p.y;
      });
      for (let i = 0, still = 0; i < 600 && still < 5; i++) {
        this.step(a, b, 0.9);
        let moved = 0;
        for (const p of this.pts) moved += Math.abs(p.x - p.px) + Math.abs(p.y - p.py);
        still = moved / (this.n + 1) > REST ? 0 : still + 1;
      }
      this.calm = CALM_FRAMES;
    }

    /** Resting, with both ends still where they should be. */
    resting(a, b) {
      if (this.calm < CALM_FRAMES) return false;
      const p = this.pts[0], q = this.pts[this.n];
      return p.x === a.x && p.y === a.y && q.x === b.x && q.y === b.y;
    }

    pathData() {
      const pts = this.pts;
      let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        d += ` Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
      }
      const end = pts[pts.length - 1];
      return d + ` L${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
    }

    draw() {
      const d = this.pathData();
      if (d === this.drawn) return;
      this.drawn = d;
      const pts = this.pts, end = pts[pts.length - 1];
      for (const s of this.shades) s.setAttribute('d', d);
      this.line.setAttribute('d', d);
      this.twist.setAttribute('d', d);
      if (this.hit) this.hit.setAttribute('d', d);
      const [k0, k1] = this.knots;
      k0.setAttribute('cx', pts[0].x.toFixed(1)); k0.setAttribute('cy', pts[0].y.toFixed(1));
      k1.setAttribute('cx', end.x.toFixed(1)); k1.setAttribute('cy', end.y.toFixed(1));
      k1.style.display = this.freeEnd ? 'none' : '';
      if (this.tag) this.placeTag();
    }

    remove() {
      this.shadow.remove(); this.line.remove(); this.twist.remove();
      this.knots.forEach((k) => k.remove());
      if (this.hit) this.hit.remove();
      if (this.tag) this.tag.remove();
    }
  }

  function segmentsFor(a, b) {
    return clamp(Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 28), 8, 32);
  }

  function ropeEnds(s) {
    const a = getNote(s.a), b = getNote(s.b);
    if (!a || !b || a.status !== 'active' || b.status !== 'active') return null;
    return [pinPoint(a), pinPoint(b)];
  }

  /** Puts a string on the board. It keeps its two notes at hand: looking them up for every frame is slow. */
  function hang(r, s) {
    r.notes = [getNote(s.a), getNote(s.b)];
    ropes.set(s.id, r);
  }

  /** before: the strings of a board that is being drawn again. The ones that did not move keep their shape. */
  function ensureRope(s, before) {
    if (ropes.has(s.id)) return;
    const ends = ropeEnds(s);
    if (!ends) return;
    const r = new Rope(s.id, s.color, ends[0], ends[1], segmentsFor(ends[0], ends[1]), s.label);
    const old = before && before.get(s.id);
    if (old && old.resting(ends[0], ends[1])) { r.pts = old.pts; r.n = old.n; r.calm = old.calm; }
    else r.settle(ends[0], ends[1]);
    r.draw();
    hang(r, s);
  }

  function removeRope(id) {
    const r = ropes.get(id);
    if (r) { r.remove(); ropes.delete(id); }
  }

  function syncRopes(before) {
    for (const s of state.strings) {
      if (ropeEnds(s)) ensureRope(s, before);
      else removeRope(s.id);
    }
    wakeRopes();
  }

  function addString(fromId, toId, color) {
    if (fromId === toId) return false;
    const key = pairKey(fromId, toId);
    if (state.strings.some((s) => pairKey(s.a, s.b) === key)) { hint('Those two are already connected.'); return false; }
    if (state.strings.length >= MAX_STRINGS) { hint('That is a lot of string. Cut some first.'); return false; }
    const s = { id: uid(), a: fromId, b: toId, color };
    state.strings.push(s);
    const ends = ropeEnds(s);
    const r = new Rope(s.id, color, ends[0], ends[1], tempRope ? tempRope.n : segmentsFor(ends[0], ends[1]));
    if (tempRope && tempRope.n === r.n) {
      // keep the motion of the string that was in the user's hand
      r.pts = tempRope.pts.map((p) => ({ ...p }));
    }
    hang(r, s);
    wakeRopes();
    save();
    return true;
  }

  function cutString(id) {
    state.strings = state.strings.filter((s) => s.id !== id);
    const r = ropes.get(id);
    ropes.delete(id);
    if (r) {
      // let the cut end fall, then fade it out
      r.freeEnd = true;
      r.setLabel('');
      if (r.hit) { r.hit.remove(); r.hit = null; }
      falling.add(r);
      setTimeout(() => {
        if (!falling.has(r)) return;
        falling.delete(r);
        r.line.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250 });
        r.shadow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250 });
        setTimeout(() => r.remove(), 240);
      }, 650);
      wakeRopes();
    }
    save();
  }

  const falling = new Set();
  let rafId = 0;
  let lastT = 0;

  function wakeRopes() {
    board.classList.toggle('many-strings', ropes.size > MANY_STRINGS);
    if (!rafId) { lastT = performance.now(); rafId = requestAnimationFrame(tick); }
  }

  function tick(t) {
    rafId = 0;
    const steps = clamp(Math.round((t - lastT) / 16.7), 1, 3);
    lastT = t;
    let moving = falling.size > 0 || !!tempRope;
    for (const r of ropes.values()) {
      const [na, nb] = r.notes;
      if (na.status !== 'active' || nb.status !== 'active') continue;
      const a = pinPoint(na), b = pinPoint(nb);
      if (r.resting(a, b)) continue;             // a string at rest costs nothing until one of its notes moves
      let motion = 0;
      for (let k = 0; k < steps; k++) motion = Math.max(motion, r.step(a, b));
      r.calm = motion > REST ? 0 : r.calm + 1;
      r.draw();
      moving = true;
    }
    for (const r of falling) {
      for (let k = 0; k < steps; k++) r.step(r.pts[0], null);
      r.draw();
    }
    if (tempRope) {
      const from = getNote(stringMode.from);
      if (from) for (let k = 0; k < steps; k++) tempRope.step(pinPoint(from), toBoard(pointer.x, pointer.y));
      tempRope.draw();
    }
    if (moving) rafId = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------ string mode
  const spools = [...document.querySelectorAll('.spool')];

  function enterStringMode(color) {
    exitStringMode();
    setAreaMode(false);
    clearPicked();
    stringMode = { color, from: null };
    document.body.classList.add('string-mode');
    spools.forEach((s) => s.classList.toggle('active', s.dataset.color === color));
    hint('Click a note to tie the string on. Esc to stop.', 0);
  }

  function exitStringMode() {
    if (tempRope) { tempRope.remove(); tempRope = null; }
    if (!stringMode) return;
    stringMode = null;
    document.body.classList.remove('string-mode');
    spools.forEach((s) => s.classList.remove('active'));
    hint('');
  }

  function stringClick(noteId) {
    const n = getNote(noteId);
    if (!n) return;
    if (!stringMode.from) {
      stringMode.from = n.id;
      const a = pinPoint(n);
      const b = toBoard(pointer.x, pointer.y);
      tempRope = new Rope('temp', stringMode.color, a, b, 22);
      hint('Now click the note to connect it to.', 0);
      wakeRopes();
    } else if (n.id !== stringMode.from) {
      const ok = addString(stringMode.from, n.id, stringMode.color);
      if (tempRope) { tempRope.remove(); tempRope = null; }
      stringMode.from = null;
      hint(ok ? 'Connected. Click another note, or Esc to stop.' : 'Click a note to tie the string on.', ok ? 2200 : 0);
    }
  }

  spools.forEach((sp) => sp.addEventListener('click', () => {
    if (carrying) return;
    if (stringMode && stringMode.color === sp.dataset.color) exitStringMode();
    else enterStringMode(sp.dataset.color);
  }));

  // ------------------------------------------------------------- editor
  let drawMode = false;
  let edStrokes = [];          // strokes of the note being written, in drawing units
  let curStroke = null;
  const edCtx = editorCanvas.getContext('2d');

  function edPoints() { return edStrokes.reduce((a, s) => a + s.length / 2, 0); }

  function sizeEditorCanvas() {
    const dpr = Math.min(devicePixelRatio || 1, 3);
    const w = editor.offsetWidth, h = editor.offsetHeight;
    editorCanvas.width = Math.max(1, Math.round(w * dpr));
    editorCanvas.height = Math.max(1, Math.round(h * dpr));
    redrawEditorCanvas();
  }

  let edDone = null;           // picture of the finished lines, so only the line being drawn is drawn again

  function redrawEditorCanvas() {
    if (!editing) return;
    const p = PAPERS[editing.paper];
    edCtx.setTransform(1, 0, 0, 1, 0, 0);
    edCtx.clearRect(0, 0, editorCanvas.width, editorCanvas.height);
    edCtx.setTransform(editorCanvas.width / (p.w * DRAW_UNIT), 0, 0, editorCanvas.height / (p.h * DRAW_UNIT), 0, 0);
    edCtx.lineCap = 'round';
    edCtx.lineJoin = 'round';
    edCtx.lineWidth = DRAW_W;
    edCtx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#2a2118';
    for (const s of edStrokes) if (s !== curStroke) edCtx.stroke(new Path2D(strokePath(s)));
    if (!curStroke) return;
    edDone = mkCanvas(editorCanvas.width, editorCanvas.height);
    edDone.getContext('2d').drawImage(editorCanvas, 0, 0);
    drawCurStroke();
  }

  /** Follows the pencil: the finished lines come from edDone. */
  function drawCurStroke() {
    if (!edDone) { redrawEditorCanvas(); return; }
    edCtx.save();
    edCtx.setTransform(1, 0, 0, 1, 0, 0);
    edCtx.globalCompositeOperation = 'copy';
    edCtx.drawImage(edDone, 0, 0);
    edCtx.restore();
    edCtx.stroke(new Path2D(strokePath(curStroke)));
  }

  function setDrawMode(on) {
    drawMode = on;
    editor.classList.toggle('drawing', on);
    pencilBtn.setAttribute('aria-pressed', String(on));
    pencilBtn.title = on ? 'Back to writing' : 'Draw on the note';
    clearDrawBtn.hidden = !on;
    $('#editor-help').textContent = on
      ? 'Ctrl+Z takes back a line, Enter when you are done'
      : 'Enter when you are done, Esc to put it away';
    if (on) editorText.blur(); else editorText.focus();
  }

  function edPoint(e) {
    const r = editorCanvas.getBoundingClientRect();
    const p = PAPERS[editing.paper];
    return [
      clamp(Math.round((e.clientX - r.left) / r.width * p.w * DRAW_UNIT), 0, p.w * DRAW_UNIT),
      clamp(Math.round((e.clientY - r.top) / r.height * p.h * DRAW_UNIT), 0, p.h * DRAW_UNIT),
    ];
  }

  editorCanvas.addEventListener('pointerdown', (e) => {
    if (!drawMode || !editing) return;
    e.preventDefault();
    if (edStrokes.length >= MAX_STROKES || edPoints() >= MAX_DRAW_POINTS) { hint('This note is full. Clear some drawing first.', 2200); return; }
    editorCanvas.setPointerCapture(e.pointerId);
    curStroke = edPoint(e);
    edStrokes.push(curStroke);
    redrawEditorCanvas();
  });
  editorCanvas.addEventListener('pointermove', (e) => {
    if (!curStroke) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    let left = MAX_DRAW_POINTS - edPoints();
    for (const ev of evs.length ? evs : [e]) {
      if (left <= 0) break;
      const [x, y] = edPoint(ev);
      const lx = curStroke[curStroke.length - 2], ly = curStroke[curStroke.length - 1];
      if (Math.hypot(x - lx, y - ly) >= 6) { curStroke.push(x, y); left--; }
    }
    drawCurStroke();
  });
  const endStroke = () => { curStroke = null; edDone = null; };
  editorCanvas.addEventListener('pointerup', endStroke);
  editorCanvas.addEventListener('pointercancel', endStroke);

  pencilBtn.addEventListener('click', () => { if (editing) setDrawMode(!drawMode); });
  clearDrawBtn.addEventListener('click', () => { edStrokes = []; redrawEditorCanvas(); });

  // a new note that was cancelled with Esc is kept for next time
  function readDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY));
      if (!d || !has(PAPERS, d.paper)) return null;
      const out = { paper: d.paper, text: typeof d.text === 'string' ? d.text.slice(0, MAX_TEXT) : '', draw: cleanDraw(d.draw, d.paper) };
      return out.text || out.draw ? out : null;
    } catch { return null; }
  }
  function writeDraft(d) {
    try {
      if (d && (d.text.trim() || d.draw)) localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
      else localStorage.removeItem(DRAFT_KEY);
    } catch { /* the draft is only a convenience */ }
  }

  function cancelEditor() {
    if (!editing) return;
    if (editing.mode === 'new') {
      const d = { paper: editing.paper, text: editorText.value, draw: cleanDraw(edStrokes, editing.paper) };
      writeDraft(d);
      if (d.text.trim() || d.draw) hint('Kept for later. Open a new note to carry on.', 2200);
    }
    closeEditor();
  }

  function openEditor({ paper, text = '', noteId = null, fromRect = null, draw = null }) {
    exitStringMode();
    setAreaMode(false);
    const draft = noteId ? null : readDraft();
    if (draft) {
      text = draft.text;
      if (draft.draw) { draw = draft.draw; paper = draft.paper; }    // a drawing only fits its own paper
      hint('Carrying on with your unfinished note.', 2200);
    }
    closePanels();
    if (!noteId) { settings.lastPaper = paper; saveSettings(); }
    editing = { mode: noteId ? 'edit' : 'new', paper, noteId };
    editor.className = 'paper-' + paper;
    editorText.value = text;
    edStrokes = draw ? draw.map((s) => s.slice()) : [];
    curStroke = null;
    backdrop.hidden = false;
    sizeEditorCanvas();
    setDrawMode(false);
    updateEditorCount();
    const to = editor.getBoundingClientRect();
    if (fromRect && to.width) {
      const dx = fromRect.left + fromRect.width / 2 - (to.left + to.width / 2);
      const dy = fromRect.top + fromRect.height / 2 - (to.top + to.height / 2);
      const sc = fromRect.width / to.width;
      editor.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${sc}) rotate(-6deg)`, opacity: 0.7 }, { transform: 'none', opacity: 1 }],
        { duration: 300, easing: 'cubic-bezier(.2,.9,.25,1.05)' },
      );
    }
    backdrop.animate([{ backgroundColor: 'rgba(20,12,4,0)' }, { backgroundColor: 'rgba(20,12,4,.5)' }], { duration: 250 });
    editorText.focus();
    editorText.setSelectionRange(editorText.value.length, editorText.value.length);
  }

  function closeEditor() {
    backdrop.hidden = true;
    editing = null;
    drawMode = false;
    curStroke = null;
    edDone = null;
    editorCanvas.width = editorCanvas.height = 1;      // gives its memory back
    editorText.blur();
  }

  function updateEditorCount() {
    const left = MAX_TEXT - editorText.value.length;
    editorCount.textContent = left <= 40 ? String(left) : '';
    editorCount.classList.toggle('low', left <= 10);
    IB.fitText(editorText);
  }

  function finishEditor() {
    if (!editing) return;
    const ed = editing;
    const text = cleanText(editorText.value);
    const draw = cleanDraw(edStrokes, ed.paper);
    if (!text && !draw) { if (ed.mode === 'new') writeDraft(null); closeEditor(); return; }

    if (ed.mode === 'edit') {
      const n = getNote(ed.noteId);
      closeEditor();
      if (n) {
        n.text = text;
        if (draw) n.draw = draw; else delete n.draw;
        updateNoteEl(n);
        if (!n.pinned) pinNote(n); else save();
      }
      return;
    }

    if (state.notes.length >= MAX_NOTES) { hint('The board is full. Archive or trash a few notes first.'); cancelEditor(); return; }
    writeDraft(null);

    // shrink the paper down to the cursor, then the note follows the cursor
    const p = PAPERS[ed.paper];
    const r = editor.getBoundingClientRect();
    const target = { x: pointer.x, y: pointer.y };
    const sc = (p.w * state.view.s) / r.width;
    const grab = Math.min(40, p.h / 2);
    const dx = target.x - (r.left + r.width / 2);
    const dy = target.y + (p.h / 2 - grab) * state.view.s - (r.top + r.height / 2);
    const anim = editor.animate(
      [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${sc})` }],
      { duration: 230, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' },
    );
    editing = null;
    drawMode = false;
    landing = true;
    anim.onfinish = () => {
      landing = false;
      anim.cancel();
      backdrop.hidden = true;
      editorCanvas.width = editorCanvas.height = 1;
      const n = {
        id: uid(), text, paper: ed.paper, x: 0, y: 0,
        rot: Math.round((Math.random() * 8 - 4) * 10) / 10,
        pinned: false, status: 'active', createdAt: Date.now(), archivedAt: null,
      };
      if (draw) n.draw = draw;
      state.notes.push(n);
      const el = createNoteEl(n);
      el.classList.add('carried');
      carrying = n;
      followPointer();
      hint('Click anywhere to pin it.', 0);
      save(false);
    };
  }

  editorText.addEventListener('input', () => {
    if (/[\r\n]/.test(editorText.value)) editorText.value = editorText.value.replace(/[\r\n]+/g, ' ');
    updateEditorCount();
  });
  editorText.addEventListener('keydown', (e) => {
    if (IB.composing(e)) return;
    if (e.key === 'Enter') { e.preventDefault(); finishEditor(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEditor(); }
  });
  // the paper is bigger than the text box: a click on its edge must not take the cursor away
  editor.addEventListener('pointerdown', (e) => {
    if (!editing || drawMode || e.target !== editor) return;
    e.preventDefault();
    editorText.focus();
  });
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop || e.target.id === 'editor-row') finishEditor();
  });
  addEventListener('resize', () => { if (editing) sizeEditorCanvas(); });

  document.querySelectorAll('.stack').forEach((st) => st.addEventListener('click', () => {
    if (carrying || editing || tearing || landing) return;
    const paper = st.dataset.paper;
    if (!has(PAPERS, paper)) return;
    openEditor({ paper, fromRect: st.getBoundingClientRect() });
  }));

  // ---------------------------------------------------------------- carry
  function followPointer() {
    if (carrying) {
      const s = sizeOf(carrying);
      const b = toBoard(pointer.x, pointer.y);
      markDropTargets(pointer.x, pointer.y, null);          // first: it measures, and moving a note makes that slow
      moveNote(carrying, b.x - s.w / 2, b.y - Math.min(40, s.h / 2));
    } else if (gesture && gesture.type === 'note' && gesture.moved) {
      const b = toBoard(pointer.x, pointer.y);
      const x = b.x - gesture.offX, y = b.y - gesture.offY;
      for (const g of gesture.group) moveNote(g.note, x + g.dx, y + g.dy);
    }
  }

  function dropCarried() {
    const n = carrying;
    carrying = null;
    hint('');
    dropNote(n, pointer.x, pointer.y);
  }

  /** Picks a picture up so it can be resized with + and − before pinning. */
  function pickUp(n) {
    exitStringMode();
    unpinNote(n);
    bringToFront(n);
    const el = noteEls.get(n.id);
    el.classList.add('carried');
    carrying = n;
    followPointer();
    hint('Press + or − to resize. Click to pin it.', 0);
  }

  // -------------------------------------------------------------- double tap
  let lastTap = { key: null, t: 0, x: 0, y: 0 };
  function isDoubleTap(key, x, y) {
    const now = performance.now();
    const dbl = lastTap.key === key && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 20;
    lastTap = dbl ? { key: null, t: 0, x: 0, y: 0 } : { key, t: now, x, y };
    return dbl;
  }

  // ------------------------------------------------------------- pointer
  // a click while carrying a note drops it, wherever the click is
  let swallowClick = false;
  addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  addEventListener('pointerdown', (e) => {
    if (!carrying) return;
    e.preventDefault();
    e.stopPropagation();
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 400);
    pointer.x = e.clientX; pointer.y = e.clientY;
    followPointer();
    dropCarried();
  }, true);

  notesLayer.addEventListener('pointerover', (e) => {
    const el = e.target.closest && e.target.closest('.note');
    hoverId = el ? el.dataset.id : null;
  });
  notesLayer.addEventListener('pointerleave', () => { hoverId = null; });

  viewport.addEventListener('pointerdown', (e) => {
    if (editing || tearing) return;
    pointer.x = e.clientX; pointer.y = e.clientY;

    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) { startPinch(); return; }
      if (touches.size > 2) return;
    }
    if (e.pointerType === 'mouse' && e.button === 1) { startPan(e); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (areaMode) { startArea(e); return; }

    const hitEl = e.target.closest && e.target.closest('.string-hit');
    if (hitEl) {
      if (isDoubleTap('string:' + hitEl.dataset.id, e.clientX, e.clientY)) cutString(hitEl.dataset.id);
      else hint('Double-click a string to cut it. Right-click or hold it to label it.', 2000);
      if (e.pointerType === 'touch') longPress(e, () => openStringMenu(hitEl.dataset.id, e.clientX, e.clientY));
      return;
    }

    const areaEl = e.target.closest && e.target.closest('.area');
    if (areaEl) { grabArea(e, areaEl); return; }

    const noteEl = e.target.closest && e.target.closest('.note');
    const n = noteEl ? getNote(noteEl.dataset.id) : null;

    if (stringMode && n) { stringClick(n.id); return; }

    if (n) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { togglePicked(n); return; }
      const b = toBoard(e.clientX, e.clientY);
      gesture = {
        type: 'note', note: n, moved: false, sx: e.clientX, sy: e.clientY, touch: e.pointerType === 'touch',
        offX: b.x - n.x, offY: b.y - n.y, id: e.pointerId, back: !!e.target.closest('.badge.more'),
        group: [{ note: n, dx: 0, dy: 0 }],
      };
      viewport.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') longPress(e, () => { gesture = null; openNoteMenu(n, e.clientX, e.clientY); });
      return;
    }
    if (e.shiftKey) { startMarquee(e); return; }
    startPan(e);
  });

  let pressTimer = 0;
  function longPress(e, fn) {
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (touches.size > 1 || (gesture && gesture.moved) || editing) return;
      if (Math.hypot(pointer.x - e.clientX, pointer.y - e.clientY) < 12) { lastTap = { key: null, t: 0, x: 0, y: 0 }; fn(); }
    }, LONG_PRESS_MS);
  }

  function startPan(e) {
    gesture = {
      type: 'pan', moved: false, sx: e.clientX, sy: e.clientY,
      vx: state.view.x, vy: state.view.y, id: e.pointerId,
    };
    viewport.setPointerCapture(e.pointerId);
  }

  function startPinch() {
    const [a, b] = [...touches.values()];
    clearTimeout(pressTimer);
    if (gesture && gesture.type === 'note' && gesture.moved) batch(() => gesture.group.forEach((g) => pinNote(g.note)));
    if (gesture && gesture.type.startsWith('area')) endArea(gesture, true);
    viewport.classList.remove('panning');
    gesture = {
      type: 'pinch',
      d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      s0: state.view.s,
      mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
      vx: state.view.x, vy: state.view.y,
    };
  }

  addEventListener('pointermove', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (carrying) { followPointer(); return; }
    if (tempRope) wakeRopes();
    if (!gesture) return;

    if (gesture.type === 'pinch') {
      if (touches.size < 2) return;
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const v = state.view;
      const ns = clamp(gesture.s0 * (d / gesture.d0), MIN_ZOOM, MAX_ZOOM);
      const k = ns / gesture.s0;
      v.s = ns;
      v.x = mx - (gesture.mx - gesture.vx) * k;
      v.y = my - (gesture.my - gesture.vy) * k;
      smoothView();
      clampView();
      applyView();
      return;
    }

    if (gesture.id !== e.pointerId) return;
    const dist = Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy);
    if (!gesture.moved && dist < DRAG_THRESHOLD) return;

    if (gesture.type === 'pan') {
      gesture.moved = true;
      viewport.classList.add('panning');
      state.view.x = gesture.vx + (e.clientX - gesture.sx);
      state.view.y = gesture.vy + (e.clientY - gesture.sy);
      smoothView();
      clampView();
      applyView();
    } else if (gesture.type === 'marquee') {
      gesture.moved = true;
      moveMarquee();
    } else if (gesture.type.startsWith('area')) {
      gesture.moved = true;
      moveArea();
    } else if (gesture.type === 'note') {
      if (!gesture.moved) {
        gesture.moved = true;
        const g = gesture;
        if (picked.has(g.note.id)) {
          g.group = pickedNotes().map((n) => ({ note: n, dx: n.x - g.note.x, dy: n.y - g.note.y }));
        }
        for (const { note } of g.group) {
          unpinNote(note);
          bringToFront(note);
          noteEls.get(note.id).classList.add('dragging');
        }
      }
      markDropTargets(e.clientX, e.clientY, noteEls.get(gesture.note.id));
      followPointer();
    }
  });

  function endPointer(e) {
    clearTimeout(pressTimer);
    if (touches.has(e.pointerId)) {
      touches.delete(e.pointerId);
      if (gesture && gesture.type === 'pinch') {
        if (touches.size === 0) { gesture = null; saveView(); }
        return;
      }
    }
    if (!gesture || gesture.id !== e.pointerId) return;
    const g = gesture;
    gesture = null;
    viewport.classList.remove('panning');
    const cancelled = e.type === 'pointercancel';

    if (g.type === 'pan') {
      if (g.moved) { saveView(); return; }
      if (cancelled) return;
      clearPicked();
      if (stringMode) {
        if (stringMode.from) {
          if (tempRope) { tempRope.remove(); tempRope = null; }
          stringMode.from = null;
          hint('Click a note to tie the string on. Esc to stop.', 0);
        } else {
          exitStringMode();
        }
      }
    } else if (g.type === 'marquee') {
      endMarquee(g);
    } else if (g.type.startsWith('area')) {
      endArea(g, cancelled);
    } else if (g.type === 'note') {
      const el = noteEls.get(g.note.id);
      if (g.moved) {
        const notes = g.group.map((x) => x.note).filter((n) => noteEls.has(n.id));
        notes.forEach((n) => noteEls.get(n.id).classList.remove('dragging', 'over-trash'));
        if (cancelled) batch(() => notes.forEach(pinNote));
        else if (notes.length > 1) dropGroup(notes, e.clientX, e.clientY);
        else dropNote(g.note, e.clientX, e.clientY);
      } else if (!cancelled) {
        if (g.back) openBack(g.note);
        else if (g.touch && picked.size) togglePicked(g.note);
        else if (isDoubleTap('note:' + g.note.id, e.clientX, e.clientY)) editNote(g.note, el);
      }
      clearDropTargets();
    }
  }
  addEventListener('pointerup', endPointer);
  addEventListener('pointercancel', endPointer);

  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (editing || tearing) return;
    const lineMode = e.deltaMode === 1;
    const mouseWheel = lineMode || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
    if (e.ctrlKey || mouseWheel) {
      const dy = lineMode ? e.deltaY * 33 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)));
    } else {
      state.view.x -= e.deltaX;
      state.view.y -= e.deltaY;
      smoothView();
      clampView();
      applyView();
      followPointer();
      saveView();
    }
  }, { passive: false });

  // stop the browser's own drag-and-drop / context menu from interfering
  addEventListener('dragstart', (e) => e.preventDefault());
  viewport.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (e.pointerType === 'touch' || busy() || stringMode) return;     // a long press is handled above
    const t = e.target.closest ? e.target : null;
    const noteEl = t && t.closest('.note'), hit = t && t.closest('.string-hit'), area = t && t.closest('.area');
    const r = (noteEl || area || viewport).getBoundingClientRect();
    const x = e.clientX || r.left + 30, y = e.clientY || r.top + 30;   // the menu key has no pointer position
    if (noteEl) openNoteMenu(getNote(noteEl.dataset.id), x, y);
    else if (hit) openStringMenu(hit.dataset.id, x, y);
    else if (area) openAreaMenu(area.dataset.id, x, y);
  });

  // ----------------------------------------------------------------- stamps
  document.querySelectorAll('.stamp').forEach((st) => {
    st.addEventListener('pointerdown', (e) => {
      if (carrying || editing || tearing) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      exitStringMode();
      stampDragging = true;
      const kind = st.dataset.stamp;
      const ghost = document.createElement('div');
      ghost.className = 'stamp-ghost ' + kind;
      ghost.textContent = STAMPS[kind];
      dragLayer.append(ghost);
      st.classList.add('lifted');
      st.setPointerCapture(e.pointerId);
      let target = null;

      const place = (x, y) => {
        ghost.style.left = x + 'px';
        ghost.style.top = y + 'px';
        ghost.style.display = 'none';
        const under = document.elementFromPoint(x, y);
        ghost.style.display = '';
        const el = under && under.closest('.note');
        const n = el ? getNote(el.dataset.id) : null;
        if (target && target !== n) noteEls.get(target.id)?.classList.remove('stamp-target');
        target = n && n.status === 'active' ? n : null;
        if (target) noteEls.get(target.id).classList.add('stamp-target');
      };
      place(e.clientX, e.clientY);

      const move = (ev) => place(ev.clientX, ev.clientY);
      const up = (ev) => {
        st.removeEventListener('pointermove', move);
        st.removeEventListener('pointerup', up);
        st.removeEventListener('pointercancel', up);
        st.classList.remove('lifted');
        stampDragging = false;
        if (target && ev.type === 'pointerup') {
          noteEls.get(target.id).classList.remove('stamp-target');
          const all = picked.has(target.id) ? pickedNotes() : [target];
          batch(() => all.forEach((n) => stampNote(n, kind, n === target ? ghost : null)));
        } else {
          if (target) noteEls.get(target.id)?.classList.remove('stamp-target');
          const r = st.getBoundingClientRect();
          const a = ghost.animate(
            [{ left: ghost.style.left, top: ghost.style.top, opacity: 1 }, { left: r.left + r.width / 2 + 'px', top: r.top + 'px', opacity: 0 }],
            { duration: 220, easing: 'ease-in' },
          );
          a.onfinish = () => ghost.remove();
          if (!target && ev.type === 'pointerup' && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 8) {
            hint('Drag the stamp onto a note.', 1800);
          }
        }
      };
      st.addEventListener('pointermove', move);
      st.addEventListener('pointerup', up);
      st.addEventListener('pointercancel', up);
    });
  });

  /** Animates a note element into a spot on screen (the archive button or the archive box). */
  function flyInto(n, el, rect, ms, done) {
    const gen = buildGen;
    const pp = pinPoint(n);
    const from = toScreen(pp.x, pp.y);
    const dx = (rect.left + rect.width / 2 - from.x) / state.view.s;
    const dy = (rect.top + rect.height / 2 - from.y) / state.view.s;
    const fly = el.animate(
      [{ translate: '0 0', scale: '1', opacity: 1 }, { translate: `${dx}px ${dy}px`, scale: '0.06', opacity: 0.4 }],
      { duration: ms, easing: 'cubic-bezier(.55,0,.7,.4)', fill: 'forwards' },
    );
    fly.onfinish = () => {
      el.remove();
      if (gen !== buildGen) return;
      if (noteEls.get(n.id) === el) noteEls.delete(n.id);
      done();
    };
  }

  function stampNote(n, kind, ghost) {
    const el = noteEls.get(n.id);
    // press the stamp down
    if (ghost) {
      const press = ghost.animate(
        [{ scale: '1', opacity: 1 }, { scale: '0.82', opacity: 0.9 }, { scale: '1.1', opacity: 0 }],
        { duration: 260, easing: 'ease-out' },
      );
      press.onfinish = () => ghost.remove();
    }

    n.stamp = kind;
    updateNoteEl(n, true);

    if (!settings.stampArchives) {
      // the note stays on the board; the archive box on the tray files it later
      save();
      hint('Stamped. Drop it in the archive box when you are done with it.', 2400);
      return;
    }

    n.status = kind;
    delete n.stamp;
    delete n.remindAt;
    n.archivedAt = Date.now();
    if (picked.delete(n.id)) updateMultiBar();
    save();

    // strings tied to this note come off with it
    for (const s of state.strings) if (s.a === n.id || s.b === n.id) removeRope(s.id);
    el.style.pointerEvents = 'none';

    const gen = buildGen;
    setTimeout(() => {
      if (gen !== buildGen) return;
      flyInto(n, el, archiveBtn.getBoundingClientRect(), 520, () => {
        updateCounters(true);
        if (archivePanel.classList.contains('open')) renderArchive();
      });
    }, 650);
  }

  function archiveIntoBox(n) {
    const el = noteEls.get(n.id);
    n.status = n.stamp;
    delete n.stamp;
    delete n.remindAt;
    n.archivedAt = Date.now();
    n.pinned = true;
    if (picked.delete(n.id)) updateMultiBar();
    save();
    for (const s of state.strings) if (s.a === n.id || s.b === n.id) removeRope(s.id);
    el.classList.remove('dragging', 'carried', 'over-trash');
    el.style.pointerEvents = 'none';
    restart(archiveBox, 'gulp');
    flyInto(n, el, archiveBox.getBoundingClientRect(), 280, () => {
      updateCounters(true);
      if (archivePanel.classList.contains('open')) renderArchive();
    });
    hint('Filed in the archive.', 1400);
  }

  // ---------------------------------------------------------------- archive
  function counts() {
    let d = 0, f = 0;
    for (const n of state.notes) {
      if (n.status === 'dismissed') d++;
      else if (n.status === 'followed') f++;
    }
    return { d, f };
  }

  function updateCounters(pop = false) {
    const { d, f } = counts();
    $('#btn-count-d').textContent = d;
    $('#btn-count-f').textContent = f;
    $('#count-d').textContent = d;
    $('#count-f').textContent = f;
    $('#count-ratio').textContent = `${d} : ${f}`;
    archiveBtn.title = `${d} dismissed, ${f} followed up`;
    if (pop) restart(archiveBtn, 'pop');
  }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch { return ''; }
  }

  /** A small copy of a note (archive cards). */
  function makeCard(n) {
    const card = document.createElement('div');
    card.className = 'archive-card paper-' + n.paper;
    if (n.paper === 'image') {
      card.style.aspectRatio = `${n.w} / ${n.h}`;
      const img = document.createElement('img');
      img.className = 'note-img';
      img.alt = '';
      img.draggable = false;
      showImage(img, n.img);
      card.append(img);
    } else {
      const t = document.createElement('div');
      t.className = 'note-text';
      t.textContent = n.text;
      card.append(t);
      IB.fitText(t);
      if (n.draw) card.append(makeDrawingSvg(n.draw, n.paper));
    }
    return card;
  }

  function addDetails(item, n) {
    const badges = badgeList(n).filter(([k]) => k === 'tag' || k === 'more');
    if (!badges.length) return;
    const box = makeBadges(badges);
    box.querySelector('.more')?.addEventListener('click', () => openBack(n));
    item.append(box);
  }

  function renderArchive() {
    archiveList.textContent = '';
    const items = state.notes
      .filter((n) => n.status !== 'active' && (archiveFilter === 'all' || n.status === archiveFilter))
      .sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));

    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'archive-empty';
      p.textContent = archiveFilter === 'all' ? 'Nothing archived yet.' : 'Nothing here yet.';
      archiveList.append(p);
      return;
    }

    for (const n of items) {
      const item = document.createElement('div');
      item.className = 'archive-item';
      item.dataset.id = n.id;

      const card = makeCard(n);
      card.append(makeInk(n.status, false));

      const meta = document.createElement('div');
      meta.className = 'archive-meta';
      const date = document.createElement('span');
      date.textContent = n.archivedAt ? fmtDate(n.archivedAt) : '';
      const actions = document.createElement('div');
      actions.className = 'archive-actions';

      const back = document.createElement('button');
      back.type = 'button';
      back.textContent = 'Put back';
      back.addEventListener('click', () => restoreNote(n));

      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Delete';
      let armed = 0;
      del.addEventListener('click', () => {
        if (!armed) {
          del.textContent = 'Sure?';
          del.classList.add('confirm');
          armed = setTimeout(() => { armed = 0; del.textContent = 'Delete'; del.classList.remove('confirm'); }, 2500);
          return;
        }
        clearTimeout(armed);
        removeNote(n);
        updateCounters();
        renderArchive();
        save();
      });

      actions.append(back, del);
      meta.append(date, actions);
      item.append(card);
      addDetails(item, n);
      item.append(meta);
      archiveList.append(item);
    }
  }

  function restoreNote(n) {
    n.status = 'active';
    n.archivedAt = null;
    n.pinned = true;
    delete n.stamp;
    bringToFront(n);
    const el = createNoteEl(n);
    el.classList.add('appear');
    el.addEventListener('animationend', () => el.classList.remove('appear'), { once: true });
    syncRopes();
    updateCounters();
    closeArchive();
    const pp = pinPoint(n);
    centerView(pp.x, pp.y + sizeOf(n).h / 2);
    applyView();
    save();
    hint('Back on the board.', 1600);
  }

  function openArchive() {
    exitStringMode();
    closePanels('archive');
    renderArchive();
    archivePanel.classList.add('open');
    archivePanel.setAttribute('aria-hidden', 'false');
  }
  let archiveTimer = 0;
  function closeArchive() {
    if (archivePanel.classList.contains('open')) {
      // once it has slid away its cards and pictures only take up memory
      clearTimeout(archiveTimer);
      archiveTimer = setTimeout(() => {
        if (archivePanel.classList.contains('open')) return;
        archiveList.textContent = '';
        trimImages();
      }, 400);
    }
    archivePanel.classList.remove('open');
    archivePanel.setAttribute('aria-hidden', 'true');
  }

  archiveBtn.addEventListener('click', () => {
    if (carrying) return;
    if (archivePanel.classList.contains('open')) closeArchive(); else openArchive();
  });
  $('#archive-close').addEventListener('click', closeArchive);
  document.querySelectorAll('#archive-tabs button').forEach((b) => b.addEventListener('click', () => {
    archiveFilter = b.dataset.filter;
    document.querySelectorAll('#archive-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderArchive();
  }));

  // ------------------------------------------------------- corkboards (desktop)
  const boardsList = $('#boards-list');

  function updateBoardName() {
    const tb = $('#tb-board');
    if (tb) tb.textContent = DESKTOP ? activeBoard().name : '';
    document.title = DESKTOP ? `${activeBoard().name} - Idea Board` : 'Idea Board';
  }

  function boardSummary(id) {
    const data = id === boards.active ? { notes: state.notes } : readBoard(id);
    const notes = data && Array.isArray(data.notes) ? data.notes : [];
    const active = notes.filter((n) => n && n.status === 'active');
    return { active, archived: notes.length - active.length };
  }

  function switchBoard(id) {
    if (busy() || id === boards.active || !boards.list.some((b) => b.id === id)) return;
    saveNow();
    exitStringMode();
    boards.active = id;
    saveBoards();
    state.notes = [];
    state.strings = [];
    state.areas = [];
    picked.clear();
    updateMultiBar();
    state.view = { x: 0, y: 0, s: 1 };
    if (!load() || (!state.view.x && !state.view.y)) centerView();
    clampView();
    applyView();
    rebuild();
    resetHistory();
    updateBoardName();
    renderBoards();
    hint(activeBoard().name, 1400);
  }

  function newBoard() {
    if (boards.list.length >= MAX_BOARDS) return;
    let k = boards.list.length + 1;
    while (boards.list.some((b) => b.name === 'Corkboard ' + k)) k++;
    const b = { id: uid(), name: 'Corkboard ' + k };
    boards.list.push(b);
    try {
      localStorage.setItem(boardKey(b.id), JSON.stringify({ v: 1, notes: [], strings: [], view: null }));
    } catch { /* it will be created on the first save */ }
    saveBoards();
    switchBoard(b.id);
  }

  function deleteBoard(id) {
    if (boards.list.length <= 1) return;
    if (id === boards.active) {
      const other = boards.list.find((b) => b.id !== id);
      switchBoard(other.id);
      if (boards.active === id) return;
    }
    boards.list = boards.list.filter((b) => b.id !== id);
    try { localStorage.removeItem(boardKey(id)); } catch { /* ignore */ }
    saveBoards();
    renderBoards();
  }

  function renameBoard(id, nameEl) {
    const b = boards.list.find((x) => x.id === id);
    if (!b) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'board-rename';
    input.maxLength = 40;
    input.value = b.name;
    input.setAttribute('aria-label', 'Corkboard name');
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      const name = cleanName(input.value);
      if (keep && name) b.name = name;
      saveBoards();
      updateBoardName();
      renderBoards();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (IB.composing(e)) return;
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  function renderBoards() {
    if (!DESKTOP) return;
    $('#boards-count').textContent = `${boards.list.length} of ${MAX_BOARDS} boards`;
    boardsList.textContent = '';
    for (const b of boards.list) {
      const { active, archived } = boardSummary(b.id);
      const item = document.createElement('div');
      item.className = 'board-item' + (b.id === boards.active ? ' current' : '');

      const thumb = document.createElement('button');
      thumb.type = 'button';
      thumb.className = 'board-thumb';
      thumb.setAttribute('aria-label', b.id === boards.active ? `${b.name} (open now)` : `Open ${b.name}`);
      for (const n of active.slice(0, 60)) {
        if (typeof n.x !== 'number' || typeof n.y !== 'number') continue;
        const dot = document.createElement('span');
        dot.className = 'mini paper-' + (has(PAPERS, n.paper) || n.paper === 'image' ? n.paper : 'yellow');
        dot.style.left = clamp(n.x / BOARD_W * 100, 0, 97) + '%';
        dot.style.top = clamp(n.y / BOARD_H * 100, 0, 95) + '%';
        thumb.append(dot);
      }
      thumb.addEventListener('click', () => { if (b.id !== boards.active) { switchBoard(b.id); closeBoards(); } });

      const name = document.createElement('div');
      name.className = 'board-name';
      name.textContent = b.name;

      const meta = document.createElement('div');
      meta.className = 'archive-meta';
      const info = document.createElement('span');
      info.textContent = `${active.length} on board · ${archived} archived`;
      const actions = document.createElement('div');
      actions.className = 'archive-actions';

      const ren = document.createElement('button');
      ren.type = 'button';
      ren.textContent = 'Rename';
      ren.addEventListener('click', () => renameBoard(b.id, name));
      actions.append(ren);

      if (boards.list.length > 1) {
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = 'Delete';
        let armed = 0;
        del.addEventListener('click', () => {
          if (!armed) {
            del.textContent = 'Sure?';
            del.classList.add('confirm');
            armed = setTimeout(() => { armed = 0; del.textContent = 'Delete'; del.classList.remove('confirm'); }, 2500);
            return;
          }
          clearTimeout(armed);
          deleteBoard(b.id);
        });
        actions.append(del);
      }

      meta.append(info, actions);
      if (b.id === boards.active) {
        const badge = document.createElement('span');
        badge.className = 'board-badge';
        badge.textContent = 'Open now';
        item.append(badge);
      }
      item.append(thumb, name, meta);
      boardsList.append(item);
    }
    if (boards.list.length < MAX_BOARDS) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'board-new';
      add.textContent = '+ New corkboard';
      add.addEventListener('click', newBoard);
      boardsList.append(add);
    }
  }

  function openBoards() {
    if (!DESKTOP) return;
    exitStringMode();
    closePanels('boards');
    renderBoards();
    boardsPanel.classList.add('open');
    boardsPanel.setAttribute('aria-hidden', 'false');
    boardsBtn.setAttribute('aria-expanded', 'true');
  }
  function closeBoards() {
    boardsPanel.classList.remove('open');
    boardsPanel.setAttribute('aria-hidden', 'true');
    boardsBtn.setAttribute('aria-expanded', 'false');
  }
  boardsBtn.addEventListener('click', () => {
    if (busy()) return;
    if (boardsPanel.classList.contains('open')) closeBoards(); else openBoards();
  });
  $('#boards-close').addEventListener('click', closeBoards);

  // ------------------------------------------------------- export / import
  function fileBase() {
    const d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    let name = 'idea-board';
    if (DESKTOP) {
      const slug = activeBoard().name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
      if (slug) name += '-' + slug;
    }
    return name + '-' + date;
  }

  function noteLine(n) {
    let t = n.text || (n.paper === 'image' ? '[picture]' : '[drawing]');
    if (n.text && n.draw) t += ' [+ drawing]';
    if (n.status === 'active' && n.stamp) t += ` [${STAMPS[n.stamp]}]`;
    if (n.tags) t += ' ' + n.tags.map((x) => '#' + x).join(' ');
    let out = '- ' + t;
    if (n.details) out += '\n    ' + n.details.replace(/\n/g, '\n    ');
    for (const c of n.checks || []) out += `\n    [${c.done ? 'x' : ' '}] ${c.t}`;
    return out;
  }

  async function exportText() {
    const out = ['Idea Board export'];
    if (DESKTOP) out.push('Board: ' + activeBoard().name);
    out.push('Exported: ' + new Date().toLocaleString(), '');
    const groups = [
      ['On the board', state.notes.filter((n) => n.status === 'active')],
      ['Archive, dismissed', state.notes.filter((n) => n.status === 'dismissed')],
      ['Archive, followed up', state.notes.filter((n) => n.status === 'followed')],
    ];
    for (const [title, list] of groups) {
      out.push(`${title} (${list.length})`);
      for (const n of list) out.push(noteLine(n));
      out.push('');
    }
    out.push(`Strings: ${state.strings.length}`, '');
    out.push('To bring these notes back: open Idea Board, Settings, Import, and paste this whole file.');
    out.push(DATA_START);
    const data = { app: 'ideaboard', v: 1, notes: state.notes, strings: state.strings, areas: state.areas };
    const images = {};
    for (const n of state.notes) {
      if (n.paper !== 'image' || has(images, n.img)) continue;
      const src = await getImage(n.img);
      if (src) images[n.img] = src;
    }
    trimImages();
    if (Object.keys(images).length) data.images = images;
    out.push(JSON.stringify(data), DATA_END, '');
    download(new Blob([out.join('\n')], { type: 'text/plain;charset=utf-8' }), fileBase() + '.txt');
    hint('Notes saved as a text file.', 1800);
  }

  const { DATA_URL_RE } = IB;

  /** Adds the notes in an exported file (or a plain list of lines) to this board. */
  async function importText(str) {
    if (typeof str !== 'string' || !str.trim()) return { ok: false, msg: 'Paste the text from an exported file first.' };
    if (str.length > 60_000_000) return { ok: false, msg: 'That is too much text to import.' };
    const room = MAX_NOTES - state.notes.length;
    if (room <= 0) return { ok: false, msg: 'This board is full. Trash or delete some notes first.' };

    const a = str.indexOf(DATA_START);
    const b = str.indexOf(DATA_END);
    let notes = [], strings = [], areas = [], skipped = 0;

    if (a >= 0 && b > a) {
      let data;
      try { data = JSON.parse(str.slice(a + DATA_START.length, b)); } catch { return { ok: false, msg: 'The data part of that file is damaged. Was it edited?' }; }
      if (!data || !Array.isArray(data.notes)) return { ok: false, msg: 'That file has no notes in it.' };
      const images = data.images && typeof data.images === 'object' ? data.images : {};
      const idMap = new Map();
      const imgMap = new Map();
      for (const raw of data.notes.slice(0, room)) {
        if (!raw || typeof raw !== 'object') continue;
        const copy = { ...raw, id: uid() };
        if (raw.paper === 'image') {
          const src = has(images, raw.img) ? images[raw.img] : null;
          if (typeof src !== 'string' || src.length > 25_000_000 || !DATA_URL_RE.test(src)) { skipped++; continue; }
          if (!imgMap.has(raw.img)) {
            const nid = uid();
            try { await putImage(nid, src); } catch { skipped++; continue; }
            imgMap.set(raw.img, nid);
          }
          copy.img = imgMap.get(raw.img);
        }
        const c = cleanNote(copy);
        if (!c) { skipped++; continue; }
        idMap.set(raw.id, c.id);
        notes.push(c);
      }
      for (const s of Array.isArray(data.strings) ? data.strings : []) {
        if (!s || !idMap.has(s.a) || !idMap.has(s.b) || !has(COLORS, s.color)) continue;
        const str = { id: uid(), a: idMap.get(s.a), b: idMap.get(s.b), color: s.color };
        if (cleanLabel(s.label)) str.label = cleanLabel(s.label);
        strings.push(str);
      }
      areas = (Array.isArray(data.areas) ? data.areas : []).slice(0, Math.max(0, MAX_AREAS - state.areas.length))
        .map((x) => cleanArea({ ...x, id: uid() })).filter(Boolean);
      // place the imported group in the middle of the screen
      const act = notes.filter((n) => n.status === 'active');
      const src = act.length ? act : notes;
      if (src.length) {
        const minX = Math.min(...src.map((n) => n.x)), maxX = Math.max(...src.map((n) => n.x + sizeOf(n).w));
        const minY = Math.min(...src.map((n) => n.y)), maxY = Math.max(...src.map((n) => n.y + sizeOf(n).h));
        const c = toBoard(innerWidth / 2, (innerHeight - 110) / 2);
        const dx = c.x - (minX + maxX) / 2, dy = c.y - (minY + maxY) / 2;
        for (const n of notes) {
          const s = sizeOf(n);
          n.x = clamp(n.x + dx, 0, BOARD_W - s.w);
          n.y = clamp(n.y + dy, 0, BOARD_H - s.h);
        }
        for (const x of areas) {
          x.x = clamp(x.x + dx, 0, BOARD_W - x.w);
          x.y = clamp(x.y + dy, 0, BOARD_H - x.h);
        }
      }
    } else {
      // a plain list: one note per line
      const lines = str.split(/\r?\n/)
        .map((l) => cleanText(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')))
        .filter(Boolean)
        .slice(0, Math.min(200, room));
      if (!lines.length) return { ok: false, msg: 'There is nothing to import in that text.' };
      const cols = Math.ceil(Math.sqrt(lines.length));
      const c = toBoard(innerWidth / 2, (innerHeight - 110) / 2);
      const gap = 250;
      lines.forEach((text, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        const p = PAPERS[settings.postit];
        notes.push(cleanNote({
          id: uid(), text, paper: settings.postit,
          x: c.x + (col - (cols - 1) / 2) * gap - p.w / 2,
          y: c.y + (row - (Math.ceil(lines.length / cols) - 1) / 2) * gap - p.h / 2,
          rot: Math.round((Math.random() * 6 - 3) * 10) / 10,
          pinned: true, status: 'active', createdAt: Date.now(), archivedAt: null,
        }));
      });
      notes = notes.filter(Boolean);
    }

    if (!notes.length) return { ok: false, msg: skipped ? 'None of those notes could be imported here.' : 'That file has no notes in it.' };
    state.notes.push(...notes);
    state.strings.push(...strings);
    state.areas.push(...areas);
    rebuild();
    save();
    const on = notes.filter((n) => n.status === 'active').length;
    let msg = `Added ${notes.length} note${notes.length === 1 ? '' : 's'}`;
    if (on !== notes.length) msg += ` (${notes.length - on} to the archive)`;
    msg += '.';
    if (skipped) msg += ` ${skipped} could not be added.`;
    return { ok: true, msg: msg + ' Ctrl+Z undoes the import.' };
  }

  const importBackdrop = $('#import-backdrop');
  const importBox = $('#import-text');
  const importStatus = $('#import-status');

  function openImport() {
    closePanels();
    importStatus.textContent = '';
    importStatus.classList.remove('bad');
    showModal(importBackdrop, importBox);
  }
  function closeImport() { hideModal(importBackdrop); }      // the pasted text stays until it is imported

  $('#export-text').addEventListener('click', () => { exportText().catch(() => hint('Could not export the notes.', 2500)); });
  $('#import-open').addEventListener('click', openImport);
  $('#import-cancel').addEventListener('click', closeImport);
  importBackdrop.addEventListener('pointerdown', (e) => { if (e.target === importBackdrop) closeImport(); });
  let importing = false;
  $('#import-go').addEventListener('click', async () => {
    if (importing) return;
    importing = true;
    let res;
    try { res = await importText(importBox.value); } finally { importing = false; }
    importStatus.textContent = res.msg;
    importStatus.classList.toggle('bad', !res.ok);
    if (res.ok) { importBox.value = ''; closeImport(); hint(res.msg, 4000); }
  });

  // ------------------------------------------------------- board as a picture
  const imgCache = new Map();
  function loadImg(src) {
    if (!imgCache.has(src)) {
      imgCache.set(src, new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = src;
      }));
    }
    return imgCache.get(src);
  }

  function wrapLines(ctx, text, width) {
    const lines = [];
    let line = '';
    const pushWord = (w) => {
      // a single word wider than the box breaks anywhere, like the CSS (overflow-wrap: anywhere)
      let chunk = '';
      for (const ch of w) {
        if (ctx.measureText(chunk + ch).width > width && chunk) { lines.push(chunk); chunk = ch; } else chunk += ch;
      }
      return chunk;
    };
    for (const word of text.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width <= width) { line = test; continue; }
      if (line) lines.push(line);
      line = ctx.measureText(word).width > width ? pushWord(word) : word;
    }
    if (line) lines.push(line);
    return lines;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  async function drawNoteOnCanvas(ctx, n, scale, pinImg, ink) {
    const s = sizeOf(n);
    const py = pinYOf(n);
    const el = noteEls.get(n.id);
    ctx.save();
    ctx.translate(n.x + s.w / 2, n.y + py);
    ctx.rotate(n.rot * Math.PI / 180);
    ctx.translate(-s.w / 2, -py);

    let paper = null;
    try {
      paper = await loadImg(n.paper === 'image' ? (await getImage(n.img)) || '' : `/assets/paper-${n.paper}.webp`);
    } catch { paper = null; }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 6 * scale;
    ctx.shadowOffsetY = 4 * scale;
    if (paper) ctx.drawImage(paper, 0, 0, s.w, s.h);
    else { ctx.fillStyle = '#eee'; ctx.fillRect(0, 0, s.w, s.h); }
    ctx.restore();

    if (n.text && el) {
      const t = el.querySelector('.note-text');
      const cs = getComputedStyle(t);
      const fs = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight) || fs * 1.1;
      const box = { x: t.offsetLeft, y: t.offsetTop, w: t.clientWidth, h: t.clientHeight };
      ctx.save();
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
      ctx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
      ctx.fillStyle = cs.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const lines = wrapLines(ctx, n.text, box.w);
      const y0 = box.y + (box.h - lines.length * lh) / 2;
      lines.forEach((l, i) => ctx.fillText(l, box.x + box.w / 2, y0 + lh * (i + 0.5)));
      ctx.restore();
    }

    if (n.draw) {
      ctx.save();
      ctx.scale(1 / DRAW_UNIT, 1 / DRAW_UNIT);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = DRAW_W;
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.95;
      for (const st of n.draw) ctx.stroke(new Path2D(strokePath(st)));
      ctx.restore();
    }

    if (n.stamp) {
      ctx.save();
      ctx.translate(s.w / 2, s.h * 0.56);
      ctx.rotate(-14 * Math.PI / 180);
      ctx.globalAlpha = 0.82;
      ctx.globalCompositeOperation = 'multiply';
      const color = n.stamp === 'dismissed' ? '#b3261e' : '#1f7a43';
      ctx.font = '800 21px "Courier New", monospace';
      const label = STAMPS[n.stamp];
      const tw = ctx.measureText(label).width + label.length * 2;
      const bw = tw + 26, bh = 33;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      roundRect(ctx, -bw / 2, -bh / 2, bw, bh, 6);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.letterSpacing = '2px';
      ctx.fillText(label, 1, 1);
      ctx.restore();
    }

    const badges = badgeList(n).filter(([k]) => k === 'tag' || k === 'more');
    if (badges.length) {
      ctx.save();
      ctx.font = '16px AlazSays, cursive';
      ctx.textBaseline = 'middle';
      const ws = badges.map(([, t]) => ctx.measureText(t).width + 18);
      let x = (s.w - ws.reduce((a, b) => a + b + 4, -4)) / 2;
      badges.forEach(([k, t], i) => {
        ctx.fillStyle = k === 'tag' ? '#e6d5a6' : '#fffaf0';
        ctx.fillRect(x, s.h - 13, ws[i], 22);
        ctx.fillStyle = ink;
        ctx.fillText(t, x + 9, s.h - 1);
        x += ws[i] + 4;
      });
      ctx.restore();
    }

    if (n.pinned && pinImg) {
      ctx.save();
      ctx.translate(s.w / 2, py);
      ctx.rotate(-n.rot * Math.PI / 180);
      ctx.shadowColor = 'rgba(0,0,0,.38)';
      ctx.shadowBlur = 3 * scale;
      ctx.shadowOffsetX = 4 * scale;
      ctx.shadowOffsetY = 7 * scale;
      ctx.drawImage(pinImg, -7, -42, 40, 40 * pinImg.height / pinImg.width);
      ctx.restore();
    }
    ctx.restore();
  }

  async function exportBoardImage() {
    if (busy()) return;
    hint('Making the picture…', 0);
    try { await document.fonts.ready; } catch { /* ignore */ }
    const active = state.notes.filter((n) => n.status === 'active');
    let minX, minY, maxX, maxY;
    if (active.length || state.areas.length) {
      minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
      for (const n of active) {
        const s = sizeOf(n);
        minX = Math.min(minX, n.x - 20); maxX = Math.max(maxX, n.x + s.w + 20);
        minY = Math.min(minY, n.y - 40); maxY = Math.max(maxY, n.y + s.h + 20);
      }
      for (const a of state.areas) {
        minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x + a.w);
        minY = Math.min(minY, a.y - 30); maxY = Math.max(maxY, a.y + a.h);
      }
      for (const r of ropes.values()) for (const p of r.pts) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + 10);
      }
      const m = 70;
      minX = Math.max(0, minX - m); minY = Math.max(0, minY - m);
      maxX = Math.min(BOARD_W, maxX + m); maxY = Math.min(BOARD_H, maxY + m);
    } else {
      const a = toBoard(0, 0), b = toBoard(innerWidth, innerHeight);
      minX = clamp(a.x, 0, BOARD_W); minY = clamp(a.y, 0, BOARD_H);
      maxX = clamp(b.x, 0, BOARD_W); maxY = clamp(b.y, 0, BOARD_H);
    }
    const bw = Math.max(200, maxX - minX), bh = Math.max(200, maxY - minY);
    const frame = 26;
    const scale = clamp(Math.min(3, 8000 / (bw + frame * 2), 8000 / (bh + frame * 2), Math.sqrt(40e6 / ((bw + frame * 2) * (bh + frame * 2)))), 0.25, 3);

    const canvas = document.createElement('canvas');
    canvas.width = Math.round((bw + frame * 2) * scale);
    canvas.height = Math.round((bh + frame * 2) * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(scale, scale);

    // wooden frame
    ctx.fillStyle = '#3a2412';
    ctx.fillRect(0, 0, bw + frame * 2, bh + frame * 2);
    ctx.fillStyle = '#5b3a1f';
    ctx.fillRect(4, 4, bw + frame * 2 - 8, bh + frame * 2 - 8);
    ctx.translate(frame - minX, frame - minY);

    // cork, lined up with the board's own background
    const [cork, pinImg] = await Promise.all([loadImg('/assets/cork.webp'), loadImg('/assets/pin.webp')]);
    const pattern = ctx.createPattern(cork, 'repeat');
    pattern.setTransform(new DOMMatrix().scale(1400 / cork.width));
    ctx.fillStyle = pattern;
    ctx.fillRect(minX, minY, bw, bh);
    const vg = ctx.createRadialGradient(minX + bw / 2, minY + bh / 2, Math.min(bw, bh) * 0.3, minX + bw / 2, minY + bh / 2, Math.hypot(bw, bh) * 0.6);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,.28)');
    ctx.fillStyle = vg;
    ctx.fillRect(minX, minY, bw, bh);

    const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#2a2118';
    for (const a of state.areas) {
      const color = AREA_COLORS[a.color];
      ctx.save();
      roundRect(ctx, a.x + 2, a.y + 2, a.w - 4, a.h - 4, 3);
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 8]);
      ctx.stroke();
      ctx.font = '30px AlazSays, cursive';
      ctx.textBaseline = 'middle';
      const w = Math.min(ctx.measureText(a.label).width + 36, a.w - 32);
      ctx.fillStyle = color;
      roundRect(ctx, a.x + 20, a.y - 20, w, 42, 3);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.fillText(a.label, a.x + 38, a.y + 2, w - 36);
      ctx.restore();
    }
    for (const n of active) await drawNoteOnCanvas(ctx, n, scale, pinImg, ink);

    // strings go over the notes, as on the board
    for (const r of ropes.values()) {
      const path = new Path2D(r.pathData());
      ctx.save();
      ctx.translate(5, 9);
      ctx.filter = `blur(${2.2 * scale}px)`;
      ctx.strokeStyle = 'rgba(0,0,0,.38)';
      ctx.lineWidth = 3.6;
      ctx.lineCap = 'round';
      ctx.stroke(path);
      ctx.restore();
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = COLORS[r.color];
      ctx.lineWidth = 3.4;
      ctx.stroke(path);
      ctx.strokeStyle = 'rgba(255,255,255,.28)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2.5, 4]);
      ctx.stroke(path);
      ctx.setLineDash([]);
      ctx.fillStyle = COLORS[r.color];
      for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (r.label) {
        const m = r.pts[Math.round(r.n / 2)];
        ctx.font = '17px AlazSays, cursive';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const w = ctx.measureText(r.label).width + 18;
        ctx.fillStyle = '#fffaf0';
        roundRect(ctx, m.x - w / 2, m.y - 13, w, 26, 2);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.fillText(r.label, m.x, m.y);
      }
      ctx.restore();
    }

    canvas.toBlob((blob) => {
      if (!blob) { hint('The board is too big to save as one picture.', 3000); return; }
      download(blob, fileBase() + '.png');
      hint(`Saved the board as a picture (${canvas.width} × ${canvas.height}).`, 2400);
    }, 'image/png');
  }

  $('#export-img-btn').addEventListener('click', () => {
    if (busy()) return;
    closePanels();
    exportBoardImage().catch(() => hint('Could not make the picture.', 2500)).finally(() => imgCache.clear());
  });

  // ----------------------------------------------------------------- pictures
  // Picture files are kept in IndexedDB on this device; notes only hold their id.
  const imageSrc = new Map();
  const idbDo = IB.boardImages;

  async function getImage(id) {
    if (imageSrc.has(id)) return imageSrc.get(id);
    if (!isId(id)) return null;
    try {
      const v = await idbDo('readonly', (s) => s.get(id));
      if (typeof v === 'string' && DATA_URL_RE.test(v)) { imageSrc.set(id, v); return v; }
    } catch { /* ignore */ }
    return null;
  }

  async function putImage(id, dataUrl) {
    await idbDo('readwrite', (s) => s.put(dataUrl, id));
    imageSrc.set(id, dataUrl);
  }

  /** Forgets pictures that are not on the board now. They are read from the device again when needed. */
  function trimImages() {
    const used = new Set(state.notes.filter((n) => n.status === 'active').map((n) => n.img));
    for (const id of imageSrc.keys()) if (!used.has(id)) imageSrc.delete(id);
  }

  function showImage(img, id) {
    const cached = imageSrc.get(id);
    if (cached) { img.src = cached; return; }
    getImage(id).then((src) => {
      if (src) img.src = src;
      else img.classList.add('missing');
    });
  }

  /** Deletes stored pictures that no corkboard uses any more. */
  function gcImages() {
    IB.cleanUp(idbDo, () => {
      const used = new Set();
      const add = (notes) => { for (const n of notes) if (n && n.paper === 'image') used.add(n.img); };
      add(state.notes);
      for (const k of IB.allKeys()) {
        if (!IB.BOARD_KEY_RE.test(k)) continue;
        try { add(JSON.parse(localStorage.getItem(k)).notes || []); } catch { return null; }   // unreadable: delete nothing
      }
      return used;
    });
  }

  function resizeTarget() {
    if (carrying && carrying.paper === 'image') return carrying;
    const n = hoverId ? getNote(hoverId) : null;
    return n && n.paper === 'image' && !n.pinned && n.status === 'active' ? n : null;
  }

  function resizeImage(n, factor) {
    const long = Math.max(n.w, n.h);
    const k = clamp(long * factor, IMG_MIN, IMG_MAX) / long;
    if (Math.abs(k - 1) < 0.002) { hint(factor > 1 ? 'That is as big as it gets.' : 'That is as small as it gets.', 1200); return; }
    const w0 = n.w;
    n.w = Math.round(n.w * k);
    n.h = Math.round(n.h * k);
    updateNoteEl(n);
    if (carrying === n) followPointer();
    else { moveNote(n, n.x + (w0 - n.w) / 2, n.y); save(false); }
    wakeRopes();
  }

  // -------------------------------------------------- tearing a picture
  const tearBackdrop = $('#tear-backdrop');
  const tearStage = $('#tear-stage');
  const tearCanvas = $('#tear-canvas');
  const tearCtx = tearCanvas.getContext('2d');
  const fileInput = $('#img-file');
  const TEAR_MAX = 1400;
  const MAX_FILE = 40 * 1024 * 1024;

  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  function startTear(bitmap) {
    closePanels();
    exitStringMode();
    const k = Math.min(1, TEAR_MAX / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * k));
    const h = Math.max(1, Math.round(bitmap.height * k));
    const src = mkCanvas(w, h);
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(bitmap, 0, 0, w, h);
    if (bitmap.close) bitmap.close();
    const px = sctx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] > 8 ? 1 : 0;
    tearing = {
      src, w, h, mask, start: mask.slice(),
      maskCanvas: mkCanvas(w, h), rim: mkCanvas(w, h), comp: mkCanvas(w, h),
      paths: [], history: [], path: null, ds: 1,
    };
    tearBackdrop.hidden = false;
    layoutTear();
    composeTear();
    drawTear();
  }

  function layoutTear() {
    if (!tearing) return;
    const t = tearing;
    const maxW = innerWidth * 0.84, maxH = innerHeight - (DESKTOP ? 300 : 260);
    t.ds = Math.min(maxW / t.w, maxH / t.h, 2);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    tearCanvas.style.width = Math.round(t.w * t.ds) + 'px';
    tearCanvas.style.height = Math.round(t.h * t.ds) + 'px';
    tearCanvas.width = Math.round(t.w * t.ds * dpr);
    tearCanvas.height = Math.round(t.h * t.ds * dpr);
    t.shown = null;
    drawTear();
  }

  function drawRims() {
    const t = tearing;
    const rctx = t.rim.getContext('2d');
    rctx.clearRect(0, 0, t.w, t.h);
    const rw = Math.max(5, Math.max(t.w, t.h) / 130);
    rctx.lineCap = 'round';
    rctx.lineJoin = 'round';
    for (const p of t.paths) {
      // the torn edge shows the paper's white core, slightly uneven
      rctx.strokeStyle = '#f4efe2';
      rctx.lineWidth = rw;
      rctx.stroke(p.path);
      rctx.strokeStyle = '#fffdf7';
      rctx.lineWidth = rw * 0.55;
      rctx.stroke(p.inner);
    }
  }

  function composeTear() {
    const t = tearing;
    const mctx = t.maskCanvas.getContext('2d');
    const id = mctx.createImageData(t.w, t.h);
    for (let i = 0; i < t.mask.length; i++) id.data[i * 4 + 3] = t.mask[i] ? 255 : 0;
    mctx.putImageData(id, 0, 0);
    const c = t.comp.getContext('2d');
    c.globalCompositeOperation = 'copy';
    c.drawImage(t.src, 0, 0);
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(t.maskCanvas, 0, 0);
    c.globalCompositeOperation = 'source-atop';
    c.drawImage(t.rim, 0, 0);
    c.globalCompositeOperation = 'source-over';
    t.shown = null;
  }

  function drawTear() {
    const t = tearing;
    if (!t) return;
    const sx = tearCanvas.width / t.w;
    tearCtx.setTransform(1, 0, 0, 1, 0, 0);
    tearCtx.clearRect(0, 0, tearCanvas.width, tearCanvas.height);
    if (!t.shown) {
      // the picture with its shadow is drawn once; only the dashed line changes while dragging
      t.shown = mkCanvas(tearCanvas.width, tearCanvas.height);
      const c = t.shown.getContext('2d');
      c.setTransform(sx, 0, 0, sx, 0, 0);
      c.shadowColor = 'rgba(0,0,0,.45)';
      c.shadowBlur = 14 * sx;
      c.shadowOffsetY = 6 * sx;
      c.drawImage(t.comp, 0, 0);
    }
    tearCtx.drawImage(t.shown, 0, 0);
    tearCtx.setTransform(sx, 0, 0, sx, 0, 0);
    if (t.path && t.path.length > 1) {
      tearCtx.lineCap = 'round';
      tearCtx.lineJoin = 'round';
      tearCtx.lineWidth = 3 / sx * (devicePixelRatio || 1);
      tearCtx.setLineDash([10 / sx, 7 / sx]);
      tearCtx.strokeStyle = 'rgba(255,255,255,.95)';
      tearCtx.beginPath();
      tearCtx.moveTo(t.path[0][0], t.path[0][1]);
      for (const [x, y] of t.path) tearCtx.lineTo(x, y);
      tearCtx.stroke();
      tearCtx.strokeStyle = 'rgba(0,0,0,.55)';
      tearCtx.lineDashOffset = 10 / sx;
      tearCtx.stroke();
      tearCtx.setLineDash([]);
    }
  }

  function tearPoint(e) {
    const r = tearCanvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * tearing.w, (e.clientY - r.top) / r.height * tearing.h];
  }

  /** Turns the dragged line into a jagged tear that runs right off the picture at both ends. */
  function tearLine(raw) {
    const t = tearing;
    const big = Math.max(t.w, t.h);
    const step = Math.max(2, big / 320);
    const pts = [raw[0]];
    for (const p of raw.slice(1)) {
      const q = pts[pts.length - 1];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      for (let s = step; s <= d; s += step) pts.push([q[0] + (p[0] - q[0]) * s / d, q[1] + (p[1] - q[1]) * s / d]);
    }
    const extend = (a, b) => {
      let dx = a[0] - b[0], dy = a[1] - b[1];
      const l = Math.hypot(dx, dy) || 1;
      dx /= l; dy /= l;
      const out = [];
      for (let s = step * 2; s < t.w + t.h; s += step * 2) out.push([a[0] + dx * s, a[1] + dy * s]);
      return out;
    };
    const k = Math.min(6, pts.length - 1);
    const head = extend(pts[0], pts[k]).reverse();
    const tail = extend(pts[pts.length - 1], pts[pts.length - 1 - k]);
    const line = [...head, ...pts, ...tail];

    const amp = Math.max(1.4, big / 240);
    const jag = (mul) => {
      let off = 0;
      return line.map((p, i) => {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
        let nx = -(b[1] - a[1]), ny = b[0] - a[0];
        const l = Math.hypot(nx, ny) || 1;
        nx /= l; ny /= l;
        off = off * 0.72 + (Math.random() * 2 - 1) * amp * mul;
        const o = off + (Math.random() * 2 - 1) * amp * 0.35 * mul;
        return [p[0] + nx * o, p[1] + ny * o];
      });
    };
    const toPath = (ps) => {
      const p = new Path2D();
      p.moveTo(ps[0][0], ps[0][1]);
      for (const q of ps) p.lineTo(q[0], q[1]);
      return p;
    };
    const main = jag(1);
    const inner = main.map(([x, y]) => [x + (Math.random() - 0.5) * amp * 0.8, y + (Math.random() - 0.5) * amp * 0.8]);
    return { path: toPath(main), inner: toPath(inner) };
  }

  function performTear(raw) {
    const t = tearing;
    let len = 0;
    for (let i = 1; i < raw.length; i++) len += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
    if (raw.length < 2 || len < Math.max(t.w, t.h) / 25) { hint('Drag across the picture to tear a piece off.', 2000); return; }

    const tl = tearLine(raw);
    const { w, h } = t;
    const bc = mkCanvas(w, h);
    const bctx = bc.getContext('2d', { willReadFrequently: true });
    bctx.lineWidth = Math.max(2, Math.max(w, h) / 500) + 1;
    bctx.lineJoin = 'round';
    bctx.lineCap = 'round';
    bctx.stroke(tl.path);
    const bar = bctx.getImageData(0, 0, w, h).data;

    // find the separate pieces left after cutting along the line
    const label = new Int32Array(w * h);
    const queue = new Int32Array(w * h);
    const sizes = [0];
    for (let i = 0; i < label.length; i++) {
      if (!t.mask[i] || label[i] || bar[i * 4 + 3]) continue;
      const L = sizes.length;
      let head = 0, tailQ = 0, size = 0;
      queue[tailQ++] = i;
      label[i] = L;
      while (head < tailQ) {
        const j = queue[head++];
        size++;
        const x = j % w;
        const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w];
        for (const q of nb) {
          if (q < 0 || q >= label.length || label[q] || !t.mask[q] || bar[q * 4 + 3]) continue;
          label[q] = L;
          queue[tailQ++] = q;
        }
      }
      sizes.push(size);
    }
    const kept = sizes.reduce((best, s, i) => (s > sizes[best] ? i : best), 1);
    const total = sizes.reduce((a, b) => a + b, 0);
    if (sizes.length < 3 || total - sizes[kept] < total * 0.004) {
      hint('Drag all the way across the picture to tear a piece off.', 2200);
      return;
    }

    t.history.push({ mask: t.mask.slice(), paths: t.paths.length });
    if (t.history.length > 25) t.history.shift();

    // the piece that comes off falls away
    const off = new Uint8Array(w * h);
    for (let i = 0; i < off.length; i++) off[i] = t.mask[i] && label[i] !== kept ? 1 : 0;
    dropPiece(off);

    for (let i = 0; i < t.mask.length; i++) t.mask[i] = label[i] === kept ? 1 : 0;
    t.paths.push(tl);
    drawRims();
    composeTear();
    drawTear();
  }

  function dropPiece(off) {
    const t = tearing;
    const m = mkCanvas(t.w, t.h);
    const mctx = m.getContext('2d');
    const id = mctx.createImageData(t.w, t.h);
    for (let i = 0; i < off.length; i++) id.data[i * 4 + 3] = off[i] ? 255 : 0;
    mctx.putImageData(id, 0, 0);
    const piece = mkCanvas(tearCanvas.width, tearCanvas.height);
    const pctx = piece.getContext('2d');
    const sx = tearCanvas.width / t.w;
    pctx.setTransform(sx, 0, 0, sx, 0, 0);
    pctx.drawImage(t.comp, 0, 0);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.drawImage(m, 0, 0);
    piece.className = 'tear-piece';
    piece.style.width = tearCanvas.style.width;
    piece.style.height = tearCanvas.style.height;
    piece.style.left = tearCanvas.offsetLeft + 'px';
    piece.style.top = tearCanvas.offsetTop + 'px';
    piece.style.setProperty('--spin', (Math.random() < 0.5 ? -1 : 1) * (12 + Math.random() * 20) + 'deg');
    tearStage.append(piece);
    piece.addEventListener('animationend', () => piece.remove(), { once: true });
  }

  function undoTear() {
    const t = tearing;
    const h = t && t.history.pop();
    if (!h) { hint('Nothing to undo.', 1000); return; }
    t.mask = h.mask;
    t.paths.length = h.paths;
    drawRims();
    composeTear();
    drawTear();
  }

  function resetTear() {
    const t = tearing;
    if (!t) return;
    t.mask = t.start.slice();
    t.paths = [];
    t.history = [];
    drawRims();
    composeTear();
    drawTear();
  }

  function closeTear() {
    tearing = null;
    tearCanvas.width = tearCanvas.height = 1;          // gives its memory back
    tearBackdrop.hidden = true;
    tearStage.querySelectorAll('.tear-piece').forEach((p) => p.remove());
  }

  async function finishTear() {
    const t = tearing;
    if (!t || t.finishing) return;
    t.finishing = true;             // a second click must not add the picture twice
    let x0 = t.w, y0 = t.h, x1 = -1, y1 = -1;
    for (let y = 0; y < t.h; y++) {
      for (let x = 0; x < t.w; x++) {
        if (!t.mask[y * t.w + x]) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) { closeTear(); return; }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const out = mkCanvas(bw, bh);
    out.getContext('2d').drawImage(t.comp, -x0, -y0);
    const c = await pictureNote(out);
    if (!c) { t.finishing = false; return; }
    closeTear();
    carryPicture(c);
  }

  /** Stores a canvas as a picture and makes a (loose) note for it. */
  async function pictureNote(canvas) {
    let dataUrl = canvas.toDataURL('image/webp', 0.9);
    if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/png');
    const id = uid();
    try {
      await putImage(id, dataUrl);
    } catch {
      hint('Could not store the picture on this device.', 3000);
      return null;
    }
    const k = 300 / Math.max(canvas.width, canvas.height);
    return cleanNote({
      id: uid(), text: '', paper: 'image', img: id, w: canvas.width * k, h: canvas.height * k,
      x: 0, y: 0, rot: Math.round((Math.random() * 4 - 2) * 10) / 10,
      pinned: false, status: 'active', createdAt: Date.now(), archivedAt: null,
    });
  }

  function carryPicture(c) {
    state.notes.push(c);
    const el = createNoteEl(c);
    el.classList.add('carried');
    carrying = c;
    followPointer();
    hint('Press + or − to resize it, then click to pin.', 0);
    save(false);
  }

  tearCanvas.addEventListener('pointerdown', (e) => {
    if (!tearing) return;
    e.preventDefault();
    tearCanvas.setPointerCapture(e.pointerId);
    tearing.path = [tearPoint(e)];
  });
  tearCanvas.addEventListener('pointermove', (e) => {
    if (!tearing || !tearing.path) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) tearing.path.push(tearPoint(ev));
    drawTear();
  });
  const endTearDrag = (e) => {
    if (!tearing || !tearing.path) return;
    const path = tearing.path;
    tearing.path = null;
    if (e.type === 'pointerup') performTear(path);
    drawTear();
  };
  tearCanvas.addEventListener('pointerup', endTearDrag);
  tearCanvas.addEventListener('pointercancel', endTearDrag);

  $('#tear-undo').addEventListener('click', undoTear);
  $('#tear-reset').addEventListener('click', resetTear);
  $('#tear-cancel').addEventListener('click', closeTear);
  $('#tear-done').addEventListener('click', () => { finishTear(); });
  addEventListener('resize', layoutTear);

  function onTearKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); closeTear(); }
    else if (e.key === 'Enter') { e.preventDefault(); finishTear(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undoTear(); }
  }

  function addPicture() {
    if (busy()) return;
    if (state.notes.length >= MAX_NOTES) { hint('The board is full. Archive or trash a few notes first.'); return; }
    fileInput.value = '';
    fileInput.click();
  }
  $('#tb-add').addEventListener('click', addPicture);
  $('#picture-stack').addEventListener('click', addPicture);

  fileInput.addEventListener('change', async () => {
    const bitmap = await openPicture(fileInput.files && fileInput.files[0]);
    if (!bitmap) return;
    if (busy()) { hint('Finish what you are doing first, then add the picture.', 2600); return; }
    startTear(bitmap);
  });

  async function openPicture(file) {
    if (!file) return null;
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) { hint('Pick a PNG, JPG, WebP, GIF or BMP picture.', 2600); return null; }
    if (file.size > MAX_FILE) { hint('That picture is too big (40 MB at most).', 2600); return null; }
    try { return await createImageBitmap(file); } catch {
      hint('That file could not be opened as a picture.', 2600);
      return null;
    }
  }

  /** Pasted and dropped pictures go straight to the board, without the tearing step. */
  async function addPictures(files, at) {
    const made = [];
    for (const file of files.slice(0, 10)) {
      if (state.notes.length + made.length >= MAX_NOTES) { hint('The board is full. Archive or trash a few notes first.'); break; }
      const bmp = await openPicture(file);
      if (!bmp) continue;
      const k = Math.min(1, TEAR_MAX / Math.max(bmp.width, bmp.height));
      const c = mkCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      const n = await pictureNote(c);
      if (n) made.push(n);
    }
    if (!made.length) return;
    if (made.length === 1 && !at && !busy()) { carryPicture(made[0]); return; }
    const spot = at || toBoard(innerWidth / 2, innerHeight / 2);
    batch(() => made.forEach((n, i) => {
      n.x = clamp(spot.x - n.w / 2 + i * 40, 0, BOARD_W - n.w);
      n.y = clamp(spot.y - 40 + i * 40, 0, BOARD_H - n.h);
      state.notes.push(n);
      createNoteEl(n);
      pinNote(n);
    }));
    hint(made.length === 1 ? 'Picture pinned.' : `${made.length} pictures pinned.`, 1600);
  }

  const pictureFiles = (dt) => [...((dt && dt.files) || [])].filter((f) => f.type.startsWith('image/'));
  addEventListener('paste', (e) => {
    if (isTyping(e.target) || busy()) return;
    const files = pictureFiles(e.clipboardData);
    if (files.length) { e.preventDefault(); addPictures(files, null); }
  });
  addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  addEventListener('drop', (e) => {
    e.preventDefault();
    if (busy()) return;
    const files = pictureFiles(e.dataTransfer);
    if (files.length) addPictures(files, toBoard(e.clientX, e.clientY));
    else hint('Drop a PNG, JPG, WebP, GIF or BMP picture here.', 2200);
  });

  // ------------------------------------------------------------------- zoom
  const zoomCenter = () => [innerWidth / 2, (innerHeight - 100) / 2];
  $('#zoom-in').addEventListener('click', () => zoomAt(...zoomCenter(), 1.2));
  $('#zoom-out').addEventListener('click', () => zoomAt(...zoomCenter(), 1 / 1.2));
  $('#zoom-reset').addEventListener('click', () => {
    const [cx, cy] = zoomCenter();
    zoomAt(cx, cy, 1 / state.view.s);
  });

  /** Shows every note and area at once. */
  function fitAll() {
    const boxes = state.notes.filter((n) => n.status === 'active')
      .map((n) => { const s = sizeOf(n); return [n.x, n.y - 30, n.x + s.w, n.y + s.h + 12]; })
      .concat(state.areas.map((a) => [a.x, a.y - 30, a.x + a.w, a.y + a.h]));
    if (!boxes.length) { hint('There are no notes on this board yet.', 1600); return; }
    const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
    const x1 = Math.max(...boxes.map((b) => b[2])), y1 = Math.max(...boxes.map((b) => b[3]));
    const top = $('#top-left').getBoundingClientRect().bottom + 12;
    const bottom = tray.getBoundingClientRect().top - 16;
    const v = state.view;
    v.s = clamp(Math.min((innerWidth - 48) / (x1 - x0), (bottom - top) / (y1 - y0)), MIN_ZOOM, 1.2);
    v.x = innerWidth / 2 - (x0 + x1) / 2 * v.s;
    v.y = (top + bottom) / 2 - (y0 + y1) / 2 * v.s;
    clampView();
    applyView();
    saveView();
  }
  $('#zoom-fit').addEventListener('click', fitAll);
  $('#undo-btn').addEventListener('click', undo);
  $('#redo-btn').addEventListener('click', redo);

  /** Moves the view to a note and makes it wave. */
  function showNote(n) {
    const s = sizeOf(n);
    centerView(n.x + s.w / 2, n.y + s.h / 2);
    applyView();
    saveView();
    const el = noteEls.get(n.id);
    if (!el) return;
    restart(el, 'flash');
    el.addEventListener('animationend', () => el.classList.remove('flash'), { once: true });
    el.focus({ preventScroll: true });
  }

  // Tabbing to a note outside the screen: move the view, not the page.
  viewport.addEventListener('scroll', () => { viewport.scrollTop = 0; viewport.scrollLeft = 0; });
  notesLayer.addEventListener('focusin', (e) => {
    const el = e.target.closest('.note');
    if (!el || !el.matches(':focus-visible') || gesture) return;
    viewport.scrollTop = 0; viewport.scrollLeft = 0;
    const r = el.getBoundingClientRect();
    if (r.left >= 0 && r.top >= 40 && r.right <= innerWidth && r.bottom <= tray.getBoundingClientRect().top) return;
    const n = getNote(el.dataset.id);
    if (n) { const s = sizeOf(n); centerView(n.x + s.w / 2, n.y + s.h / 2); applyView(); saveView(); }
  });

  // ----------------------------------------------------------------- dialogs
  // Every dialog and the way it closes with Esc or a click outside it.
  const modals = new Map();
  let focusBefore = null;
  const openModal = () => [...modals.keys()].find((m) => !m.hidden) || null;
  const behind = ['#viewport', '#tray', '#top-left', '#top-right', '#archive-panel', '#boards-panel', '#search-panel', '#help-panel'];

  function showModal(el, focusEl) {
    focusBefore = document.activeElement;
    el.hidden = false;
    for (const b of behind) $(b).inert = true;
    if (focusEl) focusEl.focus();
  }
  function hideModal(el) {
    if (el.hidden) return;
    el.hidden = true;
    for (const b of behind) $(b).inert = false;
    if (focusBefore && focusBefore.isConnected) focusBefore.focus({ preventScroll: true });
    focusBefore = null;
  }
  function closeModals() {
    for (let m = openModal(); m; m = openModal()) modals.get(m)();
  }
  function addModal(el, close) {
    modals.set(el, close);
    el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
  }
  modals.set(importBackdrop, closeImport);

  /** Asks for one line of text. Resolves to the text, or null when cancelled. */
  const askBackdrop = $('#ask-backdrop');
  const askInput = $('#ask-input');
  let askDone = null;
  function ask({ title, help = '', value = '', max = MAX_LABEL, type = 'text', placeholder = '', min = '', presets = [] }) {
    return new Promise((resolve) => {
      closePanels();
      askDone = resolve;
      $('#ask-title').textContent = title;
      $('#ask-help').textContent = help;
      askInput.type = type;
      askInput.min = min;
      askInput.maxLength = max;
      askInput.placeholder = placeholder;
      askInput.value = value;
      const box = $('#ask-presets');
      box.textContent = '';
      for (const p of presets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'plain-btn';
        b.textContent = p;
        b.addEventListener('click', () => finishAsk(p));
        box.append(b);
      }
      showModal(askBackdrop, askInput);
      if (type === 'text') askInput.select();
    });
  }
  function finishAsk(value) {
    const done = askDone;
    askDone = null;
    hideModal(askBackdrop);
    if (done) done(value);
  }
  addModal(askBackdrop, () => finishAsk(null));
  $('#ask-cancel').addEventListener('click', () => finishAsk(null));
  $('#ask-dialog').addEventListener('submit', (e) => { e.preventDefault(); finishAsk(askInput.value); });

  // -------------------------------------------------------------------- menu
  const menuEl = $('#menu');
  let menuFrom = null;

  function swatchButtons(current, choose) {
    return POSTITS.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (c === current ? ' selected' : '');
      b.dataset.color = c;
      b.title = c;
      b.setAttribute('aria-label', c);
      b.addEventListener('click', () => choose(c));
      return b;
    });
  }

  /** items: '-' for a line, { colors, pick }, or { label, key, danger, act, more }. more keeps the menu open. */
  function openMenu(title, items, x, y) {
    if (menuEl.hidden) menuFrom = document.activeElement;
    menuEl.textContent = '';
    const t = document.createElement('div');
    t.className = 'menu-title';
    t.textContent = title;
    menuEl.append(t);
    for (const it of items) {
      if (!it) continue;
      if (it === '-') { menuEl.append(document.createElement('hr')); continue; }
      if (it.pick) {
        const row = document.createElement('div');
        row.className = 'menu-colors';
        row.append(...swatchButtons(it.colors, (c) => { closeMenu(); it.pick(c); }));
        menuEl.append(row);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      if (it.danger) b.className = 'danger';
      b.append(it.label);
      if (it.key) { const k = document.createElement('kbd'); k.textContent = it.key; b.append(k); }
      b.addEventListener('click', () => { if (!it.more) closeMenu(); it.act(); });
      menuEl.append(b);
    }
    menuEl.hidden = false;
    menuEl.style.left = clamp(x, 8, Math.max(8, innerWidth - menuEl.offsetWidth - 8)) + 'px';
    menuEl.style.top = clamp(y, 8, Math.max(8, innerHeight - menuEl.offsetHeight - 8)) + 'px';
    menuEl.querySelector('button').focus();
  }
  function closeMenu() {
    if (menuEl.hidden) return;
    menuEl.hidden = true;
    if (menuFrom && menuFrom.isConnected) menuFrom.focus({ preventScroll: true });
    menuFrom = null;
  }
  function onMenuKey(e) {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); return; }
    const all = [...menuEl.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); all[(i + step + all.length) % all.length].focus(); }
  }
  addEventListener('pointerdown', (e) => { if (!menuEl.hidden && !menuEl.contains(e.target)) closeMenu(); }, true);
  menuEl.addEventListener('contextmenu', (e) => e.preventDefault());

  function editNote(n, el = noteEls.get(n.id)) {
    if (n.paper === 'image') pickUp(n);
    else openEditor({ paper: n.paper, text: n.text, noteId: n.id, draw: n.draw, fromRect: el.getBoundingClientRect() });
  }

  function openNoteMenu(n, x, y) {
    if (!n) return;
    if (picked.size > 1 && picked.has(n.id)) {
      openMenu(`${picked.size} notes`, [
        { colors: null, pick: (c) => recolor(pickedNotes(), c) },
        { label: 'Tag…', act: () => editTags(pickedNotes()) },
        { label: 'Copy', act: () => duplicate(pickedNotes()) },
        { label: 'Dismiss', act: () => stampAll(pickedNotes(), 'dismissed') },
        { label: 'Follow up', act: () => stampAll(pickedNotes(), 'followed') },
        '-',
        { label: 'Delete', key: 'Del', danger: true, act: () => trashAll(pickedNotes()) },
      ], x, y);
      return;
    }
    const strings = state.strings.filter((s) => (s.a === n.id || s.b === n.id) && ropeEnds(s));
    openMenu(noteTitle(n), [
      n.paper !== 'image' && POSTITS.includes(n.paper) && { colors: n.paper, pick: (c) => recolor([n], c) },
      { label: n.paper === 'image' ? 'Resize' : 'Edit', key: 'Enter', act: () => editNote(n) },
      { label: 'Write on the back', key: 'B', act: () => openBack(n) },
      { label: n.tags ? 'Tags…' : 'Add tags…', key: 'T', act: () => editTags([n]) },
      { label: n.remindAt ? 'Change the reminder' : 'Remind me', more: true, act: () => openRemindMenu(n, x, y) },
      strings.length && { label: `Strings (${strings.length})`, more: true, act: () => openStringList(n, strings, x, y) },
      '-',
      { label: 'Dismiss', act: () => stampAll([n], 'dismissed') },
      { label: 'Follow up', act: () => stampAll([n], 'followed') },
      '-',
      { label: 'Copy', act: () => duplicate([n]) },
      { label: picked.has(n.id) ? 'Unselect' : 'Select', key: 'Shift+click', act: () => togglePicked(n) },
      { label: 'Delete', key: 'Del', danger: true, act: () => trashAll([n]) },
    ], x, y);
  }

  // ------------------------------------------------------- actions on notes
  function recolor(notes, color) {
    const ok = notes.filter((n) => POSTITS.includes(n.paper));
    if (!ok.length) { hint('Only sticky notes change colour.', 1800); return; }
    for (const n of ok) { n.paper = color; updateNoteEl(n); }
    save();
  }

  function duplicate(notes) {
    if (state.notes.length + notes.length > MAX_NOTES) { hint('The board is full. Archive or trash a few notes first.'); return; }
    const copies = notes.map((n) => {
      const c = JSON.parse(JSON.stringify(n));
      delete c.remindAt;
      delete c.reviewedAt;
      return cleanNote({ ...c, id: uid(), x: n.x + 36, y: n.y + 36, createdAt: Date.now() });
    });
    batch(() => copies.forEach((c) => { state.notes.push(c); createNoteEl(c); pinNote(c); }));
    if (picked.size) { clearPicked(); copies.forEach((c) => setPicked(c, true)); updateMultiBar(); }
  }

  function trashAll(notes) {
    if (!notes.length) return;
    batch(() => notes.forEach(trashNote));
    if (notes.length > 1) hint(`${notes.length} notes thrown away. Undo brings them back.`, 2200);
  }

  function stampAll(notes, kind) {
    if (notes.length) batch(() => notes.forEach((n) => stampNote(n, kind, null)));
  }

  async function editTags(notes) {
    const known = [...new Set(state.notes.flatMap((n) => n.tags || []))];
    const one = notes.length === 1 ? notes[0] : null;
    const value = await ask({
      title: one ? 'Tags' : `Tag ${notes.length} notes`, max: 160, value: one && one.tags ? one.tags.join(', ') : '',
      placeholder: 'work, someday',
      help: 'Separate tags with commas.' + (known.length ? ' Already used: ' + known.slice(0, 12).join(', ') + '.' : ''),
    });
    if (value === null) return;
    const add = cleanTags(value.split(','));
    for (const n of notes) {
      const tags = one ? add : cleanTags([...(n.tags || []), ...add]);
      if (tags.length) n.tags = tags; else delete n.tags;
      updateNoteEl(n);
    }
    save();
  }

  // --------------------------------------------------------------- selection
  const multiBar = $('#multi-bar');
  const pickedNotes = () => state.notes.filter((n) => picked.has(n.id));

  /** Call updateMultiBar() after the last one: it measures the page, which is slow to do for every note. */
  function setPicked(n, on) {
    if (on) picked.add(n.id); else picked.delete(n.id);
    noteEls.get(n.id)?.classList.toggle('picked', on);
  }
  function togglePicked(n) { setPicked(n, !picked.has(n.id)); updateMultiBar(); }
  function clearPicked() {
    for (const id of picked) noteEls.get(id)?.classList.remove('picked');
    picked.clear();
    updateMultiBar();
  }
  function pickAll() {
    for (const n of state.notes) if (n.status === 'active') setPicked(n, true);
    updateMultiBar();
  }
  function updateMultiBar() {
    multiBar.hidden = !picked.size;
    $('#multi-count').textContent = `${picked.size} selected`;
    multiBar.style.bottom = (innerHeight - tray.getBoundingClientRect().top + 10) + 'px';
  }
  $('#multi-colors').append(...swatchButtons(null, (c) => recolor(pickedNotes(), c)));
  multiBar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || busy()) return;
    const notes = pickedNotes();
    if (b.dataset.act === 'clear') clearPicked();
    else if (b.dataset.act === 'tag') editTags(notes);
    else if (b.dataset.act === 'copy') duplicate(notes);
    else if (b.dataset.act === 'delete') trashAll(notes);
    else stampAll(notes, b.dataset.act);
  });

  function startMarquee(e) {
    const box = document.createElement('div');
    box.id = 'marquee';
    box.hidden = true;
    dragLayer.append(box);
    gesture = { type: 'marquee', id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, box, before: new Set(picked) };
    viewport.setPointerCapture(e.pointerId);
  }
  function moveMarquee() {
    const g = gesture;
    const l = Math.min(g.sx, pointer.x), t = Math.min(g.sy, pointer.y);
    const r = Math.max(g.sx, pointer.x), b = Math.max(g.sy, pointer.y);
    g.box.hidden = false;
    Object.assign(g.box.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
    const p = toBoard(l, t), q = toBoard(r, b);
    let changed = false;
    for (const n of state.notes) {
      if (n.status !== 'active') continue;
      const s = sizeOf(n);
      const inside = n.x < q.x && n.x + s.w > p.x && n.y < q.y && n.y + s.h > p.y;
      if (picked.has(n.id) !== (inside || g.before.has(n.id))) { setPicked(n, !picked.has(n.id)); changed = true; }
    }
    if (changed) updateMultiBar();
  }
  function endMarquee(g) { g.box.remove(); }

  // -------------------------------------------------------- keys on a note
  let nudgeTimer = 0;
  function onNoteKey(e) {
    const el = document.activeElement && document.activeElement.closest('.note');
    const n = el ? getNote(el.dataset.id) : null;
    const notes = picked.size ? pickedNotes() : (n ? [n] : []);
    if ((e.key === 'Delete' || e.key === 'Backspace') && notes.length) {
      e.preventDefault();
      trashAll(notes);
      return true;
    }
    const on = document.activeElement;
    if (on && on !== document.body && !n) return false;       // a button or an area has the keyboard
    const step = e.shiftKey ? 60 : 12;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by && notes.length) {
      e.preventDefault();
      for (const x of notes) moveNote(x, x.x + by[0], x.y + by[1]);
      save(false);
      clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(() => save(), 600);             // a run of presses is one undo step
      return true;
    }
    if (!n) return false;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (stringMode) {
        const r = el.getBoundingClientRect();
        pointer.x = r.left + r.width / 2; pointer.y = r.top + r.height;
        stringClick(n.id);
      } else editNote(n, el);
      return true;
    }
    const key = e.key.toLowerCase();
    if (key === 'b') { e.preventDefault(); openBack(n); return true; }
    if (key === 't') { e.preventDefault(); editTags(notes); return true; }
    if (key === 'm') { const r = el.getBoundingClientRect(); openNoteMenu(n, r.left + 30, r.top + 30); return true; }
    return false;
  }

  // ----------------------------------------------------------- string menus
  async function labelString(s) {
    const v = await ask({ title: 'Label this string', value: s.label || '', presets: ['leads to', 'blocks', 'needs', 'same idea'], help: 'Leave it empty to take the label off.' });
    if (v === null) return;
    const label = cleanLabel(v);
    if (label) s.label = label; else delete s.label;
    ropes.get(s.id)?.setLabel(label);
    wakeRopes();
    save();
  }

  function openStringMenu(id, x, y) {
    const s = state.strings.find((k) => k.id === id);
    if (!s) return;
    openMenu(s.label || 'String', [
      { label: s.label ? 'Change the label…' : 'Add a label…', act: () => labelString(s) },
      { label: 'Cut it', danger: true, act: () => cutString(s.id) },
    ], x, y);
  }

  function openStringList(n, strings, x, y) {
    openMenu('Strings to…', strings.map((s) => ({
      label: noteTitle(getNote(s.a === n.id ? s.b : s.a)).slice(0, 40) + (s.label ? ` (${s.label})` : ''),
      more: true, act: () => openStringMenu(s.id, x, y),
    })), x, y);
  }

  // ------------------------------------------------------------------- areas
  const areaBtn = $('#area-tool');
  const AREA_COLORS = { yellow: '#f3d86a', pink: '#f19bbf', blue: '#8fd1f0', green: '#b7e38a', orange: '#f5a25f', purple: '#c5a6f0' };

  function setAreaMode(on) {
    if (on === areaMode) return;
    areaMode = on;
    areaBtn.setAttribute('aria-pressed', String(on));
    document.body.classList.toggle('area-mode', on);
    hint(on ? 'Drag a box on the board to mark an area. Esc to stop.' : '', 0);
  }
  areaBtn.addEventListener('click', () => {
    if (busy()) return;
    if (!areaMode) {
      if (state.areas.length >= MAX_AREAS) { hint('That is enough areas for one board.', 2000); return; }
      exitStringMode();
      closePanels();
    }
    setAreaMode(!areaMode);
  });

  function areaEl(a) { return areasLayer.querySelector(`[data-id="${CSS.escape(a.id)}"]`); }

  function placeArea(el, a) {
    Object.assign(el.style, { left: a.x + 'px', top: a.y + 'px', width: a.w + 'px', height: a.h + 'px' });
  }

  function renderAreas() {
    areasLayer.textContent = '';
    for (const a of state.areas) {
      const el = document.createElement('div');
      el.className = 'area';
      el.dataset.id = a.id;
      el.dataset.color = a.color;
      const label = document.createElement('div');
      label.className = 'area-label';
      label.textContent = a.label;
      label.tabIndex = 0;
      label.setAttribute('role', 'button');
      label.setAttribute('aria-label', 'Area: ' + a.label);
      label.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); renameArea(a); }
        else if (e.key === 'Delete') { e.stopPropagation(); removeArea(a); }
      });
      const grip = document.createElement('div');
      grip.className = 'area-grip';
      grip.title = 'Drag to resize';
      el.append(label, grip);
      placeArea(el, a);
      areasLayer.append(el);
    }
  }

  function startArea(e) {
    const p = toBoard(e.clientX, e.clientY);
    const el = document.createElement('div');
    el.className = 'area live';
    el.dataset.color = settings.postit;
    areasLayer.append(el);
    gesture = { type: 'area-new', id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, p, el, box: null };
    viewport.setPointerCapture(e.pointerId);
  }

  function grabArea(e, el) {
    const a = state.areas.find((x) => x.id === el.dataset.id);
    if (!a) return;
    const p = toBoard(e.clientX, e.clientY);
    const inside = state.notes.filter((n) => {
      const s = sizeOf(n), cx = n.x + s.w / 2, cy = n.y + s.h / 2;
      return n.status === 'active' && cx > a.x && cx < a.x + a.w && cy > a.y && cy < a.y + a.h;
    });
    gesture = {
      type: e.target.closest('.area-grip') ? 'area-size' : 'area-move', id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false,
      p, area: a, from: { ...a }, notes: inside.map((n) => ({ note: n, x: n.x, y: n.y })),
    };
    viewport.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') longPress(e, () => { gesture = null; openAreaMenu(a.id, e.clientX, e.clientY); });
  }

  function moveArea() {
    const g = gesture;
    const q = toBoard(pointer.x, pointer.y);
    if (g.type === 'area-new') {
      const x = clamp(Math.min(g.p.x, q.x), 0, BOARD_W), y = clamp(Math.min(g.p.y, q.y), 0, BOARD_H);
      g.box = { x, y, w: clamp(Math.max(g.p.x, q.x), 0, BOARD_W) - x, h: clamp(Math.max(g.p.y, q.y), 0, BOARD_H) - y };
      placeArea(g.el, g.box);
      return;
    }
    const a = g.area, f = g.from;
    if (g.type === 'area-size') {
      a.w = Math.round(clamp(f.w + q.x - g.p.x, 160, BOARD_W - a.x));
      a.h = Math.round(clamp(f.h + q.y - g.p.y, 120, BOARD_H - a.y));
    } else {
      // the notes in the area travel with it
      a.x = Math.round(clamp(f.x + q.x - g.p.x, 0, BOARD_W - a.w));
      a.y = Math.round(clamp(f.y + q.y - g.p.y, 0, BOARD_H - a.h));
      for (const n of g.notes) if (getNote(n.note.id)) moveNote(n.note, n.x + a.x - f.x, n.y + a.y - f.y);
    }
    const el = areaEl(a);
    if (el) placeArea(el, a);
  }

  async function endArea(g, cancelled) {
    if (g.type !== 'area-new') {
      if (g.moved) save();
      else if (!cancelled && isDoubleTap('area:' + g.area.id, g.sx, g.sy)) renameArea(g.area);
      return;
    }
    g.el.remove();
    if (cancelled) return;
    if (!g.box || g.box.w < 80 || g.box.h < 80) { hint('Drag a bigger box to mark an area. Esc to stop.', 0); return; }
    setAreaMode(false);
    const a = cleanArea({ ...g.box, id: uid(), color: settings.postit });
    state.areas.push(a);
    renderAreas();
    save();
    renameArea(a, 'Name this area');
  }

  async function renameArea(a, title = 'Rename this area') {
    const v = await ask({ title, value: a.label });
    if (v === null || !cleanLabel(v) || !state.areas.includes(a)) return;
    a.label = cleanLabel(v);
    renderAreas();
    save();
  }

  function removeArea(a) {
    state.areas = state.areas.filter((x) => x !== a);
    renderAreas();
    save();
    hint('Area removed. Its notes stay. Undo brings it back.', 2200);
  }

  function openAreaMenu(id, x, y) {
    const a = state.areas.find((k) => k.id === id);
    if (!a) return;
    openMenu(a.label, [
      { colors: a.color, pick: (c) => { a.color = c; renderAreas(); save(); } },
      { label: 'Rename…', act: () => renameArea(a) },
      { label: 'Remove the area', danger: true, act: () => removeArea(a) },
    ], x, y);
  }

  // -------------------------------------------------------- back of the note
  const backBackdrop = $('#back-backdrop');
  const backText = $('#back-text');
  let backNote = null;
  let backChecks = [];

  function openBack(n) {
    if (busy()) return;
    if (backNote) return;
    exitStringMode();
    closeMenu();
    backNote = n.id;
    backChecks = (n.checks || []).map((c) => ({ ...c }));
    $('#back-front').textContent = 'On the front: ' + noteTitle(n);
    backText.value = n.details || '';
    $('#back-new').value = '';
    renderLinks();
    renderChecks();
    showModal(backBackdrop, backText);
  }

  function renderLinks() {
    const box = $('#back-links');
    box.textContent = '';
    const found = new Set(backText.value.match(/https?:\/\/[^\s<>"']+/gi) || []);
    for (const raw of [...found].slice(0, 20)) {
      let url;
      try { url = new URL(raw.replace(/[.,;:!?)\]]+$/, '')); } catch { continue; }
      const a = document.createElement('a');
      a.href = url.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Open ' + url.href;
      box.append(a);
    }
  }
  backText.addEventListener('input', renderLinks);

  function renderChecks() {
    const list = $('#back-checks');
    list.textContent = '';
    backChecks.forEach((c, i) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = c.done;
      const text = document.createElement('span');
      text.textContent = c.t;
      text.classList.toggle('done', c.done);
      box.addEventListener('change', () => { c.done = box.checked; text.classList.toggle('done', c.done); });
      label.append(box, text);
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.setAttribute('aria-label', 'Remove ' + c.t);
      del.addEventListener('click', () => { backChecks.splice(i, 1); renderChecks(); $('#back-new').focus(); });
      li.append(label, del);
      list.append(li);
    });
  }

  function addCheck() {
    const input = $('#back-new');
    const t = cleanText(input.value);
    if (!t) return;
    if (backChecks.length >= MAX_CHECKS) { hint('That checklist is full.', 1800); return; }
    backChecks.push({ t, done: false });
    input.value = '';
    renderChecks();
    $('#back-checks').scrollTop = 1e6;
  }
  $('#back-add').addEventListener('submit', (e) => { e.preventDefault(); addCheck(); });

  function closeBack() {
    addCheck();                       // a line still in the box counts
    const n = getNote(backNote);
    backNote = null;
    hideModal(backBackdrop);
    if (!n) return;
    const details = cleanLong(backText.value);
    if (details) n.details = details; else delete n.details;
    if (backChecks.length) n.checks = backChecks; else delete n.checks;
    updateNoteEl(n);
    if (archivePanel.classList.contains('open')) renderArchive();
    save();
  }
  addModal(backBackdrop, closeBack);
  $('#back-done').addEventListener('click', closeBack);

  // --------------------------------------------------------------- reminders
  function setReminder(n, at) {
    if (at) n.remindAt = at; else delete n.remindAt;
    updateNoteEl(n);
    save();
    updateReviewCount();
    hint(at ? `You will see it again on ${fmtDate(at)}.` : 'Reminder removed.', 2000);
  }
  /** 9 in the morning, some days from now. */
  function morning(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  }
  function openRemindMenu(n, x, y) {
    openMenu('Remind me', [
      { label: 'Tomorrow', act: () => setReminder(n, morning(1)) },
      { label: 'In a week', act: () => setReminder(n, morning(7)) },
      { label: 'In a month', act: () => setReminder(n, morning(30)) },
      { label: 'Pick a date…', act: () => pickReminder(n) },
      n.remindAt && { label: 'Remove the reminder', danger: true, act: () => setReminder(n, 0) },
    ], x, y);
  }
  async function pickReminder(n) {
    const t = new Date(morning(1));
    const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const v = await ask({ title: 'Remind me on', type: 'date', value: iso, min: iso });
    const m = v && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) setReminder(n, new Date(+m[1], +m[2] - 1, +m[3], 9).getTime());
  }

  const reviewBackdrop = $('#review-backdrop');
  let review = null;                 // { list, i }

  /** Reminders that are due: this board from memory, other boards from storage. */
  function dueNow() {
    const now = Date.now();
    const here = state.notes.filter((n) => n.status === 'active' && n.remindAt && n.remindAt <= now).map((note) => ({ note, board: boards.active, due: true }));
    const other = DESKTOP
      ? IB.dueReminders(now).filter((d) => d.boardId !== boards.active && boards.list.some((b) => b.id === d.boardId))
        .map((d) => ({ note: cleanNote(d.note), board: d.boardId, due: true })).filter((d) => d.note)
      : [];
    return here.concat(other);
  }
  function oldIdeas(minAge) {
    const seen = (n) => Math.max(n.createdAt, n.reviewedAt || 0);
    return state.notes.filter((n) => n.status === 'active' && !n.stamp && !n.remindAt && seen(n) <= Date.now() - minAge)
      .sort((a, b) => seen(a) - seen(b)).slice(0, REVIEW_SIZE).map((note) => ({ note, board: boards.active, due: false }));
  }
  const weeklyIdeas = () => (settings.review && Date.now() - settings.lastReview >= REVIEW_EVERY ? oldIdeas(REVIEW_AGE) : []);

  function updateReviewCount() {
    const k = dueNow().length + weeklyIdeas().length;
    const el = $('#review-count');
    el.hidden = !k;
    el.textContent = k > 99 ? '99+' : String(k);
    $('#review-btn').title = k ? `${k} idea${k === 1 ? '' : 's'} to look at again` : 'Look at older ideas again';
  }
  function tickReminders() {
    for (const n of state.notes) if (n.remindAt && n.status === 'active') updateNoteEl(n);
    updateReviewCount();
  }

  function openReview() {
    if (busy()) return;
    let list = dueNow().concat(weeklyIdeas());
    if (!list.length) list = oldIdeas(DAY);
    if (!list.length) { hint('No older ideas waiting. Everything here is new or stamped.', 2600); return; }
    exitStringMode();
    closePanels();
    review = { list, i: 0 };
    showModal(reviewBackdrop, $('#review-close'));
    renderReview();
  }

  function ago(ts) {
    const d = Math.floor((Date.now() - ts) / DAY);
    if (d < 1) return 'today';
    if (d < 14) return d === 1 ? 'yesterday' : `${d} days ago`;
    if (d < 60) return `${Math.round(d / 7)} weeks ago`;
    return `${Math.round(d / 30)} months ago`;
  }

  function renderReview() {
    const { list, i } = review;
    const { note, board: where, due } = list[i];
    const here = where === boards.active;
    const n = here ? getNote(note.id) : note;
    if (!n || n.status !== 'active') { nextReview(); return; }
    $('#review-title').textContent = due ? 'You asked to see this again' : 'Still a good idea?';
    $('#review-why').textContent = `Written ${ago(n.createdAt)}.` + (here ? '' : ` On the board “${boards.list.find((b) => b.id === where).name}”.`);
    $('#review-step').textContent = `${i + 1} of ${list.length}`;
    const box = $('#review-card');
    box.textContent = '';
    box.append(makeCard(n));
    const actions = $('#review-actions');
    actions.textContent = '';
    const add = (label, fn, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'plain-btn' + (primary ? ' primary' : '');
      b.textContent = label;
      b.addEventListener('click', fn);
      actions.append(b);
      return b;
    };
    if (!here) {
      add('Open that board', () => { closeReview(); switchBoard(where); const m = getNote(note.id); if (m) showNote(m); }, true).focus();
      add('Skip', nextReview);
      return;
    }
    add('Keep it', () => { delete n.remindAt; n.reviewedAt = Date.now(); updateNoteEl(n); save(); nextReview(); }, true).focus();
    add('Follow up', () => { file(n, 'followed'); nextReview(); });
    add('Dismiss', () => { file(n, 'dismissed'); nextReview(); });
    add('In a week', () => { setReminder(n, morning(7)); nextReview(); });
    add('Show it', () => { closeReview(); showNote(n); });
  }

  /** Straight to the archive, without the stamping animation. */
  function file(n, kind) {
    n.status = kind;
    n.archivedAt = Date.now();
    delete n.stamp;
    delete n.remindAt;
    noteEls.get(n.id)?.remove();
    noteEls.delete(n.id);
    if (picked.delete(n.id)) updateMultiBar();
    syncRopes();
    updateCounters(true);
    save();
  }

  function nextReview() {
    if (!review) return;
    review.i++;
    if (review.i >= review.list.length) { closeReview(); hint('All looked at.', 1600); } else renderReview();
  }
  function closeReview() {
    review = null;
    settings.lastReview = Date.now();
    saveSettings();
    hideModal(reviewBackdrop);
    updateReviewCount();
  }
  addModal(reviewBackdrop, closeReview);
  $('#review-close').addEventListener('click', closeReview);
  $('#review-btn').addEventListener('click', openReview);
  $('#export-img-top').addEventListener('click', () => $('#export-img-btn').click());
  $('#review-now').addEventListener('click', openReview);

  // Chrome and Edge offer to install the website as an app
  let installPrompt = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e;
    $('#install-group').hidden = false;
  });
  addEventListener('appinstalled', () => { $('#install-group').hidden = true; });
  $('#install-btn').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;                       // a prompt only works once
    $('#install-group').hidden = true;
  });
  $('#set-review').addEventListener('change', (e) => { settings.review = e.target.checked; saveSettings(); updateReviewCount(); });
  $('#set-tray').addEventListener('change', (e) => { DESKTOP?.setCloseToTray?.(e.target.checked); });

  // ------------------------------------------------------------------ search
  const searchPanel = $('#search-panel');
  const searchInput = $('#search-input');
  const searchBtn = $('#search-btn');
  const fold = (t) => t.toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

  function openSearch() {
    if (busy()) return;
    exitStringMode();
    closePanels('search');
    searchPanel.classList.add('open');
    searchPanel.setAttribute('aria-hidden', 'false');
    searchPanel.inert = false;
    searchBtn.setAttribute('aria-expanded', 'true');
    searched = new Map();
    renderSearch();
    searchInput.focus({ preventScroll: true });
    searchInput.select();
  }
  function closeSearch() {
    if (searchPanel.contains(document.activeElement)) document.activeElement.blur();
    searchPanel.classList.remove('open');
    searchPanel.setAttribute('aria-hidden', 'true');
    searched = new Map();
    searchBtn.setAttribute('aria-expanded', 'false');
  }

  // The other corkboards are read once each time the panel opens, not at every letter.
  let searched = new Map();
  function notesToSearch(id) {
    if (id === boards.active) return state.notes;
    if (!searched.has(id)) searched.set(id, parseBoard(readBoard(id)).notes);
    return searched.get(id);
  }

  function renderSearch() {
    const box = $('#search-results');
    const status = $('#search-status');
    box.textContent = '';
    const words = fold(searchInput.value).split(/\s+/).filter(Boolean);
    if (!words.length) {
      status.textContent = DESKTOP ? 'Looks through every corkboard and archive.' : 'Looks through the board and the archive.';
      return;
    }
    const found = [];
    for (const b of boards.list) {
      for (const n of notesToSearch(b.id)) {
        const hay = fold([noteTitle(n), n.details || '', ...(n.checks || []).map((c) => c.t), ...(n.tags || []).map((t) => '#' + t)].join(' '));
        if (words.every((w) => hay.includes(w))) found.push({ n, b });
      }
    }
    status.textContent = found.length ? `${found.length} note${found.length === 1 ? '' : 's'} found${found.length > 100 ? ', showing 100' : ''}.` : 'Nothing found.';
    for (const { n, b } of found.slice(0, 100)) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'result';
      item.dataset.color = POSTITS.includes(n.paper) ? n.paper : 'white';
      const t = document.createElement('span');
      t.textContent = noteTitle(n);
      const where = document.createElement('span');
      where.className = 'where';
      where.textContent = [
        n.status === 'active' ? 'On the board' : `Archive, ${STAMPS[n.status].toLowerCase()}`,
        boards.list.length > 1 ? b.name : '', ...(n.tags || []).map((x) => '#' + x),
      ].filter(Boolean).join(', ');
      item.append(t, where);
      item.addEventListener('click', () => goToResult(b.id, n.id));
      box.append(item);
    }
  }
  searchInput.addEventListener('input', renderSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !IB.composing(e)) $('#search-results .result')?.click();
  });
  searchBtn.addEventListener('click', () => { if (searchPanel.classList.contains('open')) closeSearch(); else openSearch(); });
  $('#search-close').addEventListener('click', closeSearch);

  function goToResult(boardId, noteId) {
    if (busy()) return;
    if (boardId !== boards.active) switchBoard(boardId);
    const n = getNote(noteId);
    if (!n) { hint('That note is gone.', 1600); return; }
    closeSearch();
    if (n.status === 'active') { showNote(n); return; }
    archiveFilter = 'all';
    document.querySelectorAll('#archive-tabs button').forEach((x) => x.classList.toggle('active', x.dataset.filter === 'all'));
    openArchive();
    const item = archiveList.querySelector(`[data-id="${CSS.escape(n.id)}"]`);
    if (item) { item.classList.add('found'); item.scrollIntoView({ block: 'center' }); }
  }

  // ------------------------------------------------------------------- help
  const helpPanel = $('#help-panel');
  const helpBtn = $('#help-btn');
  if (/^Mac|iPhone|iPad/.test(navigator.platform)) {
    helpPanel.querySelectorAll('kbd').forEach((el) => { if (el.textContent === 'Ctrl') el.textContent = '⌘'; });
  }

  function openHelp() {
    exitStringMode();
    closePanels('help');
    helpPanel.classList.add('open');
    helpPanel.setAttribute('aria-hidden', 'false');
    helpBtn.setAttribute('aria-expanded', 'true');
  }
  function closeHelp() {
    helpPanel.classList.remove('open');
    helpPanel.setAttribute('aria-hidden', 'true');
    helpBtn.setAttribute('aria-expanded', 'false');
  }
  const toggleHelp = () => { if (helpPanel.classList.contains('open')) closeHelp(); else openHelp(); };
  helpBtn.addEventListener('click', () => { if (!busy()) toggleHelp(); });
  $('#help-close').addEventListener('click', closeHelp);

  // ------------------------------------------------------------------- tour
  // Shown once, on a brand new board. It only points at things, so skipping it loses nothing.
  const TOUR = [
    { title: 'Welcome', text: 'This is a board for catching ideas before they get away. Here is how it works, in five steps.' },
    { at: ['#postit-stack', '.stack.paper-white', '.wide-stacks'], title: 'Catch an idea', text: 'Click a paper, type your idea and press Enter. Then click the board to pin it.' },
    { at: ['.spools'], title: 'Connect ideas', text: 'Click a yarn, then two notes, to tie them together.' },
    { at: ['.stamp[data-stamp="dismissed"]', '.stamp[data-stamp="followed"]'], title: 'Decide later', text: 'Drag a stamp onto a note when you know what to do with it. It moves to the archive.' },
    { at: ['#notes .note'], title: 'There is more on a note', text: 'Right-click a note, or hold it on a touch screen, for colours, tags, reminders and its back.' },
    { at: ['#help-btn'], title: 'That is all', text: 'Everything else is explained here, and you can see this tour again.' },
  ];
  const tourEl = $('#tour');
  const tourSpot = $('#tour-spot');
  const tourCard = $('#tour-card');
  let tourAt = 0;

  function placeTour() {
    if (tourEl.hidden) return;
    const rects = (TOUR[tourAt].at || []).map((q) => document.querySelector(q)).filter(Boolean)
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight);
    const w = tourCard.offsetWidth, h = tourCard.offsetHeight, gap = 16;
    let x = (innerWidth - w) / 2, y = (innerHeight - h) / 2;
    tourSpot.classList.toggle('nothing', !rects.length);
    if (rects.length) {
      const l = Math.min(...rects.map((r) => r.left)) - 8, t = Math.min(...rects.map((r) => r.top)) - 8;
      const r = Math.max(...rects.map((o) => o.right)) + 8, b = Math.max(...rects.map((o) => o.bottom)) + 8;
      Object.assign(tourSpot.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
      x = (l + r - w) / 2;
      y = b + gap + h < innerHeight ? b + gap : t - gap - h;
    }
    const inside = (v, size, full) => Math.max(12, Math.min(v, full - size - 12));
    tourCard.style.left = inside(x, w, innerWidth) + 'px';
    tourCard.style.top = inside(y, h, innerHeight) + 'px';
  }

  function showTourStep(i) {
    tourAt = i;
    const last = i === TOUR.length - 1;
    $('#tour-title').textContent = TOUR[i].title;
    $('#tour-text').textContent = TOUR[i].text;
    $('#tour-step').textContent = i ? `${i} of ${TOUR.length - 1}` : '';
    $('#tour-back').hidden = i === 0;
    $('#tour-skip').hidden = last;
    $('#tour-next').textContent = last ? 'Done' : i ? 'Next' : 'Show me';
    placeTour();
    $('#tour-next').focus();
  }
  function startTour() {
    if (busy()) return;
    closePanels();
    showModal(tourEl);
    showTourStep(0);
  }
  const closeTour = () => hideModal(tourEl);
  modals.set(tourEl, closeTour);            // not addModal: a click beside the card should not end it
  $('#tour-skip').addEventListener('click', closeTour);
  $('#tour-back').addEventListener('click', () => showTourStep(tourAt - 1));
  $('#tour-next').addEventListener('click', () => { if (tourAt < TOUR.length - 1) showTourStep(tourAt + 1); else closeTour(); });
  $('#tour-again').addEventListener('click', startTour);
  addEventListener('resize', placeTour);
  document.fonts.addEventListener('loadingdone', placeTour);

  // ----------------------------------------------------------- full backups
  const backupFile = $('#backup-file');
  const restoreBackdrop = $('#restore-backdrop');
  let restoring = null;

  async function saveBackup() {
    if (saveTimer) saveNow();
    const text = await IB.makeBackup();
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    download(new Blob([text], { type: 'application/json' }), `idea-board-backup-${stamp}.json`);
  }
  $('#backup-save').addEventListener('click', () => {
    saveBackup().then(() => hint('Backup saved.', 1800), () => hint('Could not make the backup.', 2600));
  });
  $('#backup-folder').addEventListener('click', () => DESKTOP.openBackups());
  $('#backup-restore').addEventListener('click', () => { backupFile.value = ''; backupFile.click(); });
  backupFile.addEventListener('change', async () => {
    const f = backupFile.files && backupFile.files[0];
    if (!f) return;
    let res;
    try { res = IB.readBackup(await f.text()); } catch { res = { ok: false, msg: 'That file could not be opened.' }; }
    if (!res.ok) { hint(res.msg, 3500); return; }
    if (busy()) return;
    closePanels();
    restoring = res;
    $('#restore-info').textContent = `It holds ${res.summary}.`;
    showModal(restoreBackdrop, $('#restore-cancel'));
  });
  function closeRestore() { restoring = null; hideModal(restoreBackdrop); }
  addModal(restoreBackdrop, closeRestore);
  $('#restore-cancel').addEventListener('click', closeRestore);
  $('#restore-go').addEventListener('click', async () => {
    const b = restoring;
    if (!b) return;
    restoring = null;                   // one click only
    try {
      await saveBackup();
      await IB.restoreBackup(b);
    } catch {
      closeRestore();
      hint('The backup could not be restored. Nothing was changed.', 4000);
      return;
    }
    hint('Restored. Opening it…', 0);
    setTimeout(() => location.replace('/'), 800);      // gives the safety backup time to download
  });
  $('#damaged-save').addEventListener('click', () => {
    const out = {};
    for (const k of IB.damagedKeys()) out[k] = localStorage.getItem(k);
    download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), 'idea-board-damaged-data.json');
  });

  // --------------------------------------------------------------- keyboard
  addEventListener('keydown', (e) => {
    if (tearing) { onTearKey(e); return; }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (editing) {
      const onButton = !!e.target.closest?.('button');
      if (e.target !== editorText && IB.isWriting(e) && !(onButton && e.key === ' ')) {
        // writing always goes to the note, also while the pencil is on
        if (drawMode && !curStroke) setDrawMode(false);
        if (!drawMode) editorText.focus();
        return;
      }
      if (!drawMode) {                // the text box handles its own keys
        if (e.key === 'Escape') cancelEditor();
        else if (e.key === 'Enter' && e.target !== editorText && !onButton && !IB.composing(e)) { e.preventDefault(); finishEditor(); }
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); finishEditor(); }
      else if (e.key === 'Escape') { e.preventDefault(); cancelEditor(); }
      else if (mod && key === 'z') { e.preventDefault(); edStrokes.pop(); redrawEditorCanvas(); }
      return;
    }
    const modal = openModal();
    if (modal) {
      if (e.key === 'Escape' && !IB.composing(e)) { e.preventDefault(); modals.get(modal)(); }
      return;
    }
    if (!menuEl.hidden) { onMenuKey(e); return; }
    if (landing) return;
    if (mod && key === 'f') { e.preventDefault(); openSearch(); return; }

    if (mod && !e.altKey && (key === 'z' || key === 'y') && !isTyping(e.target)) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (e.key === 'Escape') {
      if (carrying) { dropCarried(); return; }
      if (stringMode) { exitStringMode(); return; }
      if (areaMode) { setAreaMode(false); return; }
      if (picked.size) { clearPicked(); return; }
      if (searchPanel.classList.contains('open')) { closeSearch(); return; }
      if (helpPanel.classList.contains('open')) { closeHelp(); return; }
      if (!settingsPanel.hidden) { closeSettings(); return; }
      if (archivePanel.classList.contains('open')) { closeArchive(); return; }
      if (boardsPanel.classList.contains('open')) { closeBoards(); return; }
    }
    if (isTyping(e.target)) return;
    if (mod && key === 'a' && !busy()) { e.preventDefault(); pickAll(); return; }
    if (mod) return;
    if (!busy() && onNoteKey(e)) return;

    const img = resizeTarget();
    if (img && ['+', '=', '-', '_'].includes(e.key)) {
      e.preventDefault();
      resizeImage(img, e.key === '-' || e.key === '_' ? 1 / 1.1 : 1.1);
      return;
    }
    if (e.key === '+' || e.key === '=') zoomAt(...zoomCenter(), 1.2);
    else if (e.key === '-') zoomAt(...zoomCenter(), 1 / 1.2);
    else if (e.key === '0') { const [cx, cy] = zoomCenter(); zoomAt(cx, cy, 1 / state.view.s); }
    else if (key === 'f' && !busy()) fitAll();
    else if (key === '/' && !busy()) { e.preventDefault(); openSearch(); }
    else if (key === '?' && !busy()) { e.preventDefault(); toggleHelp(); }
  });

  // stamps are keyboard-focusable; Enter stamps the selected notes
  document.querySelectorAll('.stamp').forEach((st) => st.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    if (busy()) return;
    if (picked.size) stampAll(pickedNotes(), st.dataset.stamp);
    else hint('Drag the stamp onto a note, or select notes first.', 2200);
  }));

  addEventListener('resize', () => { clampView(); applyView(); });

  // ---------------------------------------------------------------- startup
  /** Throws away every note element and string and draws the board again from state. */
  function rebuild() {
    buildGen++;
    const before = new Map(ropes);
    for (const r of ropes.values()) r.remove();
    ropes.clear();
    for (const r of falling) r.remove();
    falling.clear();
    if (tempRope) { tempRope.remove(); tempRope = null; }
    notesLayer.textContent = '';
    noteEls.clear();
    hoverId = null;
    for (const id of [...picked]) { const n = getNote(id); if (!n || n.status !== 'active') picked.delete(id); }
    for (const n of state.notes) if (n.status === 'active') createNoteEl(n);
    if (carrying) noteEls.get(carrying.id)?.classList.add('carried');
    if (gesture && gesture.type === 'note' && gesture.moved) gesture.group.forEach((g) => noteEls.get(g.note.id)?.classList.add('dragging'));
    renderAreas();
    updateMultiBar();
    syncRopes(before);
    updateCounters();
    trimImages();
    if (archivePanel.classList.contains('open')) renderArchive();
    if (boardsPanel.classList.contains('open')) renderBoards();
  }

  function start() {
    loadSettings();
    if (!settings.lastReview) { settings.lastReview = Date.now(); saveSettings(); }   // the first review comes after a week
    applySettings();
    loadBoards();
    if (DESKTOP) { boardsBtn.hidden = false; $('#backup-folder').hidden = !DESKTOP.openBackups; }
    const hadData = load();
    if (!hadData) {
      seedBoard();
      centerView(BOARD_W / 2 - 60, BOARD_H / 2 - 60);
    } else if (!state.view.x && !state.view.y) {
      centerView();
    }
    clampView();
    applyView();
    rebuild();
    resetHistory();
    updateBoardName();
    saveBoards();
    save(false);
    gcImages();
    updateReviewCount();
    setInterval(tickReminders, 60_000);
    document.fonts.ready.then(() => { for (const r of ropes.values()) if (r.label) r.setLabel(r.label); wakeRopes(); });
    if (new URLSearchParams(location.search).get('quick') === '1') {
      history.replaceState(null, '', '/');
      quickNote();
    } else if (!hadData) startTour();
    if (DESKTOP) {
      setTimeout(checkUpdates, 3000);
      setInterval(checkUpdates, 3_600_000);          // the app itself asks GitHub at most twice a day
    }
  }

  start();
})();
