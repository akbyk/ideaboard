'use strict';

/*
 * Idea Board scrapbook.
 * A book of two-page spreads. Notes, photos, stickers, washi tape, handwriting
 * and doodles are placed freely on the pages. Everything stays on this device:
 * the book in localStorage, photos in IndexedDB. User text is only ever set
 * with textContent / value.
 */
(() => {
  // ---------------------------------------------------------------- constants
  const PAGE_W = 640;
  const PAGE_H = 820;
  const SPREAD_W = PAGE_W * 2;
  const BOOK_KEY = 'ideaboard.scrapbook.v1';
  const SETTINGS_KEY = 'ideaboard.settings.v1';
  const MAX_SPREADS = 50;
  const MAX_ITEMS = 300;            // per spread
  const MAX_NOTE = 120;
  const MAX_CAPTION = 60;
  const MAX_FREE = 240;
  const MAX_TITLE = 40;
  const MAX_DOODLE_POINTS = 3000;     // per line
  const MAX_DRAWING_POINTS = 8000;    // per drawing (several lines)
  const MAX_LINES = 200;
  const JOIN_DISTANCE = 90;           // lines this close together belong to one drawing
  const DRAFT_KEY = 'ideaboard.scrapdraft.v1';
  const HISTORY_MAX = 80;
  const DRAW_UNIT = 10;
  const PHOTO_MAX = 1400;           // stored photo size, longest side in pixels
  const DOUBLE_TAP_MS = 350;

  const PAPERS = {
    yellow: { w: 200, h: 200 }, pink: { w: 200, h: 200 }, blue: { w: 200, h: 200 },
    green: { w: 200, h: 200 }, orange: { w: 200, h: 200 }, purple: { w: 200, h: 200 },
    white: { w: 232, h: 185 }, grid: { w: 420, h: 71 }, spiral: { w: 360, h: 132 },
  };
  const POSTITS = ['yellow', 'pink', 'blue', 'green', 'orange', 'purple'];
  const INKS = {
    black: '#2a2118',
    blue: '#1f4fa3',
    red: '#b3261e',
    green: '#1f7a43',
    brown: '#8a5229',
  };
  const STAMPS = { dismissed: 'DISMISSED', followed: 'FOLLOWED UP' };
  const FRAMES = ['polaroid', 'plain', 'none'];
  const TAPE_H = 34;
  const TAPES = [
    { name: 'rose stripes',  base: 'rgba(240,160,184,.86)', fg: 'rgba(255,255,255,.55)', kind: 'stripes' },
    { name: 'mint dots',     base: 'rgba(142,210,184,.86)', fg: 'rgba(255,255,255,.75)', kind: 'dots' },
    { name: 'kraft',         base: 'rgba(196,158,106,.88)', fg: 'rgba(110,74,36,.22)',   kind: 'plain' },
    { name: 'sky grid',      base: 'rgba(146,192,234,.84)', fg: 'rgba(255,255,255,.6)',  kind: 'grid' },
    { name: 'lemon',         base: 'rgba(250,222,104,.8)',  fg: 'rgba(255,255,255,.45)', kind: 'plain' },
    { name: 'ink diagonal',  base: 'rgba(58,58,70,.86)',    fg: 'rgba(255,255,255,.45)', kind: 'diag' },
    { name: 'coral check',   base: 'rgba(238,136,106,.82)', fg: 'rgba(255,255,255,.4)',  kind: 'check' },
    { name: 'lavender dots', base: 'rgba(192,166,234,.84)', fg: 'rgba(84,54,138,.35)',   kind: 'dots' },
  ];
  const TRAY_TAPES = [0, 1, 3, 6];
  const STICKER_SIZE = 110;

  // --------------------------------------------------------------- elements
  const $ = (sel) => document.querySelector(sel);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const desk = $('#desk');
  const stage = $('#stage');
  const spreadEl = $('#spread');
  const itemsEl = $('#items');
  const coverEl = $('#cover');
  const hintEl = $('#hint');
  const selBar = $('#sel-bar');
  const navPrev = $('#nav-prev');
  const navNext = $('#nav-next');
  const dragLayer = $('#drag-layer');

  const DESKTOP = window.ideaboardDesktop || null;
  if (DESKTOP) {
    document.documentElement.classList.add('desktop');
    if (DESKTOP.platform === 'darwin') document.documentElement.classList.add('mac');
  }

  // ---------------------------------------------------------------- helpers
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const isId = (v) => typeof v === 'string' && /^[a-z0-9-]{6,48}$/i.test(v);
  const has = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  const isTyping = (t) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const round1 = (v) => Math.round(v * 10) / 10;
  const turnTo = (deg) => round1((((deg + 180) % 360) + 360) % 360 - 180);   // always -180 to 180

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function oneLine(t, max) {
    return String(t || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  /** Free text keeps its line breaks (at most 8 lines). */
  function multiLine(t, max) {
    return String(t || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
      .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).slice(0, 8).join('\n').trim().slice(0, max);
  }

  /** Small seeded random numbers, so an item's tape always tears the same way. */
  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return () => {
      h += 0x6D2B79F5;
      let t = h;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  let hintTimer = 0;
  function hint(text, ms = 2600) {
    clearTimeout(hintTimer);
    if (!text) { hintEl.classList.remove('show'); return; }
    hintEl.textContent = text;
    hintEl.classList.add('show');
    if (ms > 0) hintTimer = setTimeout(() => hintEl.classList.remove('show'), ms);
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

  // --------------------------------------------------------------- settings
  // Shared with the corkboard: note font and sticky-note colour.
  const settings = { font: 'hand', postit: 'yellow', ink: 'black' };
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw || raw.length > 2000) return;
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return;
      if (['hand', 'dyslexic', 'regular'].includes(d.font)) settings.font = d.font;
      if (POSTITS.includes(d.postit)) settings.postit = d.postit;
      if (has(INKS, d.scrapInk)) settings.ink = d.scrapInk;
    } catch { /* defaults */ }
  }
  function saveSettings() {
    if (IB.frozen) return;
    let other = {};
    try { other = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { /* start fresh */ }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...other, postit: settings.postit, scrapInk: settings.ink }));
    } catch { /* ignore */ }
  }

  // ------------------------------------------------------------------ model
  let book = null;     // { title, at, spreads: [{ id, items: [] }] }

  function cleanTape(t) {
    if (!t || typeof t !== 'object') return null;
    const style = Math.round(num(t.style, 0));
    if (style < 0 || style >= TAPES.length) return null;
    return { style, layout: t.layout === 'corners' ? 'corners' : 'top' };
  }

  function cleanDraw(d, paper) {
    if (!Array.isArray(d)) return null;
    const W = PAPERS[paper].w * DRAW_UNIT, H = PAPERS[paper].h * DRAW_UNIT;
    const out = [];
    let total = 0;
    for (const s of d.slice(0, 300)) {
      if (!Array.isArray(s) || s.length < 2) continue;
      const pts = [];
      for (let i = 0; i + 1 < s.length && total < 6000; i += 2) {
        if (typeof s[i] !== 'number' || typeof s[i + 1] !== 'number' || !Number.isFinite(s[i]) || !Number.isFinite(s[i + 1])) { pts.length = 0; break; }
        pts.push(clamp(Math.round(s[i]), 0, W), clamp(Math.round(s[i + 1]), 0, H));
        total++;
      }
      if (pts.length >= 2) out.push(pts);
    }
    return out.length ? out : null;
  }

  function cleanItem(it) {
    if (!it || typeof it !== 'object' || !isId(it.id)) return null;
    const base = {
      id: it.id,
      type: it.type,
      x: round1(clamp(num(it.x, PAGE_W), -100, SPREAD_W + 100)),
      y: round1(clamp(num(it.y, PAGE_H / 2), -100, PAGE_H + 100)),
      rot: turnTo(num(it.rot, 0)),
      s: Math.round(clamp(num(it.s, 1), 0.2, 5) * 1000) / 1000,
    };
    switch (it.type) {
      case 'note': {
        const paper = has(PAPERS, it.paper) ? it.paper : 'yellow';
        const text = oneLine(it.text, MAX_NOTE);
        const draw = cleanDraw(it.draw, paper);
        if (!text && !draw) return null;
        const out = { ...base, paper, text, tape: cleanTape(it.tape) };
        if (draw) out.draw = draw;
        if (has(STAMPS, it.stamp)) out.stamp = it.stamp;
        return out;
      }
      case 'photo': {
        if (!isId(it.img)) return null;
        return {
          ...base, img: it.img,
          w: Math.round(clamp(num(it.w, 240), 40, 1200)), h: Math.round(clamp(num(it.h, 240), 40, 1200)),
          frame: FRAMES.includes(it.frame) ? it.frame : 'polaroid',
          caption: oneLine(it.caption, MAX_CAPTION),
          tape: cleanTape(it.tape),
        };
      }
      case 'sticker': {
        if (!STICKERS.includes(it.name)) return null;
        return { ...base, name: it.name };
      }
      case 'tape': {
        const style = Math.round(num(it.style, 0));
        if (style < 0 || style >= TAPES.length) return null;
        return { ...base, style, len: Math.round(clamp(num(it.len, 150), 40, 600)) };
      }
      case 'text': {
        const text = multiLine(it.text, MAX_FREE);
        if (!text) return null;
        return { ...base, text, ink: has(INKS, it.ink) ? it.ink : 'black', size: [26, 36, 52].includes(it.size) ? it.size : 36 };
      }
      case 'doodle': {
        // older books have one line per drawing, in pts
        const lines = Array.isArray(it.lines) ? it.lines.slice(0, MAX_LINES) : [it.pts];
        const w = Math.round(clamp(num(it.w, 10), 1, 4000)), h = Math.round(clamp(num(it.h, 10), 1, 4000));
        const out = [];
        let total = 0;
        for (const line of lines) {
          if (!Array.isArray(line) || line.length < 2) continue;
          const pts = [];
          for (let i = 0; i + 1 < line.length && pts.length < MAX_DOODLE_POINTS * 2 && total < MAX_DRAWING_POINTS; i += 2) {
            const a = line[i], b = line[i + 1];
            if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) break;
            pts.push(clamp(Math.round(a), 0, w), clamp(Math.round(b), 0, h));
            total++;
          }
          if (pts.length >= 2) out.push(pts);
        }
        if (!out.length) return null;
        return { ...base, lines: out, w, h, ink: has(INKS, it.ink) ? it.ink : 'black' };
      }
      default:
        return null;
    }
  }

  function cleanBook(d) {
    const out = { title: 'My idea scrapbook', at: -1, spreads: [] };
    if (d && typeof d === 'object') {
      out.title = oneLine(d.title, MAX_TITLE) || out.title;
      for (const sp of Array.isArray(d.spreads) ? d.spreads.slice(0, MAX_SPREADS) : []) {
        if (!sp || !isId(sp.id)) continue;
        const ids = new Set();
        const items = [];
        for (const it of Array.isArray(sp.items) ? sp.items.slice(0, MAX_ITEMS) : []) {
          const c = cleanItem(it);
          if (c && !ids.has(c.id)) { ids.add(c.id); items.push(c); }
        }
        out.spreads.push({ id: sp.id, items });
      }
      out.at = Math.round(clamp(num(d.at, -1), -1, Math.max(0, out.spreads.length - 1)));
    }
    if (!out.spreads.length) out.spreads.push({ id: uid(), items: [] });
    return out;
  }

  function welcomeBook() {
    const b = cleanBook(null);
    const it = (o) => ({ id: uid(), rot: 0, s: 1, ...o });
    b.spreads[0].items.push(
      it({ type: 'text', text: 'My idea\nscrapbook', ink: 'black', size: 52, x: 320, y: 170, rot: -3 }),
      it({ type: 'sticker', name: 'bulb', x: 500, y: 120, rot: 12 }),
      it({ type: 'note', paper: 'pink', text: 'Pick something from the tray below and click to stick it down', x: 300, y: 470, rot: -4, tape: { style: 0, layout: 'top' } }),
      it({ type: 'tape', style: 3, len: 170, x: 920, y: 120, rot: -8 }),
      it({ type: 'note', paper: 'white', text: 'Click an item to move, turn or resize it', x: 960, y: 330, rot: 3, tape: { style: 2, layout: 'corners' } }),
      it({ type: 'note', paper: 'spiral', text: 'Bring your best ideas over from the corkboard', x: 940, y: 590, rot: -2, tape: { style: 1, layout: 'top' } }),
      it({ type: 'sticker', name: 'arrow', x: 700, y: 520, rot: 150, s: 0.8 }),
    );
    return cleanBook({ ...b, at: -1 });
  }

  let lastRaw = null;            // what this tab last read from or wrote to storage
  let baseSnap = null;           // the same, cleaned: the starting point for merging with another tab

  function loadBook() {
    let raw = null;
    try { raw = localStorage.getItem(BOOK_KEY); } catch { /* storage is blocked */ }
    if (raw == null) { book = welcomeBook(); return; }
    let data = null;
    try { data = JSON.parse(raw); } catch {
      // never write an empty book over data that may still be rescued
      const moved = IB.setAside(BOOK_KEY, raw);
      setTimeout(() => hint(moved
        ? 'The scrapbook could not be read. The damaged data was set aside: on the corkboard, see Settings, Backup.'
        : 'The scrapbook could not be read, so nothing will be saved until it is fixed.', 9000), 300);
    }
    book = cleanBook(data);
    lastRaw = raw;
    baseSnap = JSON.stringify(book);
  }

  /** Takes in changes another tab has saved since this one last looked. */
  function mergeFromStorage() {
    let raw = null;
    try { raw = localStorage.getItem(BOOK_KEY); } catch { return; }
    if (raw == null || raw === lastRaw || baseSnap == null) return;
    let data;
    try { data = JSON.parse(raw); } catch { return; }
    const theirs = cleanBook(data);
    const base = JSON.parse(baseSnap);
    const before = snapshot();
    const here = book.at >= 0 ? book.spreads[book.at].id : null;
    if (book.title === base.title) book.title = theirs.title;
    book.spreads = IB.mergeList(base.spreads, book.spreads, theirs.spreads,
      (b, m, t) => { m.items = IB.mergeList(b.items, m.items, t.items); });
    if (!book.spreads.length) book.spreads.push({ id: uid(), items: [] });
    lastRaw = raw;
    baseSnap = JSON.stringify({ title: theirs.title, spreads: theirs.spreads });
    if (sameSnap(snapshot(), before)) return;
    if (here) {
      const i = book.spreads.findIndex((x) => x.id === here);
      book.at = i >= 0 ? i : Math.min(book.at, book.spreads.length - 1);
    }
    undoStack = [];
    redoStack = [];
    lastSnap = snapshot();
    if (gesture && !getItem(gesture.id)) gesture = null;
    if (!flipping) render();
  }

  let saveTimer = 0;
  let saveWarned = false;
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (IB.frozen) return;
    mergeFromStorage();
    const raw = JSON.stringify(book);
    try {
      localStorage.setItem(BOOK_KEY, raw);
      lastRaw = raw;
      baseSnap = raw;
      saveWarned = false;
    } catch (err) {
      if (saveWarned) return;
      saveWarned = true;
      const full = err && (err.name === 'QuotaExceededError' || err.code === 22);
      hint(full ? 'Storage is full, so the latest change was not saved. Remove some doodles or pages.' : 'Your browser is blocking storage, so the scrapbook will not be saved.', 6000);
    }
  }
  addEventListener('storage', (e) => { if (e.key === BOOK_KEY && !IB.frozen) mergeFromStorage(); });
  // coming back with the browser's Back button can revive an old copy of this page
  addEventListener('pageshow', (e) => { if (e.persisted && !IB.frozen) mergeFromStorage(); });
  addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

  // ---------------------------------------------------------------- history
  let undoStack = [];
  let redoStack = [];
  let lastSnap = null;
  const spreadPieces = IB.historyList();
  const snapshot = () => ({ title: book.title, spreads: spreadPieces(book.spreads) });
  const sameSnap = (a, b) => a.title === b.title && IB.samePieces(a.spreads, b.spreads);

  function recordHistory() {
    const s = snapshot();
    if (lastSnap !== null && !sameSnap(s, lastSnap)) {
      undoStack.push(lastSnap);
      if (undoStack.length > HISTORY_MAX) undoStack.shift();
      redoStack = [];
    }
    lastSnap = s;
  }

  function save(record = true) {
    if (record) recordHistory();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  }

  function restore(snap) {
    const old = book;
    book = cleanBook({ title: snap.title, spreads: IB.readPieces(snap.spreads), at: old.at });
    showChange(old);
    penItem = null;
    lastSnap = snapshot();
    select(null);
    render();
    save(false);
  }

  /** Turns to the pages an undo or redo changed, so it never happens out of sight. */
  function showChange(old) {
    const count = Math.max(old.spreads.length, book.spreads.length);
    for (let i = 0; i < count; i++) {
      const a = old.spreads[i], b = book.spreads[i];
      if (a && b && IB.same(a, b)) continue;
      book.at = Math.min(i, book.spreads.length - 1);
      if (a && b && a.id === b.id) {
        const it = b.items.find((x) => !a.items.some((y) => IB.same(x, y))) || a.items.find((x) => !b.items.some((y) => IB.same(x, y)));
        if (it) side = it.x > PAGE_W ? 'right' : 'left';
      }
      return;
    }
    if (old.title !== book.title) book.at = -1;
  }

  function undo() {
    if (busy()) return;
    recordHistory();
    if (!undoStack.length) { hint('Nothing to undo.', 1200); return; }
    redoStack.push(lastSnap);
    lastSnap = undoStack.pop();
    restore(lastSnap);
    hint('Undone.', 900);
  }

  function redo() {
    if (busy()) return;
    recordHistory();
    if (!redoStack.length) { hint('Nothing to redo.', 1200); return; }
    undoStack.push(lastSnap);
    lastSnap = redoStack.pop();
    restore(lastSnap);
    hint('Redone.', 900);
  }

  // ----------------------------------------------------------------- photos
  const photoSrc = new Map();
  const idbDo = IB.bookPhotos;
  const { DATA_URL_RE } = IB;

  async function getPhoto(id) {
    if (photoSrc.has(id)) return photoSrc.get(id);
    try {
      const v = await idbDo('readonly', (s) => s.get(id));
      if (typeof v === 'string' && DATA_URL_RE.test(v)) { photoSrc.set(id, v); return v; }
    } catch { /* ignore */ }
    return null;
  }

  async function putPhoto(id, dataUrl) {
    await idbDo('readwrite', (s) => s.put(dataUrl, id));
    photoSrc.set(id, dataUrl);
  }

  /** Keeps the photos of these pages and the ones next to them; others are read again when needed. */
  function trimPhotos() {
    const used = new Set(book.spreads.slice(Math.max(0, book.at - 1), book.at + 2).flatMap((sp) => sp.items.map((it) => it.img)));
    if (placing) used.add(placing.it.img);
    for (const id of photoSrc.keys()) if (!used.has(id)) photoSrc.delete(id);
  }

  /** Removes stored photos that no page uses any more (runs once at start). */
  function gcPhotos() {
    IB.cleanUp(idbDo, () => {
      const used = new Set();
      for (const sp of book.spreads) for (const it of sp.items) if (it.type === 'photo') used.add(it.img);
      return used;
    });
  }

  // ---------------------------------------------------------------- drawing
  function sizeClass(text) {
    const l = text.length;
    if (l <= 28) return 'sz-1';
    if (l <= 56) return 'sz-2';
    if (l <= 88) return 'sz-3';
    return 'sz-4';
  }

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

  /** Tape background: built as CSS for the page and drawn by hand for the PNG export. */
  function tapeCss(t) {
    const { base, fg, kind } = TAPES[t];
    switch (kind) {
      case 'stripes': return `repeating-linear-gradient(90deg, ${fg} 0 6px, transparent 6px 14px), ${base}`;
      case 'dots': return `radial-gradient(circle, ${fg} 0 2.3px, transparent 2.8px) 0 0 / 12px 12px, ${base}`;
      case 'grid': return `linear-gradient(${fg} 1px, transparent 1px) 0 0 / 10px 10px, linear-gradient(90deg, ${fg} 1px, transparent 1px) 0 0 / 10px 10px, ${base}`;
      case 'diag': return `repeating-linear-gradient(45deg, ${fg} 0 4px, transparent 4px 11px), ${base}`;
      case 'check': return `repeating-linear-gradient(0deg, ${fg} 0 8.5px, transparent 8.5px 17px), repeating-linear-gradient(90deg, ${fg} 0 8.5px, transparent 8.5px 17px), ${base}`;
      default: return `linear-gradient(${fg}, transparent 45%, ${fg}), ${base}`;
    }
  }

  /** Torn ends: a jagged outline for a strip of tape, the same every time for the same seed. */
  function tapeOutline(len, seed) {
    const r = seeded(seed);
    const pts = [];
    const steps = 7;
    for (let i = 0; i <= steps; i++) pts.push([round1(r() * 5), round1(TAPE_H * i / steps)]);
    for (let i = steps; i >= 0; i--) pts.push([round1(len - r() * 5), round1(TAPE_H * i / steps)]);
    return pts;
  }

  function makeTape(style, len, seed) {
    const el = document.createElement('div');
    el.className = 'sb-tape';
    el.style.width = len + 'px';
    el.style.height = TAPE_H + 'px';
    el.style.background = tapeCss(style);
    el.style.clipPath = `polygon(${tapeOutline(len, seed).map(([x, y]) => `${x}px ${y}px`).join(', ')})`;
    return el;
  }

  /** Where the tape strips go on an item: [cx, cy, length, rotation] in the item's own pixels. */
  function tapeSpots(it, w, h) {
    if (!it.tape) return [];
    const r = seeded(it.id + 't');
    if (it.tape.layout === 'corners') {
      const len = clamp(Math.min(w, h) * 0.5, 70, 120);
      return [[8, 8, len, -42 + r() * 8], [w - 8, 8, len, 42 - r() * 8]];
    }
    return [[w / 2 + (r() - 0.5) * w * 0.12, 2, clamp(w * 0.5 + 30, 90, 170), (r() - 0.5) * 12]];
  }

  function addTapes(el, it) {
    el.querySelectorAll(':scope > .sb-tape').forEach((t) => t.remove());
    if (!it.tape) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    tapeSpots(it, w, h).forEach(([cx, cy, len, rot], i) => {
      const t = makeTape(it.tape.style, Math.round(len), it.id + i);
      t.style.left = (cx - len / 2) + 'px';
      t.style.top = (cy - TAPE_H / 2) + 'px';
      t.style.rotate = rot + 'deg';
      el.append(t);
    });
  }

  const STICKER_ART = new Map();
  for (const svg of $('#sticker-art').content.querySelectorAll('svg')) STICKER_ART.set(svg.dataset.name, svg);
  const STICKERS = [...STICKER_ART.keys()];

  function showPhoto(img, id) {
    const cached = photoSrc.get(id);
    if (cached) { img.src = cached; return; }
    getPhoto(id).then((src) => { if (src) img.src = src; else img.classList.add('missing'); });
  }

  function makeItemEl(it) {
    const el = document.createElement('div');
    el.className = 'sb-item sb-' + it.type;
    el.dataset.id = it.id;
    switch (it.type) {
      case 'note': {
        el.classList.add('paper-' + it.paper);
        const p = PAPERS[it.paper];
        el.style.width = p.w + 'px';
        el.style.height = p.h + 'px';
        const t = document.createElement('div');
        t.className = 'note-text ' + sizeClass(it.text);
        t.textContent = it.text;
        el.append(t);
        IB.fitText(t);
        if (it.draw) {
          const svg = document.createElementNS(SVG_NS, 'svg');
          svg.setAttribute('class', 'note-draw');
          svg.setAttribute('viewBox', `0 0 ${p.w * DRAW_UNIT} ${p.h * DRAW_UNIT}`);
          svg.setAttribute('preserveAspectRatio', 'none');
          for (const s of it.draw) {
            const path = document.createElementNS(SVG_NS, 'path');
            path.setAttribute('d', strokePath(s));
            svg.append(path);
          }
          el.append(svg);
        }
        if (it.stamp) {
          const ink = document.createElement('div');
          ink.className = 'ink ' + it.stamp;
          ink.textContent = STAMPS[it.stamp];
          el.append(ink);
        }
        break;
      }
      case 'photo': {
        el.classList.add('frame-' + it.frame);
        const img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.style.width = it.w + 'px';
        img.style.height = it.h + 'px';
        showPhoto(img, it.img);
        el.append(img);
        if (it.frame === 'polaroid') {
          const c = document.createElement('div');
          c.className = 'sb-caption';
          c.textContent = it.caption;
          el.append(c);
        }
        break;
      }
      case 'sticker': {
        const svg = STICKER_ART.get(it.name).cloneNode(true);
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('width', STICKER_SIZE);
        svg.setAttribute('height', STICKER_SIZE);
        el.append(svg);
        break;
      }
      case 'tape': {
        el.style.width = it.len + 'px';
        el.style.height = TAPE_H + 'px';
        const t = makeTape(it.style, it.len, it.id);
        el.append(t);
        break;
      }
      case 'text': {
        el.textContent = it.text;
        el.style.color = INKS[it.ink];
        el.style.fontSize = it.size + 'px';
        break;
      }
      case 'doodle': {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('width', it.w);
        svg.setAttribute('height', it.h);
        svg.setAttribute('viewBox', `0 0 ${it.w} ${it.h}`);
        for (const line of it.lines) {
          const path = document.createElementNS(SVG_NS, 'path');
          path.setAttribute('d', strokePath(line));
          path.setAttribute('stroke', INKS[it.ink]);
          svg.append(path);
        }
        el.append(svg);
        break;
      }
    }
    placeEl(el, it);
    return el;
  }

  function placeEl(el, it) {
    el.style.left = it.x + 'px';
    el.style.top = it.y + 'px';
    el.style.transform = `translate(-50%, -50%) rotate(${it.rot}deg) scale(${it.s})`;
  }

  // ----------------------------------------------------------------- layout
  let scale = 1;
  let side = 'left';             // on narrow screens only one page shows at a time
  let flipping = false;
  const isNarrow = () => innerWidth < 760;

  function spread() { return book.at >= 0 ? book.spreads[book.at] : null; }
  function getItem(id) { const sp = spread(); return sp ? sp.items.find((i) => i.id === id) : null; }
  function itemEl(id) { return itemsEl.querySelector(`.sb-item[data-id="${CSS.escape(id)}"]`); }

  function layout() {
    const narrow = isNarrow();
    document.body.classList.toggle('narrow', narrow);
    const trayH = $('#tray').getBoundingClientRect().height || 100;
    const top = (DESKTOP ? 36 : 0) + (narrow ? 64 : 62);
    const bottom = trayH + 46;
    const navW = narrow ? 10 : 78;
    const visW = book.at < 0 || narrow ? PAGE_W : SPREAD_W;
    const availW = innerWidth - navW * 2;
    const availH = Math.max(200, innerHeight - top - bottom);
    scale = Math.max(0.2, Math.min(availW / visW, availH / PAGE_H, 1.35));
    stage.style.width = visW + 'px';
    stage.style.height = PAGE_H + 'px';
    stage.style.left = Math.round((innerWidth - visW * scale) / 2) + 'px';
    stage.style.top = Math.round(top + (availH - PAGE_H * scale) / 2) + 'px';
    stage.style.transform = `scale(${scale})`;
    stage.classList.toggle('one-page', narrow && book.at >= 0);
    spreadEl.style.translate = narrow && book.at >= 0 && side === 'right' ? `${-PAGE_W}px 0` : '0 0';
    const pb = $('#page-bar');
    pb.style.top = Math.round(top + (availH + PAGE_H * scale) / 2 + 8) + 'px';
    updateSelUI();
  }

  function render() {
    const atCover = book.at < 0;
    coverEl.hidden = !atCover;
    spreadEl.hidden = atCover;
    $('#cover-title').textContent = book.title;
    if (!atCover) {
      itemsEl.textContent = '';
      for (const it of spread().items) {
        const el = makeItemEl(it);
        itemsEl.append(el);
        if (it.tape) addTapes(el, it);
      }
      if (placing) {                 // still in the hand, for example while the window is resized
        itemsEl.append(placing.el);
        if (placing.it.tape) addTapes(placing.el, placing.it);
      }
      if (stroke) itemsEl.append(stroke.svg);
      $('#no-left').textContent = String(book.at * 2 + 1);
      $('#no-right').textContent = String(book.at * 2 + 2);
    }
    const last = book.at >= book.spreads.length - 1;
    const narrow = isNarrow();
    navPrev.disabled = atCover;
    const adding = !atCover && last && (!narrow || side === 'right');
    navNext.classList.toggle('add', adding);
    navNext.disabled = adding && book.spreads.length >= MAX_SPREADS;
    navNext.setAttribute('aria-label', adding ? 'Add two new pages' : 'Next pages');
    navNext.title = adding ? 'Add two new pages' : '';
    const total = book.spreads.length * 2;
    $('#page-label').textContent = atCover
      ? book.title
      : narrow
        ? `Page ${book.at * 2 + (side === 'right' ? 2 : 1)} of ${total}`
        : `Pages ${book.at * 2 + 1}–${book.at * 2 + 2} of ${total}`;
    const rm = $('#remove-pages');
    rm.hidden = atCover || book.spreads.length < 2;
    rm.textContent = 'Remove these pages';
    rm.classList.remove('confirm');
    $('#rename-book').hidden = !atCover;
    $('#export-btn').disabled = atCover;
    if (selected && !getItem(selected)) selected = null;
    if (selected) select(selected);
    trimPhotos();
    layout();
  }

  // ------------------------------------------------------------- page turns
  function halfOf(src, from, width) {
    // a clipped copy of part of the open book, used only for the turning animation
    const box = document.createElement('div');
    box.className = 'flip-half';
    const c = src.cloneNode(true);
    c.removeAttribute('id');
    c.hidden = false;
    c.style.translate = '0 0';
    c.style.clipPath = '';
    c.style.visibility = '';
    c.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
    c.querySelectorAll('.sel-handle, .doodle-live').forEach((e) => e.remove());
    c.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
    c.style.position = 'absolute';
    c.style.left = -from + 'px';
    c.style.top = '0';
    c.style.width = width + 'px';
    box.append(c);
    return box;
  }

  function face(content, back) {
    const f = document.createElement('div');
    f.className = 'flip-face' + (back ? ' back' : '');
    if (content) f.append(content);
    const shade = document.createElement('div');
    shade.className = 'flip-shade';
    f.append(shade);
    return f;
  }

  /**
   * Turns a page. dir +1 = forward, -1 = back. change() moves the book to its new place.
   * The old half pages and the new half page are copies; the real pages sit underneath.
   */
  function turn(dir, change, toCover = false) {
    if (flipping) return;
    select(null);
    closeSheet();
    penItem = null;
    const fromCover = book.at < 0;
    const oldSpread = fromCover ? null : spreadEl;
    const oldLeft = oldSpread ? halfOf(oldSpread, 0, SPREAD_W) : null;
    const oldRight = oldSpread ? halfOf(oldSpread, PAGE_W, SPREAD_W) : halfOf(coverEl, 0, PAGE_W);
    const closing = toCover;

    if (isNarrow() || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      change();
      render();
      stage.animate([{ opacity: 0.2, translate: `${dir * 40}px 0` }, { opacity: 1, translate: '0 0' }], { duration: 230, easing: 'ease-out' });
      return;
    }

    flipping = true;
    let back;
    if (closing) {
      back = halfOf(coverEl, 0, PAGE_W);
    } else {
      change();
      render();
      back = dir > 0 ? halfOf(spreadEl, 0, SPREAD_W) : halfOf(spreadEl, PAGE_W, SPREAD_W);
    }

    const layer = document.createElement('div');
    layer.className = 'flip-layer';
    const under = dir > 0 ? oldLeft : oldRight;
    if (under) {
      under.style.left = (dir > 0 ? 0 : PAGE_W) + 'px';
      layer.append(under);
    }
    const leaf = document.createElement('div');
    leaf.className = 'flip-leaf ' + (dir > 0 ? 'fwd' : 'bwd');
    leaf.append(face(dir > 0 ? oldRight : oldLeft, false), face(back, true));
    layer.append(leaf);
    stage.append(layer);

    if (closing) spreadEl.style.visibility = 'hidden';
    else spreadEl.style.clipPath = dir > 0 ? `inset(0 0 0 ${PAGE_W}px)` : `inset(0 ${PAGE_W}px 0 0)`;

    const anim = leaf.animate(
      [{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${dir > 0 ? -180 : 180}deg)` }],
      { duration: 720, easing: 'cubic-bezier(.45,.05,.35,1)' },
    );
    leaf.querySelectorAll('.flip-shade').forEach((s) => s.animate(
      [{ opacity: 0 }, { opacity: 0.45, offset: 0.5 }, { opacity: 0 }], { duration: 720, easing: 'ease-in-out' }));
    anim.onfinish = () => {
      layer.remove();
      spreadEl.style.clipPath = '';
      spreadEl.style.visibility = '';
      flipping = false;
      if (closing) { change(); render(); }
    };
  }

  function goTo(at, s = 'left') {
    book.at = at;
    side = s;
    saveView();
  }

  function saveView() { save(false); }

  /** byKey: the arrow keys only leaf through; new pages need the + button. */
  function next(byKey) {
    if (busy()) return;
    const last = book.at >= book.spreads.length - 1;
    if (book.at < 0) { turn(1, () => goTo(0)); return; }
    if (isNarrow() && side === 'left') { turn(1, () => { side = 'right'; }); return; }
    if (last && byKey) { hint('This is the last page. Press + to add new ones.', 1800); return; }
    if (last) { addPages(); return; }
    turn(1, () => goTo(book.at + 1));
  }

  function prev() {
    if (busy() || book.at < 0) return;
    if (isNarrow() && side === 'right') { turn(-1, () => { side = 'left'; }); return; }
    if (book.at === 0) { turn(-1, () => goTo(-1), true); return; }
    turn(-1, () => goTo(book.at - 1, 'right'));
  }

  function addPages() {
    if (book.spreads.length >= MAX_SPREADS) { hint('That is the last page of this scrapbook.', 2000); return; }
    book.spreads.push({ id: uid(), items: [] });
    save();
    turn(1, () => goTo(book.spreads.length - 1));
    hint('Two fresh pages.', 1400);
  }

  function removePages() {
    if (busy() || book.at < 0 || book.spreads.length < 2) return;
    book.spreads.splice(book.at, 1);
    book.at = Math.min(book.at, book.spreads.length - 1);
    side = 'left';
    save();
    select(null);
    render();
    hint('Pages removed. Ctrl+Z brings them back.', 2400);
  }

  navNext.addEventListener('click', () => next());
  navPrev.addEventListener('click', prev);
  coverEl.addEventListener('click', () => { if (!busy()) next(); });
  let rmArmed = 0;
  $('#remove-pages').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (!rmArmed) {
      b.textContent = 'Sure? Click again';
      b.classList.add('confirm');
      rmArmed = setTimeout(() => { rmArmed = 0; b.textContent = 'Remove these pages'; b.classList.remove('confirm'); }, 2500);
      return;
    }
    clearTimeout(rmArmed);
    rmArmed = 0;
    removePages();
  });
  addEventListener('resize', () => { if (!isNarrow()) side = 'left'; render(); });

  // -------------------------------------------------------------- selection
  let selected = null;
  let gesture = null;
  let placing = null;          // { it, el } following the pointer until it is stuck down
  let penOn = false;
  let erasing = null;          // { id, changed, x, y } while the eraser is rubbing
  let eraserOn = false;
  let penItem = null;          // id of the drawing the next line may join
  let exporting = false;
  let writing = null;          // open write dialog
  const pointer = { x: innerWidth / 2, y: innerHeight / 2, type: 'mouse' };

  function busy() { return !!(flipping || placing || gesture || writing || stroke || erasing || exporting); }

  function toSpread(cx, cy) {
    const r = spreadEl.getBoundingClientRect();
    const k = r.width / SPREAD_W || 1;
    return { x: (cx - r.left) / k, y: (cy - r.top) / k };
  }

  function select(id) {
    selected = id && getItem(id) ? id : null;
    itemsEl.querySelectorAll('.sb-item.selected').forEach((e) => e.classList.remove('selected'));
    itemsEl.querySelectorAll('.sel-handle').forEach((e) => e.remove());
    if (selected) {
      itemEl(selected)?.classList.add('selected');
      const h = document.createElement('div');
      h.className = 'sel-handle';
      h.title = 'Drag to turn and resize';
      itemsEl.append(h);
    }
    updateSelUI();
  }

  function updateSelUI() {
    const it = selected && getItem(selected);
    const el = it && itemEl(selected);
    if (!it || !el || placing) { selBar.hidden = true; return; }
    const w = el.offsetWidth * it.s, h = el.offsetHeight * it.s;
    const a = it.rot * Math.PI / 180;
    const hx = it.x + (w / 2) * Math.cos(a) - (h / 2) * Math.sin(a);
    const hy = it.y + (w / 2) * Math.sin(a) + (h / 2) * Math.cos(a);
    const handle = itemsEl.querySelector('.sel-handle');
    if (handle) {
      const size = 26 / scale;
      handle.style.width = handle.style.height = size + 'px';
      handle.style.left = (hx - size / 2) + 'px';
      handle.style.top = (hy - size / 2) + 'px';
    }
    const show = {
      edit: ['note', 'text', 'photo'].includes(it.type),
      tape: ['note', 'photo'].includes(it.type),
      color: (it.type === 'note' && POSTITS.includes(it.paper)) || ['text', 'doodle', 'tape'].includes(it.type),
      frame: it.type === 'photo',
    };
    selBar.querySelectorAll('button').forEach((b) => { b.hidden = has(show, b.dataset.act) && !show[b.dataset.act]; });
    const edit = selBar.querySelector('[data-act="edit"]');
    edit.textContent = it.type === 'photo' ? 'Caption' : 'Edit';
    selBar.hidden = false;
    const r = el.getBoundingClientRect();
    const bw = selBar.offsetWidth, bh = selBar.offsetHeight;
    let top = r.top - bh - 14;
    if (top < (DESKTOP ? 44 : 8)) top = r.bottom + 14;
    selBar.style.left = clamp(r.left + r.width / 2 - bw / 2, 8, innerWidth - bw - 8) + 'px';
    selBar.style.top = clamp(top, 8, innerHeight - bh - 120) + 'px';
  }

  function refreshItem(it) {
    const old = itemEl(it.id);
    const el = makeItemEl(it);
    if (old) old.replaceWith(el); else itemsEl.append(el);
    if (it.tape) addTapes(el, it);
    if (selected === it.id) select(it.id);
  }

  function selAction(act) {
    const sp = spread();
    const it = selected && getItem(selected);
    if (!it) return;
    switch (act) {
      case 'edit': editItem(it); return;
      case 'tape': {
        if (!it.tape) it.tape = { style: Math.floor(Math.random() * TAPES.length), layout: 'top' };
        else if (it.tape.layout === 'top') it.tape.layout = 'corners';
        else it.tape = null;
        break;
      }
      case 'color': {
        if (it.type === 'note') it.paper = POSTITS[(POSTITS.indexOf(it.paper) + 1) % POSTITS.length];
        else if (it.type === 'tape') it.style = (it.style + 1) % TAPES.length;
        else { const k = Object.keys(INKS); it.ink = k[(k.indexOf(it.ink) + 1) % k.length]; }
        break;
      }
      case 'frame': it.frame = FRAMES[(FRAMES.indexOf(it.frame) + 1) % FRAMES.length]; break;
      case 'front': sp.items.splice(sp.items.indexOf(it), 1); sp.items.push(it); itemsEl.append(itemEl(it.id)); save(); select(it.id); return;
      case 'back': sp.items.splice(sp.items.indexOf(it), 1); sp.items.unshift(it); itemsEl.prepend(itemEl(it.id)); save(); select(it.id); return;
      case 'copy': duplicate(it); return;
      case 'delete': removeItem(it); return;
    }
    refreshItem(it);
    save();
  }
  selBar.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (b) selAction(b.dataset.act);
  });
  selBar.addEventListener('pointerdown', (e) => e.stopPropagation());

  function removeItem(it) {
    const sp = spread();
    sp.items = sp.items.filter((x) => x !== it);
    const el = itemEl(it.id);
    select(null);
    if (el) {
      el.classList.add('peeled');
      el.addEventListener('animationend', () => el.remove(), { once: true });
    }
    save();
    hint('Removed. Ctrl+Z puts it back.', 1600);
  }

  function duplicate(it) {
    const sp = spread();
    if (sp.items.length >= MAX_ITEMS) { hint('These pages are full.', 1800); return; }
    const c = cleanItem({ ...JSON.parse(JSON.stringify(it)), id: uid(), x: it.x + 24, y: it.y + 24 });
    if (!c) return;
    sp.items.push(c);
    refreshItem(c);
    select(c.id);
    save();
  }

  // ---------------------------------------------------------------- placing
  function startPlacing(it) {
    if (book.at < 0) { goTo(0); render(); }
    const sp = spread();
    if (sp.items.length >= MAX_ITEMS) { hint('These pages are full. Turn to fresh pages.', 2200); return; }
    closeSheet();
    closeFromBoard();
    closePages();
    setTool(null);
    select(null);
    const c = cleanItem(it);
    if (!c) return;
    if (pointer.type !== 'mouse') {
      // touch: no pointer to follow, so it lands in the middle of the visible page
      const mid = isNarrow() ? (side === 'right' ? PAGE_W * 1.5 : PAGE_W / 2) : PAGE_W / 2 + (sp.items.length % 2) * PAGE_W;
      c.x = mid; c.y = PAGE_H / 2;
      sp.items.push(c);
      refreshItem(c);
      stickDown(c);
      return;
    }
    const el = makeItemEl(c);
    el.classList.add('placing');
    itemsEl.append(el);
    if (c.tape) addTapes(el, c);
    placing = { it: c, el };
    followPlacing();
    hint('Click to stick it down. Esc to put it back.', 0);
  }

  function followPlacing() {
    if (!placing) return;
    const p = toSpread(pointer.x, pointer.y);
    placing.it.x = round1(p.x);
    placing.it.y = round1(p.y);
    placeEl(placing.el, placing.it);
  }

  function stickDown(it) {
    const el = itemEl(it.id);
    if (el) {
      el.classList.add('stuck');
      el.addEventListener('animationend', () => el.classList.remove('stuck'), { once: true });
    }
    select(it.id);
    save();
  }

  function commitPlacing() {
    const { it, el } = placing;
    if (it.x < -40 || it.x > SPREAD_W + 40 || it.y < -40 || it.y > PAGE_H + 40) { hint('Move it onto a page first.', 1400); return; }
    placing = null;
    el.classList.remove('placing');
    spread().items.push(it);
    hint('');
    stickDown(it);
  }

  function cancelPlacing() {
    if (!placing) return;
    placing.el.remove();
    placing = null;
    hint('');
  }

  // -------------------------------------------------------------------- pen
  const penBtn = $('#pen-tool');
  let stroke = null;

  function setTool(name) {
    penOn = name === 'pen';
    eraserOn = name === 'eraser';
    penItem = null;
    penBtn.setAttribute('aria-pressed', String(penOn));
    eraserBtn.setAttribute('aria-pressed', String(eraserOn));
    document.body.classList.toggle('pen-on', penOn);
    document.body.classList.toggle('eraser-on', eraserOn);
    if (!name) return;
    select(null);
    closeSheet();
    hint(penOn ? 'Draw on the pages. Lines close together become one drawing. Esc to stop.' : 'Rub over pen lines to take them away. Esc to stop.', 2600);
  }
  const setPen = (on) => setTool(on ? 'pen' : null);
  const eraserBtn = $('#eraser-tool');
  for (const [btn, name] of [[penBtn, 'pen'], [eraserBtn, 'eraser']]) {
    btn.addEventListener('click', () => {
      if (busy()) return;
      if (book.at < 0) { goTo(0); render(); }
      setTool(btn.getAttribute('aria-pressed') === 'true' ? null : name);
    });
  }

  function renderInks() {
    for (const holder of [$('#inks'), $('#write-inks')]) {
      holder.textContent = '';
      for (const [name, color] of Object.entries(INKS)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ink-dot' + (name === settings.ink ? ' selected' : '');
        b.style.background = color;
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(name === settings.ink));
        b.setAttribute('aria-label', name + ' ink');
        b.addEventListener('click', () => { settings.ink = name; saveSettings(); renderInks(); if (holder.id === 'inks' && !penOn) setPen(true); });
        holder.append(b);
      }
    }
  }

  function startStroke(e) {
    const p = toSpread(e.clientX, e.clientY);
    const path = document.createElementNS(SVG_NS, 'svg');
    path.setAttribute('class', 'doodle-live');
    path.setAttribute('width', SPREAD_W);
    path.setAttribute('height', PAGE_H);
    const pe = document.createElementNS(SVG_NS, 'path');
    pe.setAttribute('stroke', INKS[settings.ink]);
    path.append(pe);
    itemsEl.append(path);
    stroke = { pts: [Math.round(p.x), Math.round(p.y)], svg: path, path: pe, id: e.pointerId };
    pe.setAttribute('d', strokePath(stroke.pts));
  }

  function moveStroke(e) {
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      if (stroke.pts.length >= MAX_DOODLE_POINTS * 2) break;
      const p = toSpread(ev.clientX, ev.clientY);
      const lx = stroke.pts[stroke.pts.length - 2], ly = stroke.pts[stroke.pts.length - 1];
      if (Math.hypot(p.x - lx, p.y - ly) >= 1.6) stroke.pts.push(Math.round(p.x), Math.round(p.y));
    }
    stroke.path.setAttribute('d', strokePath(stroke.pts));
  }

  function endStroke() {
    const s = stroke;
    stroke = null;
    s.svg.remove();
    const sp = spread();
    if (!sp) return;
    const last = penItem && getItem(penItem);
    if (last && joins(last, s.pts)) {
      const ox = last.x - last.w / 2, oy = last.y - last.h / 2;
      const lines = last.lines.map((l) => l.map((v, i) => Math.round(v + (i % 2 ? oy : ox))));
      const it = drawingFrom([...lines, s.pts], last.id, last.ink);
      if (it) { Object.assign(last, it); refreshItem(last); save(); return; }
    }
    if (sp.items.length >= MAX_ITEMS) { hint('These pages are full.', 1600); return; }
    const it = drawingFrom([s.pts], uid(), settings.ink);
    if (!it) return;
    sp.items.push(it);
    penItem = it.id;
    refreshItem(it);
    save();
  }

  /** A line joins the last drawing when it has the same ink, lies close by, and the drawing was not changed since. */
  function joins(it, pts) {
    if (it.type !== 'doodle' || it.ink !== settings.ink || it.s !== 1 || it.rot !== 0 || it.lines.length >= MAX_LINES) return false;
    if (it.lines.reduce((a, l) => a + l.length / 2, 0) + pts.length / 2 > MAX_DRAWING_POINTS) return false;
    const l = it.x - it.w / 2 - JOIN_DISTANCE, t = it.y - it.h / 2 - JOIN_DISTANCE;
    const right = it.x + it.w / 2 + JOIN_DISTANCE, b = it.y + it.h / 2 + JOIN_DISTANCE;
    for (let i = 0; i < pts.length; i += 2) if (pts[i] > l && pts[i] < right && pts[i + 1] > t && pts[i + 1] < b) return true;
    return false;
  }

  /** Makes a drawing item from lines in page coordinates. */
  function drawingFrom(lines, id, ink) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of lines) for (let i = 0; i < l.length; i += 2) {
      x0 = Math.min(x0, l[i]); x1 = Math.max(x1, l[i]);
      y0 = Math.min(y0, l[i + 1]); y1 = Math.max(y1, l[i + 1]);
    }
    const pad = 4;
    x0 -= pad; y0 -= pad;
    const w = x1 - x0 + pad, h = y1 - y0 + pad;
    return cleanItem({
      id, type: 'doodle', ink, w, h, x: x0 + w / 2, y: y0 + h / 2, rot: 0, s: 1,
      lines: lines.map((l) => l.map((v, i) => (i % 2 ? v - y0 : v - x0))),
    });
  }

  // ----------------------------------------------------------------- eraser
  function eraseAt(x, y) {
    const sp = spread();
    for (const it of [...sp.items]) {
      if (it.type !== 'doodle') continue;
      const a = -it.rot * Math.PI / 180;
      const dx = (x - it.x) / it.s, dy = (y - it.y) / it.s;
      const px = dx * Math.cos(a) - dy * Math.sin(a) + it.w / 2;
      const py = dx * Math.sin(a) + dy * Math.cos(a) + it.h / 2;
      const reach = 11 / it.s + 2;
      const left = it.lines.filter((l) => !touchesLine(l, px, py, reach));
      if (left.length === it.lines.length) continue;
      erasing.changed = true;
      if (left.length) { it.lines = left; refreshItem(it); }
      else { sp.items.splice(sp.items.indexOf(it), 1); itemEl(it.id)?.remove(); }
    }
  }

  function touchesLine(l, x, y, reach) {
    if (l.length === 2) return Math.hypot(l[0] - x, l[1] - y) <= reach;
    for (let i = 0; i + 3 < l.length; i += 2) {
      const vx = l[i + 2] - l[i], vy = l[i + 3] - l[i + 1];
      const k = clamp(((x - l[i]) * vx + (y - l[i + 1]) * vy) / (vx * vx + vy * vy || 1), 0, 1);
      if (Math.hypot(l[i] + vx * k - x, l[i + 1] + vy * k - y) <= reach) return true;
    }
    return false;
  }

  function moveEraser(e) {
    const p = toSpread(e.clientX, e.clientY);
    const steps = Math.max(1, Math.ceil(Math.hypot(p.x - erasing.x, p.y - erasing.y) / 7));
    for (let i = 1; i <= steps; i++) eraseAt(erasing.x + (p.x - erasing.x) * i / steps, erasing.y + (p.y - erasing.y) * i / steps);
    erasing.x = p.x; erasing.y = p.y;
  }

  // ---------------------------------------------------------------- pointer
  let lastTap = { id: null, t: 0 };

  addEventListener('pointermove', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.type = e.pointerType;
    if (placing) { followPlacing(); return; }
    if (stroke && e.pointerId === stroke.id) { moveStroke(e); return; }
    if (erasing && e.pointerId === erasing.id) { moveEraser(e); return; }
    if (!gesture || gesture.pid !== e.pointerId) return;
    const it = getItem(gesture.id);
    if (!it) return;
    const p = toSpread(e.clientX, e.clientY);
    if (gesture.type === 'move') {
      if (!gesture.moved && Math.hypot(e.clientX - gesture.cx, e.clientY - gesture.cy) < 4) return;
      gesture.moved = true;
      it.x = round1(clamp(gesture.ox + p.x - gesture.px, -60, SPREAD_W + 60));
      it.y = round1(clamp(gesture.oy + p.y - gesture.py, -60, PAGE_H + 60));
    } else {
      const a = Math.atan2(p.y - it.y, p.x - it.x);
      const d = Math.hypot(p.x - it.x, p.y - it.y);
      let rot = gesture.rot0 + (a - gesture.a0) * 180 / Math.PI;
      if (e.shiftKey) rot = Math.round(rot / 15) * 15;
      it.rot = turnTo(rot);
      it.s = Math.round(clamp(gesture.s0 * d / gesture.d0, 0.2, 5) * 1000) / 1000;
      gesture.moved = true;
    }
    placeEl(itemEl(it.id), it);
    updateSelUI();
  });

  // placing: any click sticks the item down
  addEventListener('pointerdown', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.type = e.pointerType;
    if (!placing) return;
    if (e.target.closest('#write-backdrop')) return;
    e.preventDefault();
    e.stopPropagation();
    followPlacing();
    commitPlacing();
  }, true);

  desk.addEventListener('pointerdown', (e) => {
    if (busy() || book.at < 0) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('.nav-btn, #page-bar')) return;
    closeSheet();
    if (penOn || eraserOn) {
      if (!e.target.closest('#stage')) return;
      e.preventDefault();
      desk.setPointerCapture(e.pointerId);
      if (eraserOn) {
        const at = toSpread(e.clientX, e.clientY);
        erasing = { id: e.pointerId, changed: false, x: at.x, y: at.y };
        eraseAt(at.x, at.y);
        return;
      }
      startStroke(e);
      return;
    }
    const p = toSpread(e.clientX, e.clientY);
    if (e.target.closest('.sel-handle') && selected) {
      const it = getItem(selected);
      gesture = {
        type: 'xform', id: it.id, pid: e.pointerId, moved: false,
        a0: Math.atan2(p.y - it.y, p.x - it.x), d0: Math.max(4, Math.hypot(p.x - it.x, p.y - it.y)),
        rot0: it.rot, s0: it.s,
      };
      desk.setPointerCapture(e.pointerId);
      return;
    }
    const el = e.target.closest('.sb-item');
    const it = el && getItem(el.dataset.id);
    if (!it) { select(null); return; }
    e.preventDefault();
    select(it.id);
    gesture = { type: 'move', id: it.id, pid: e.pointerId, moved: false, cx: e.clientX, cy: e.clientY, px: p.x, py: p.y, ox: it.x, oy: it.y };
    desk.setPointerCapture(e.pointerId);
  });

  function endPointer(e) {
    if (stroke && e.pointerId === stroke.id) { endStroke(); return; }
    if (erasing && e.pointerId === erasing.id) {
      const { changed } = erasing;
      erasing = null;
      if (changed) save();
      return;
    }
    if (!gesture || gesture.pid !== e.pointerId) return;
    const g = gesture;
    gesture = null;
    if (g.moved) { save(); updateSelUI(); return; }
    if (g.type === 'move' && e.type === 'pointerup') {
      const now = performance.now();
      if (lastTap.id === g.id && now - lastTap.t < DOUBLE_TAP_MS) {
        lastTap = { id: null, t: 0 };
        const it = getItem(g.id);
        if (it && ['note', 'text', 'photo'].includes(it.type)) editItem(it);
      } else {
        lastTap = { id: g.id, t: now };
      }
    }
  }
  addEventListener('pointerup', endPointer);
  addEventListener('pointercancel', endPointer);
  addEventListener('dragstart', (e) => e.preventDefault());
  desk.addEventListener('contextmenu', (e) => e.preventDefault());

  // ------------------------------------------------------------ write dialog
  const writeBackdrop = $('#write-backdrop');
  const writeText = $('#write-text');
  const writePaper = $('#write-paper');
  let writeSize = 36;
  const unfinished = new Map();   // text of a new note or writing that was cancelled, by kind

  function openWrite(opts) {
    writing = opts;
    setPen(false);
    $('#write-title').textContent = opts.title;
    writeText.value = opts.text || (opts.fresh && unfinished.get(opts.kind)) || '';
    writeText.maxLength = opts.max;
    writePaper.className = opts.paper ? 'on-paper paper-' + opts.paper : '';
    writeText.classList.toggle('free', opts.kind === 'text');
    $('#write-options').hidden = opts.kind !== 'text';
    writeSize = opts.size || 36;
    document.querySelectorAll('.size-opt').forEach((b) => b.classList.toggle('selected', Number(b.dataset.size) === writeSize));
    if (opts.kind === 'text') settings.ink = opts.ink || settings.ink;
    renderInks();
    writeText.style.color = opts.kind === 'text' ? INKS[settings.ink] : '';
    $('#write-help').textContent = opts.kind === 'text' ? 'Enter starts a new line. Ctrl+Enter or Done to finish.' : 'Enter or Done to finish.';
    writeBackdrop.hidden = false;
    writeText.focus();
    writeText.setSelectionRange(writeText.value.length, writeText.value.length);
    fitWriting();
  }

  function cancelWrite() {
    if (!writing) return;
    if (writing.fresh) {
      unfinished.set(writing.kind, writeText.value);
      if (writeText.value.trim()) hint('Kept for later. Start a new one to carry on.', 2200);
    }
    closeWrite();
  }

  const fitWriting = () => {
    writeText.style.removeProperty('--fit');
    if (writePaper.classList.contains('on-paper')) IB.fitText(writeText);
  };

  function closeWrite() {
    writeBackdrop.hidden = true;
    writing = null;
  }

  function finishWrite() {
    const w = writing;
    if (!w) return;
    const value = w.kind === 'text' ? multiLine(writeText.value, w.max) : oneLine(writeText.value, w.max);
    if (w.fresh) unfinished.delete(w.kind);
    closeWrite();
    w.done(value, { ink: settings.ink, size: writeSize });
  }

  writeBackdrop.addEventListener('keydown', (e) => {
    if (!writing || IB.composing(e)) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelWrite(); return; }
    const inBox = e.target === writeText;
    if (!inBox && IB.isWriting(e) && !(e.key === ' ' && e.target.closest('button'))) { writeText.focus(); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (inBox && writing.kind !== 'text'))) { e.preventDefault(); finishWrite(); }
  });
  writeText.addEventListener('input', () => {
    if (writing && writing.kind !== 'text' && /[\r\n]/.test(writeText.value)) writeText.value = writeText.value.replace(/[\r\n]+/g, ' ');
    fitWriting();
  });
  // a click on the edge of the paper must not take the cursor away
  writePaper.addEventListener('pointerdown', (e) => { if (e.target === writePaper) { e.preventDefault(); writeText.focus(); } });
  $('#write-ok').addEventListener('click', finishWrite);
  $('#write-cancel').addEventListener('click', cancelWrite);
  // a click outside finishes, as on the corkboard, so the text is never lost
  writeBackdrop.addEventListener('pointerdown', (e) => { if (e.target === writeBackdrop) { e.preventDefault(); finishWrite(); } });
  document.querySelectorAll('.size-opt').forEach((b) => b.addEventListener('click', () => {
    writeSize = Number(b.dataset.size);
    document.querySelectorAll('.size-opt').forEach((x) => x.classList.toggle('selected', x === b));
    writeText.focus();
  }));
  $('#write-inks').addEventListener('click', () => { writeText.style.color = INKS[settings.ink]; writeText.focus(); });

  const rndRot = (a) => Math.round((Math.random() * 2 - 1) * a * 10) / 10;
  const rndTape = () => ({ style: Math.floor(Math.random() * TAPES.length), layout: Math.random() < 0.7 ? 'top' : 'corners' });

  function newNote(paper) {
    openWrite({
      kind: 'note', title: 'Write a note', paper, max: MAX_NOTE, fresh: true,
      done: (text) => {
        if (!text) return;
        startPlacing({ id: uid(), type: 'note', paper, text, rot: rndRot(5), s: 1, tape: rndTape() });
      },
    });
  }

  function editItem(it) {
    if (it.type === 'note') {
      openWrite({ kind: 'note', itemId: it.id, title: 'Edit the note', paper: it.paper, text: it.text, max: MAX_NOTE,
        done: (text) => { if (!text && !it.draw) return; it.text = text; refreshItem(it); save(); } });
    } else if (it.type === 'text') {
      openWrite({ kind: 'text', itemId: it.id, title: 'Edit the writing', text: it.text, ink: it.ink, size: it.size, max: MAX_FREE,
        done: (text, o) => { if (!text) return; it.text = text; it.ink = o.ink; it.size = o.size; refreshItem(it); save(); } });
    } else if (it.type === 'photo') {
      openWrite({ kind: 'caption', itemId: it.id, title: 'Photo caption', text: it.caption, max: MAX_CAPTION,
        done: (text) => { it.caption = text; if (text && it.frame !== 'polaroid') it.frame = 'polaroid'; refreshItem(it); save(); } });
    }
  }

  // ------------------------------------------------------------------- tray
  const postitStack = $('#postit-stack');
  function renderSwatches() {
    document.querySelectorAll('.swatch').forEach((b) => {
      const on = b.dataset.color === settings.postit;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
    for (const c of POSTITS) postitStack.classList.toggle('paper-' + c, c === settings.postit);
    postitStack.dataset.paper = settings.postit;
  }
  document.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => {
    if (!POSTITS.includes(b.dataset.color)) return;
    settings.postit = b.dataset.color;
    saveSettings();
    renderSwatches();
  }));
  document.querySelectorAll('.stack').forEach((st) => st.addEventListener('click', () => {
    if (busy()) return;
    if (has(PAPERS, st.dataset.paper)) newNote(st.dataset.paper);
  }));

  const rolls = $('#tape-rolls');
  for (const t of TRAY_TAPES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tape-roll';
    b.title = TAPES[t].name + ' tape';
    b.setAttribute('aria-label', TAPES[t].name + ' washi tape');
    const ring = document.createElement('span');
    ring.className = 'roll-ring';
    ring.style.background = tapeCss(t);
    const tail = document.createElement('span');
    tail.className = 'roll-tail';
    tail.style.background = tapeCss(t);
    b.append(tail, ring);
    b.addEventListener('click', () => {
      if (busy()) return;
      startPlacing({ id: uid(), type: 'tape', style: t, len: 160, rot: rndRot(12), s: 1 });
    });
    rolls.append(b);
  }

  $('#text-tool').addEventListener('click', () => { if (!busy()) newText(); });
  function newText() {
    openWrite({
      kind: 'text', title: 'Write on the page', max: MAX_FREE, fresh: true, ink: settings.ink, size: 36,
      done: (text, o) => { if (text) startPlacing({ id: uid(), type: 'text', text, ink: o.ink, size: o.size, rot: rndRot(4), s: 1 }); },
    });
  }

  // stickers
  const sheet = $('#sticker-sheet');
  const stickerBtn = $('#sticker-tool');
  for (const name of STICKERS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sticker-pick';
    b.setAttribute('aria-label', name + ' sticker');
    const svg = STICKER_ART.get(name).cloneNode(true);
    svg.setAttribute('aria-hidden', 'true');
    b.append(svg);
    b.addEventListener('click', () => startPlacing({ id: uid(), type: 'sticker', name, rot: rndRot(14), s: 1 }));
    $('#sticker-grid').append(b);
  }
  function closeSheet() { sheet.hidden = true; stickerBtn.setAttribute('aria-expanded', 'false'); }
  stickerBtn.addEventListener('click', () => {
    if (busy()) return;
    if (!sheet.hidden) { closeSheet(); return; }
    setPen(false);
    sheet.hidden = false;
    stickerBtn.setAttribute('aria-expanded', 'true');
    const r = stickerBtn.getBoundingClientRect();
    sheet.style.left = clamp(r.left + r.width / 2 - sheet.offsetWidth / 2, 8, innerWidth - sheet.offsetWidth - 8) + 'px';
    sheet.style.bottom = (innerHeight - r.top + 12) + 'px';
  });
  document.addEventListener('pointerdown', (e) => {
    if (!sheet.hidden && !sheet.contains(e.target) && !stickerBtn.contains(e.target)) closeSheet();
  }, true);

  // photos
  const photoInput = $('#photo-file');
  function pickPhoto() {
    if (busy()) return;
    photoInput.value = '';
    photoInput.click();
  }
  $('#photo-tool').addEventListener('click', pickPhoto);
  $('#tb-add').addEventListener('click', pickPhoto);
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files && photoInput.files[0];
    if (file) addPhoto(file);
  });

  async function addPhoto(file) {
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) { hint('Pick a PNG, JPG, WebP, GIF or BMP picture.', 2600); return; }
    if (file.size > 40 * 1024 * 1024) { hint('That picture is too big (40 MB at most).', 2600); return; }
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { hint('That file could not be opened as a picture.', 2600); return; }
    const k = Math.min(1, PHOTO_MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k));
    c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    let url = c.toDataURL('image/webp', 0.88);
    if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/jpeg', 0.88);
    const id = uid();
    try { await putPhoto(id, url); } catch { hint('Could not store the photo on this device.', 3000); return; }
    if (busy()) { hint('Finish what you are doing first, then add the photo.', 2600); return; }
    const kk = 260 / Math.max(c.width, c.height);
    startPlacing({
      id: uid(), type: 'photo', img: id, w: Math.round(c.width * kk), h: Math.round(c.height * kk),
      frame: 'polaroid', caption: '', rot: rndRot(6), s: 1, tape: Math.random() < 0.5 ? rndTape() : null,
    });
  }

  // paste or drop a picture anywhere
  const pictureFile = (dt) => [...((dt && dt.files) || [])].find((f) => f.type.startsWith('image/'));
  addEventListener('paste', (e) => {
    if (isTyping(e.target) || busy()) return;
    const f = pictureFile(e.clipboardData);
    if (f) { e.preventDefault(); addPhoto(f); }
  });
  addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  addEventListener('drop', (e) => {
    e.preventDefault();
    if (busy()) return;
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.type = 'mouse';
    const f = pictureFile(e.dataTransfer);
    if (f) addPhoto(f); else hint('Drop a PNG, JPG, WebP, GIF or BMP picture here.', 2200);
  });

  // ------------------------------------------------------- from the corkboard
  const fromBoard = $('#from-board');
  const fbList = $('#from-board-list');
  let fbFilter = 'followed';

  function boardNotes() {
    let key = 'ideaboard.v1';
    try {
      const meta = JSON.parse(localStorage.getItem('ideaboard.boards.v1') || 'null');
      if (DESKTOP && meta && typeof meta.active === 'string' && meta.active !== 'main' && isId(meta.active)) key = 'ideaboard.board.' + meta.active;
    } catch { /* first board */ }
    try {
      const d = JSON.parse(localStorage.getItem(key) || 'null');
      return d && Array.isArray(d.notes) ? d.notes.filter((n) => n && n.paper !== 'image' && has(PAPERS, n.paper)) : [];
    } catch { return []; }
  }

  function renderFromBoard() {
    fbList.textContent = '';
    const notes = boardNotes().filter((n) => (fbFilter === 'active' ? n.status === 'active' : n.status === fbFilter));
    if (!notes.length) {
      const p = document.createElement('p');
      p.className = 'archive-empty';
      p.textContent = fbFilter === 'followed' ? 'No followed-up ideas yet.' : 'Nothing here.';
      fbList.append(p);
      return;
    }
    for (const n of notes.slice(0, 300)) {
      const text = oneLine(n.text, MAX_NOTE);
      const stamp = n.status !== 'active' ? n.status : (has(STAMPS, n.stamp) ? n.stamp : null);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'fb-card archive-card paper-' + n.paper;
      card.setAttribute('aria-label', 'Add "' + (text || 'drawing') + '" to the scrapbook');
      const t = document.createElement('div');
      t.className = 'note-text';
      t.textContent = text;
      card.append(t);
      IB.fitText(t);
      if (stamp) {
        const ink = document.createElement('div');
        ink.className = 'ink ' + stamp;
        ink.textContent = STAMPS[stamp];
        card.append(ink);
      }
      card.addEventListener('click', () => {
        const it = { id: uid(), type: 'note', paper: n.paper, text, draw: n.draw, rot: rndRot(5), s: 1, tape: rndTape() };
        if (stamp) it.stamp = stamp;
        startPlacing(it);
      });
      fbList.append(card);
    }
  }

  function closeFromBoard() {
    fromBoard.classList.remove('open');
    fromBoard.setAttribute('aria-hidden', 'true');
    $('#board-tool').setAttribute('aria-expanded', 'false');
  }
  $('#board-tool').addEventListener('click', () => {
    if (busy()) return;
    if (fromBoard.classList.contains('open')) { closeFromBoard(); return; }
    setPen(false);
    closeSheet();
    closePages();
    renderFromBoard();
    fromBoard.classList.add('open');
    fromBoard.setAttribute('aria-hidden', 'false');
    $('#board-tool').setAttribute('aria-expanded', 'true');
  });
  $('#from-board-close').addEventListener('click', closeFromBoard);
  document.querySelectorAll('#archive-tabs button').forEach((b) => b.addEventListener('click', () => {
    fbFilter = b.dataset.filter;
    document.querySelectorAll('#archive-tabs button').forEach((x) => x.classList.toggle('active', x === b));
    renderFromBoard();
  }));

  // ------------------------------------------------------------ book title
  $('#rename-book').addEventListener('click', () => {
    if (busy()) return;
    openWrite({ kind: 'title', title: 'Name the scrapbook', text: book.title, max: MAX_TITLE,
      done: (t) => { if (!t) return; book.title = t; save(); render(); } });
  });

  // ------------------------------------------------------------------ export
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

  function wrap(ctx, text, width) {
    const lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const test = line ? line + ' ' + word : word;
        if (ctx.measureText(test).width <= width || !line) {
          if (ctx.measureText(test).width > width && !line) {
            let chunk = '';
            for (const ch of word) {
              if (ctx.measureText(chunk + ch).width > width && chunk) { lines.push(chunk); chunk = ch; } else chunk += ch;
            }
            line = chunk;
          } else line = test;
        } else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    return lines;
  }

  function drawTapeOn(ctx, style, len, seed) {
    const t = TAPES[style];
    const pts = tapeOutline(len, seed);
    ctx.save();
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = t.base;
    ctx.fillRect(0, 0, len, TAPE_H);
    ctx.fillStyle = t.fg;
    ctx.strokeStyle = t.fg;
    if (t.kind === 'stripes') for (let x = 0; x < len; x += 14) ctx.fillRect(x, 0, 6, TAPE_H);
    else if (t.kind === 'dots') for (let y = 6; y < TAPE_H; y += 12) for (let x = 6; x < len; x += 12) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill(); }
    else if (t.kind === 'grid') { for (let x = 0; x < len; x += 10) ctx.fillRect(x, 0, 1, TAPE_H); for (let y = 0; y < TAPE_H; y += 10) ctx.fillRect(0, y, len, 1); }
    else if (t.kind === 'diag') { ctx.lineWidth = 4; for (let x = -TAPE_H; x < len + TAPE_H; x += 15.5) { ctx.beginPath(); ctx.moveTo(x, TAPE_H); ctx.lineTo(x + TAPE_H, 0); ctx.stroke(); } }
    else if (t.kind === 'check') { for (let x = 0; x < len; x += 17) ctx.fillRect(x, 0, 8.5, TAPE_H); for (let y = 0; y < TAPE_H; y += 17) ctx.fillRect(0, y, len, 8.5); }
    else { const g = ctx.createLinearGradient(0, 0, 0, TAPE_H); g.addColorStop(0, t.fg); g.addColorStop(0.45, 'transparent'); g.addColorStop(1, t.fg); ctx.fillStyle = g; ctx.fillRect(0, 0, len, TAPE_H); }
    ctx.restore();
  }

  async function drawItem(ctx, it, el, k) {
    const w = el.offsetWidth, h = el.offsetHeight;
    ctx.save();
    ctx.translate(it.x, it.y);
    ctx.rotate(it.rot * Math.PI / 180);
    ctx.scale(it.s, it.s);
    ctx.translate(-w / 2, -h / 2);
    const shadow = (blur, dy, a) => { ctx.shadowColor = `rgba(0,0,0,${a})`; ctx.shadowBlur = blur * k * it.s; ctx.shadowOffsetY = dy * k * it.s; };
    const noShadow = () => { ctx.shadowColor = 'transparent'; };

    if (it.type === 'note') {
      shadow(6, 3, 0.3);
      ctx.drawImage(await loadImg(`/assets/paper-${it.paper}.webp`), 0, 0, w, h);
      noShadow();
      const t = el.querySelector('.note-text');
      if (it.text && t) {
        const cs = getComputedStyle(t);
        const fs = parseFloat(cs.fontSize), lh = parseFloat(cs.lineHeight) || fs * 1.1;
        ctx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
        ctx.fillStyle = cs.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const lines = wrap(ctx, it.text, t.clientWidth);
        const y0 = t.offsetTop + (t.clientHeight - lines.length * lh) / 2;
        lines.forEach((l, i) => ctx.fillText(l, t.offsetLeft + t.clientWidth / 2, y0 + lh * (i + 0.5)));
      }
      if (it.draw) {
        ctx.save();
        ctx.scale(1 / DRAW_UNIT, 1 / DRAW_UNIT);
        ctx.lineWidth = 26; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = INKS.black;
        for (const s of it.draw) ctx.stroke(new Path2D(strokePath(s)));
        ctx.restore();
      }
      if (it.stamp) {
        ctx.save();
        ctx.translate(w / 2, h * 0.56);
        ctx.rotate(-14 * Math.PI / 180);
        ctx.globalAlpha = 0.82;
        ctx.globalCompositeOperation = 'multiply';
        const color = it.stamp === 'dismissed' ? '#b3261e' : '#1f7a43';
        ctx.font = '800 21px "Courier New", monospace';
        ctx.letterSpacing = '2px';
        const label = STAMPS[it.stamp];
        const bw = ctx.measureText(label).width + 26, bh = 33;
        ctx.strokeStyle = color; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 6); ctx.stroke();
        ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, 1, 1);
        ctx.restore();
      }
    } else if (it.type === 'photo') {
      const img = el.querySelector('img');
      const ir = { x: img.offsetLeft, y: img.offsetTop };
      if (it.frame !== 'none') { shadow(8, 4, 0.3); ctx.fillStyle = '#fbfaf6'; ctx.fillRect(0, 0, w, h); noShadow(); } else shadow(8, 4, 0.3);
      const src = await getPhoto(it.img);
      if (src) ctx.drawImage(await loadImg(src), ir.x, ir.y, it.w, it.h);
      noShadow();
      const cap = el.querySelector('.sb-caption');
      if (cap && it.caption) {
        const cs = getComputedStyle(cap);
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        ctx.fillStyle = cs.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(it.caption, cap.offsetLeft + cap.clientWidth / 2, cap.offsetTop + cap.clientHeight / 2, cap.clientWidth);
      }
    } else if (it.type === 'sticker') {
      const svg = el.querySelector('svg').cloneNode(true);
      svg.setAttribute('width', STICKER_SIZE * 3);
      svg.setAttribute('height', STICKER_SIZE * 3);
      const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      shadow(4, 2, 0.3);
      ctx.drawImage(await loadImg(src), 0, 0, w, h);
    } else if (it.type === 'tape') {
      drawTapeOn(ctx, it.style, it.len, it.id);
    } else if (it.type === 'text') {
      const cs = getComputedStyle(el);
      const fs = parseFloat(cs.fontSize), lh = parseFloat(cs.lineHeight) || fs * 1.1;
      ctx.font = `${cs.fontWeight} ${fs}px ${cs.fontFamily}`;
      ctx.fillStyle = INKS[it.ink];
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const pad = parseFloat(cs.paddingLeft) || 0;
      const lines = wrap(ctx, it.text, el.clientWidth - pad * 2 + 1);
      const y0 = (h - lines.length * lh) / 2;
      lines.forEach((l, i) => ctx.fillText(l, w / 2, y0 + lh * (i + 0.5)));
    } else if (it.type === 'doodle') {
      ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = INKS[it.ink];
      for (const line of it.lines) ctx.stroke(new Path2D(strokePath(line)));
    }

    if (it.tape) {
      noShadow();
      tapeSpots(it, w, h).forEach(([cx, cy, len, rot], i) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot * Math.PI / 180);
        ctx.translate(-Math.round(len) / 2, -TAPE_H / 2);
        drawTapeOn(ctx, it.tape.style, Math.round(len), it.id + i);
        ctx.restore();
      });
    }
    ctx.restore();
  }

  /** Draws a spread on a canvas. The items are laid out off screen first, to measure them. */
  async function renderSpread(at, k) {
    const sp = book.spreads[at];
    const holder = document.createElement('div');
    holder.className = 'render-holder';
    document.body.append(holder);
    const margin = 40;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((SPREAD_W + margin * 2) * k);
    canvas.height = Math.round((PAGE_H + margin * 2) * k);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.scale(k, k);
    const deskImg = await loadImg('/assets/desk.webp');
    const dp = ctx.createPattern(deskImg, 'repeat');
    ctx.fillStyle = dp;
    ctx.fillRect(0, 0, SPREAD_W + margin * 2, PAGE_H + margin * 2);
    ctx.translate(margin, margin);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 24 * k; ctx.shadowOffsetY = 8 * k;
    ctx.fillStyle = '#efe5cf';
    ctx.fillRect(0, 0, SPREAD_W, PAGE_H);
    ctx.restore();
    const pg = ctx.createPattern(await loadImg('/assets/page.webp'), 'repeat');
    ctx.fillStyle = pg;
    ctx.fillRect(0, 0, SPREAD_W, PAGE_H);
    const spine = ctx.createLinearGradient(PAGE_W - 60, 0, PAGE_W + 60, 0);
    spine.addColorStop(0, 'rgba(0,0,0,0)'); spine.addColorStop(0.45, 'rgba(70,45,20,.18)'); spine.addColorStop(0.5, 'rgba(50,30,10,.32)');
    spine.addColorStop(0.55, 'rgba(70,45,20,.18)'); spine.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = spine;
    ctx.fillRect(PAGE_W - 60, 0, 120, PAGE_H);
    ctx.save();
    ctx.beginPath(); ctx.rect(-20, -20, SPREAD_W + 40, PAGE_H + 40); ctx.clip();
    try {
      for (const it of sp.items) {
        const el = makeItemEl(it);
        holder.append(el);
        IB.fitNow();
        await drawItem(ctx, it, el, k);
        el.remove();
      }
    } finally { holder.remove(); }
    ctx.restore();
    ctx.font = '22px AlazSays, cursive';
    ctx.fillStyle = 'rgba(60,40,20,.55)';
    ctx.textAlign = 'center';
    ctx.fillText(String(at * 2 + 1), 40, PAGE_H - 26);
    ctx.fillText(String(at * 2 + 2), SPREAD_W - 40, PAGE_H - 26);
    return canvas;
  }

  const toBlob = (canvas, type, q) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('too big'))), type, q));
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Runs an export with the book locked, so pages cannot change half way. */
  async function runExport(work) {
    if (busy()) return;
    select(null);
    exporting = true;
    try {
      await document.fonts.ready;
      await work();
    } catch { hint('Could not make the file.', 2600); } finally { exporting = false; imgCache.clear(); trimPhotos(); }
  }

  $('#export-btn').addEventListener('click', () => runExport(async () => {
    const { at } = book;
    if (at < 0) return;
    hint('Making the picture…', 0);
    download(await toBlob(await renderSpread(at, 2.5), 'image/png'), `scrapbook-pages-${at * 2 + 1}-${at * 2 + 2}-${today()}.png`);
    hint(`Saved pages ${at * 2 + 1}–${at * 2 + 2} as a picture.`, 2200);
  }));

  async function renderCover() {
    const c = document.createElement('canvas');
    c.width = 1088; c.height = 1394;           // the cover, 640 x 820, at 1.7
    const ctx = c.getContext('2d');
    ctx.scale(1.7, 1.7);
    ctx.fillStyle = '#26544e';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.fillStyle = ctx.createPattern(await loadImg('/assets/cover.webp'), 'repeat');
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.font = '54px AlazSays, cursive';
    const lines = wrap(ctx, book.title, 370);
    const h = lines.length * 58 + 90;
    ctx.fillStyle = '#f3ead6';
    ctx.fillRect(100, 210, 440, h);
    ctx.fillStyle = INKS.black;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, PAGE_W / 2, 210 + 48 + 29 + i * 58, 400));
    return c;
  }

  /** A small PDF: one JPEG per page. */
  function makePdf(pages) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let size = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const obj = (n, body) => { offsets[n] = size; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
    put('%PDF-1.4\n');
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`));
    pages.forEach((p, i) => {
      const n = 3 + i * 3;
      const h = 595, w = Math.round(h * p.w / p.h * 10) / 10;
      const draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
      obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`));
      obj(n + 1, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
      obj(n + 2, () => {
        put(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`);
        put(p.bytes);
        put('\nendstream');
      });
    });
    const xref = size;
    put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (let i = 1; i < offsets.length; i++) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    put(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  $('#pdf-btn').addEventListener('click', () => runExport(async () => {
    const pages = [];
    const add = async (c) => {
      const b = await toBlob(c, 'image/jpeg', 0.88);
      pages.push({ w: c.width, h: c.height, bytes: new Uint8Array(await b.arrayBuffer()) });
      c.width = c.height = 1;            // gives the memory of each page back before the next one
      imgCache.clear();
      trimPhotos();
    };
    await add(await renderCover());
    for (let i = 0; i < book.spreads.length; i++) {
      hint(`Making the PDF… ${i + 1} of ${book.spreads.length}`, 0);
      await add(await renderSpread(i, 1.7));
    }
    download(makePdf(pages), `scrapbook-${today()}.pdf`);
    hint('Saved the whole scrapbook as a PDF.', 2200);
  }));

  // --------------------------------------------------------------- all pages
  const pagesPanel = $('#pages-panel');
  const pagesList = $('#pages-list');
  let thumbWatch = null;

  function closePages() {
    if (thumbWatch) { thumbWatch.disconnect(); thumbWatch = null; }
    pagesPanel.classList.remove('open');
    pagesPanel.setAttribute('aria-hidden', 'true');
    $('#all-pages').setAttribute('aria-expanded', 'false');
    pagesList.textContent = '';
  }

  function openPages() {
    if (busy()) return;
    setTool(null);
    closeSheet();
    closeFromBoard();
    pagesList.textContent = '';
    // pages are only drawn when they scroll into view: a full book has a hundred of them
    thumbWatch = new IntersectionObserver((seen) => {
      for (const s of seen) {
        if (!s.isIntersecting) continue;
        thumbWatch.unobserve(s.target);
        const inner = s.target.querySelector('.thumb-spread');
        for (const it of book.spreads[Number(s.target.dataset.at)]?.items || []) {
          const el = makeItemEl(it);
          inner.append(el);
          if (it.tape) addTapes(el, it);
        }
      }
    }, { root: pagesList, rootMargin: '200px' });
    const entry = (at, label) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'thumb' + (at === book.at ? ' current' : '');
      b.dataset.at = at;
      const frame = document.createElement('span');
      frame.className = 'thumb-frame' + (at < 0 ? ' thumb-cover' : '');
      if (at < 0) frame.textContent = book.title;
      else { const sp = document.createElement('span'); sp.className = 'thumb-spread'; frame.append(sp); }
      const name = document.createElement('span');
      name.textContent = label;
      b.append(frame, name);
      b.addEventListener('click', () => {
        if (busy()) return;
        closePages();
        if (at !== book.at) turn(at > book.at ? 1 : -1, () => goTo(at), at < 0);
      });
      pagesList.append(b);
      if (at >= 0) thumbWatch.observe(b);
    };
    entry(-1, 'Cover');
    book.spreads.forEach((_, i) => entry(i, `Pages ${i * 2 + 1}–${i * 2 + 2}`));
    pagesPanel.classList.add('open');
    pagesPanel.setAttribute('aria-hidden', 'false');
    $('#all-pages').setAttribute('aria-expanded', 'true');
    pagesList.querySelector('.current')?.scrollIntoView({ block: 'center' });
  }
  $('#all-pages').addEventListener('click', () => { if (pagesPanel.classList.contains('open')) closePages(); else openPages(); });
  $('#pages-close').addEventListener('click', closePages);

  // --------------------------------------------------------------- keyboard
  let keyTimer = 0;
  /** A run of key presses (moving, turning, resizing) becomes one undo step. */
  function saveSoon() {
    save(false);
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => save(), 600);
  }

  $('#undo-btn').addEventListener('click', undo);
  $('#redo-btn').addEventListener('click', redo);

  addEventListener('keydown', (e) => {
    if (writing) { if (e.key === 'Escape' && !IB.composing(e)) cancelWrite(); return; }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (isTyping(e.target)) return;
    if (mod && !e.altKey && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (e.key === 'Escape') {
      if (placing) { cancelPlacing(); return; }
      if (stroke || erasing) return;
      if (penOn || eraserOn) { setTool(null); hint(''); return; }
      if (!sheet.hidden) { closeSheet(); return; }
      if (fromBoard.classList.contains('open')) { closeFromBoard(); return; }
      if (pagesPanel.classList.contains('open')) { closePages(); return; }
      select(null);
      return;
    }
    if (busy()) return;
    const it = selected && getItem(selected);
    if (it) {
      const step = e.shiftKey ? 10 : 2;
      const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (nudge) { e.preventDefault(); 
        it.x = round1(clamp(it.x + nudge[0], -60, SPREAD_W + 60));
        it.y = round1(clamp(it.y + nudge[1], -60, PAGE_H + 60));
        placeEl(itemEl(it.id), it); updateSelUI(); saveSoon(); return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeItem(it); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicate(it); return; }
      if (e.key === '[' || e.key === ']') { it.rot = turnTo(it.rot + (e.key === ']' ? 5 : -5)); placeEl(itemEl(it.id), it); updateSelUI(); saveSoon(); return; }
      if (['+', '=', '-', '_'].includes(e.key)) {
        it.s = Math.round(clamp(it.s * (e.key === '-' || e.key === '_' ? 1 / 1.08 : 1.08), 0.2, 5) * 1000) / 1000;
        placeEl(itemEl(it.id), it); updateSelUI(); saveSoon(); return;
      }
      if (e.key === 'Enter' && !e.target.closest?.('button, a') && ['note', 'text', 'photo'].includes(it.type)) { e.preventDefault(); editItem(it); return; }
    }
    if (mod) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); next(true); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); prev(); }
  });

  // ---------------------------------------------------------------- startup
  /** The quick-note shortcut leaves this page: keep whatever is half done. */
  function keepWork() {
    if (writing && writeText.value.trim()) {
      const { kind, paper, itemId } = writing;
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ kind, paper, itemId, text: writeText.value, ink: settings.ink, size: writeSize }));
      } catch { /* storage is full */ }
    }
    if (placing) {
      const { it } = placing;
      if (it.x < -40 || it.x > SPREAD_W + 40) it.x = PAGE_W / 2;
      if (it.y < -40 || it.y > PAGE_H + 40) it.y = PAGE_H / 2;
      spread().items.push(it);
      placing = null;
    }
    if (stroke) endStroke();
    saveNow();
  }
  if (DESKTOP) DESKTOP.onQuickNote(() => { keepWork(); location.href = '/?quick=1'; });

  /** Opens the write dialog again with the text that was being written. */
  function resumeWork() {
    let d = null;
    try {
      d = JSON.parse(localStorage.getItem(DRAFT_KEY));
      localStorage.removeItem(DRAFT_KEY);
    } catch { return; }
    if (!d || typeof d.text !== 'string') return;
    const at = isId(d.itemId) ? book.spreads.findIndex((sp) => sp.items.some((i) => i.id === d.itemId)) : -1;
    if (at >= 0) { goTo(at); render(); editItem(getItem(d.itemId)); }
    else if (d.kind === 'note') newNote(has(PAPERS, d.paper) ? d.paper : 'yellow');
    else if (d.kind === 'text') newText();
    else if (d.kind === 'title') $('#rename-book').click();
    if (!writing) return;
    writeText.value = d.text.slice(0, writing.max);
    if (d.kind === 'text') {
      if (has(INKS, d.ink)) settings.ink = d.ink;
      if ([26, 36, 52].includes(d.size)) writeSize = d.size;
      renderInks();
      writeText.style.color = INKS[settings.ink];
      document.querySelectorAll('.size-opt').forEach((b) => b.classList.toggle('selected', Number(b.dataset.size) === writeSize));
    }
    hint('Carrying on where you left off.', 2200);
  }

  // on phones the tray scrolls sideways: fade the edge while there is more to see
  const trayEl = $('#tray');
  function markTray() {
    trayEl.classList.toggle('more-right', trayEl.scrollLeft + trayEl.clientWidth < trayEl.scrollWidth - 6);
    trayEl.classList.toggle('more-left', trayEl.scrollLeft > 6);
  }
  trayEl.addEventListener('scroll', markTray, { passive: true });
  addEventListener('resize', markTray);

  function start() {
    loadSettings();
    document.documentElement.dataset.font = settings.font;
    loadBook();
    renderSwatches();
    renderInks();
    render();
    lastSnap = snapshot();
    saveNow();
    gcPhotos();
    markTray();
    resumeWork();
    document.fonts.ready.then(() => { if (book.at >= 0 && !flipping) render(); });
  }

  start();
})();
