'use strict';

/*
 * Idea Board
 * Everything lives in the visitor's browser (localStorage). All user text is
 * rendered with textContent / value only — never as HTML.
 */
(() => {
  // ---------------------------------------------------------------- constants
  const BOARD_W = 6000;
  const BOARD_H = 4000;
  const MAX_TEXT = 120;
  const MAX_NOTES = 2000;
  const MAX_STRINGS = 4000;
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 2.5;
  const STORAGE_KEY = 'ideaboard.v1';
  const PIN_Y = 20;                      // pin point distance from the top of a note
  const DOUBLE_TAP_MS = 350;
  const DRAG_THRESHOLD = 5;

  const PAPERS = {
    yellow: { w: 200, h: 200 },
    white:  { w: 232, h: 185 },
  };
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

  // --------------------------------------------------------------- elements
  const $ = (sel) => document.querySelector(sel);
  const viewport = $('#viewport');
  const board = $('#board');
  const notesLayer = $('#notes');
  const gShadows = $('#string-shadows');
  const gLines = $('#string-lines');
  const gHits = $('#string-hits');
  const tray = $('#tray');
  const trash = $('#trash');
  const hintEl = $('#hint');
  const zoomLabel = $('#zoom-label');
  const archiveBtn = $('#archive-btn');
  const archivePanel = $('#archive-panel');
  const archiveList = $('#archive-list');
  const backdrop = $('#editor-backdrop');
  const editor = $('#editor');
  const editorText = $('#editor-text');
  const editorCount = $('#editor-count');
  const dragLayer = $('#drag-layer');
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // ------------------------------------------------------------------ state
  const state = { notes: [], strings: [], view: { x: 0, y: 0, s: 1 } };
  const noteEls = new Map();     // note id -> element
  const ropes = new Map();       // string id -> Rope

  let gesture = null;            // current pointer gesture
  let carrying = null;           // note following the cursor after writing it
  let stringMode = null;         // { color, from }
  let tempRope = null;           // rope following the cursor in string mode
  let editing = null;            // { mode, paper, noteId, fromRect }
  let archiveFilter = 'all';
  const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  const touches = new Map();

  // ---------------------------------------------------------------- helpers
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const isId = (v) => typeof v === 'string' && /^[a-z0-9-]{6,48}$/i.test(v);
  const has = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
  const pairKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const getNote = (id) => state.notes.find((n) => n.id === id);

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function cleanText(t) {
    return String(t).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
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

  function pinPoint(n) {
    return { x: n.x + PAPERS[n.paper].w / 2, y: n.y + PIN_Y };
  }

  function restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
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

  // ------------------------------------------------------------ persistence
  function cleanNote(n) {
    if (!n || typeof n !== 'object' || !isId(n.id) || typeof n.text !== 'string') return null;
    const paper = has(PAPERS, n.paper) ? n.paper : 'yellow';
    const p = PAPERS[paper];
    const text = cleanText(n.text);
    if (!text) return null;
    return {
      id: n.id,
      text,
      paper,
      x: clamp(num(n.x, 100), 0, BOARD_W - p.w),
      y: clamp(num(n.y, 100), 0, BOARD_H - p.h),
      rot: clamp(num(n.rot, 0), -8, 8),
      pinned: n.pinned !== false,
      status: STATUSES.includes(n.status) ? n.status : 'active',
      createdAt: num(n.createdAt, Date.now()),
      archivedAt: n.archivedAt == null ? null : num(n.archivedAt, Date.now()),
    };
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch { return false; }
    if (raw == null) return false;
    if (raw.length > 4_000_000) return true;
    let data;
    try { data = JSON.parse(raw); } catch { return true; }
    if (!data || typeof data !== 'object') return true;

    const ids = new Set();
    for (const n of Array.isArray(data.notes) ? data.notes.slice(0, MAX_NOTES) : []) {
      const c = cleanNote(n);
      if (c && !ids.has(c.id)) { ids.add(c.id); state.notes.push(c); }
    }
    const seen = new Set();
    for (const s of Array.isArray(data.strings) ? data.strings.slice(0, MAX_STRINGS) : []) {
      if (!s || typeof s !== 'object' || !isId(s.id)) continue;
      if (!ids.has(s.a) || !ids.has(s.b) || s.a === s.b || !has(COLORS, s.color)) continue;
      const key = pairKey(s.a, s.b);
      if (seen.has(key)) continue;
      seen.add(key);
      state.strings.push({ id: s.id, a: s.a, b: s.b, color: s.color });
    }
    if (data.view && typeof data.view === 'object') {
      state.view = {
        x: num(data.view.x, 0),
        y: num(data.view.y, 0),
        s: clamp(num(data.view.s, 1), MIN_ZOOM, MAX_ZOOM),
      };
    }
    return true;
  }

  let saveTimer = 0;
  let saveWarned = false;
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        v: 1, notes: state.notes, strings: state.strings, view: state.view,
      }));
    } catch {
      if (!saveWarned) { saveWarned = true; hint('Your browser is blocking storage, so this board will not be saved.', 5000); }
    }
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  }
  addEventListener('pagehide', () => { if (saveTimer) saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

  function seedBoard() {
    const cx = BOARD_W / 2, cy = BOARD_H / 2 - 80;
    const mk = (text, paper, dx, dy, rot) => ({
      id: uid(), text, paper, x: cx + dx, y: cy + dy, rot, pinned: true,
      status: 'active', createdAt: Date.now(), archivedAt: null,
    });
    const a = mk('Pull a paper from the tray to catch an idea', 'yellow', -330, -170, -3);
    const b = mk('Double-click a pinned note to unpin it', 'white', 60, -230, 2.5);
    const c = mk('Drag a stamp onto a note to archive it', 'yellow', -60, 90, 1.5);
    state.notes.push(a, b, c);
    state.strings.push(
      { id: uid(), a: a.id, b: b.id, color: 'red' },
      { id: uid(), a: a.id, b: c.id, color: 'blue' },
    );
  }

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
    zoomLabel.textContent = Math.round(v.s * 100) + '%';
  }

  function zoomAt(cx, cy, factor) {
    const v = state.view;
    const ns = clamp(v.s * factor, MIN_ZOOM, MAX_ZOOM);
    const k = ns / v.s;
    v.x = cx - (cx - v.x) * k;
    v.y = cy - (cy - v.y) * k;
    v.s = ns;
    clampView();
    applyView();
    followPointer();
    save();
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
    img.src = '/assets/pin.webp';
    img.alt = '';
    img.draggable = false;
    return img;
  }

  function createNoteEl(n) {
    const el = document.createElement('div');
    el.className = 'note';
    el.dataset.id = n.id;
    const t = document.createElement('div');
    t.className = 'note-text';
    el.append(t);
    noteEls.set(n.id, el);
    notesLayer.append(el);
    updateNoteEl(n);
    return el;
  }

  function updateNoteEl(n) {
    const el = noteEls.get(n.id);
    if (!el) return;
    const p = PAPERS[n.paper];
    el.classList.toggle('paper-yellow', n.paper === 'yellow');
    el.classList.toggle('paper-white', n.paper === 'white');
    el.classList.toggle('pinned', n.pinned);
    el.classList.toggle('loose', !n.pinned);
    el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
    el.style.width = p.w + 'px';
    el.style.height = p.h + 'px';
    el.style.transformOrigin = `${p.w / 2}px ${PIN_Y}px`;
    el.style.setProperty('--rot', n.rot + 'deg');
    const t = el.querySelector('.note-text');
    t.textContent = n.text;
    t.className = 'note-text ' + sizeClass(n.text);
    const pin = el.querySelector('.pin:not(.pop)');
    if (n.pinned && !pin) el.append(makePin());
    if (!n.pinned && pin) pin.remove();
  }

  function moveNote(n, x, y) {
    const p = PAPERS[n.paper];
    n.x = clamp(x, 0, BOARD_W - p.w);
    n.y = clamp(y, 0, BOARD_H - p.h);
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
    el.addEventListener('animationend', () => el.classList.remove('thump'), { once: true });
    save();
  }

  function unpinNote(n) {
    n.pinned = false;
    const el = noteEls.get(n.id);
    const pin = el.querySelector('.pin');
    if (pin) {
      pin.classList.remove('drop');
      pin.classList.add('pop');
      pin.addEventListener('animationend', () => pin.remove(), { once: true });
    }
    bringToFront(n);
    updateNoteEl(n);
    save();
  }

  function removeNote(n) {
    state.notes = state.notes.filter((x) => x !== n);
    for (const s of state.strings.filter((s) => s.a === n.id || s.b === n.id)) removeRope(s.id);
    state.strings = state.strings.filter((s) => s.a !== n.id && s.b !== n.id);
    noteEls.delete(n.id);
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
    hint('Thrown away.', 1400);
    updateCounters();
    save();
  }

  /** Dropped over the tray (but not the trash): lift it back onto the visible board. */
  function liftAboveTray(n) {
    const trayTop = tray.getBoundingClientRect().top;
    const p = PAPERS[n.paper];
    const maxY = toBoard(0, trayTop - 16).y - p.h * 1.05;
    if (n.y > maxY) moveNote(n, n.x, maxY);
  }

  function dropNote(n, cx, cy) {
    if (inRect(cx, cy, trash.getBoundingClientRect(), 14)) { trashNote(n); return; }
    if (inRect(cx, cy, tray.getBoundingClientRect())) liftAboveTray(n);
    pinNote(n);
  }

  // ---------------------------------------------------------------- strings
  class Rope {
    constructor(id, color, a, b, segments) {
      this.id = id;
      this.color = color;
      this.n = segments;
      this.pts = [];
      this.freeEnd = false;
      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        this.pts.push({ x, y, px: x, py: y });
      }
      this.makeEls();
    }

    makeEls() {
      const mk = (cls, parent) => {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('class', cls);
        parent.append(p);
        return p;
      };
      this.shadow = mk('string-shadow', gShadows);
      this.shadow.setAttribute('transform', 'translate(5 9)');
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
        title.textContent = 'Double-click to cut';
        this.hit.append(title);
        this.hit.addEventListener('pointerenter', () => this.line.classList.add('hover'));
        this.hit.addEventListener('pointerleave', () => this.line.classList.remove('hover'));
      }
    }

    step(a, b) {
      const pts = this.pts, n = this.n;
      const last = this.freeEnd ? n + 1 : n;
      let motion = 0;
      for (let i = 1; i < last; i++) {
        const p = pts[i];
        const vx = (p.x - p.px) * DAMPING;
        const vy = (p.y - p.py) * DAMPING;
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
          const d = Math.hypot(dx, dy) || 1e-4;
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

    draw() {
      const pts = this.pts;
      let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        d += ` Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
      }
      const end = pts[pts.length - 1];
      d += ` L${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
      this.shadow.setAttribute('d', d);
      this.line.setAttribute('d', d);
      this.twist.setAttribute('d', d);
      if (this.hit) this.hit.setAttribute('d', d);
      const [k0, k1] = this.knots;
      k0.setAttribute('cx', pts[0].x.toFixed(1)); k0.setAttribute('cy', pts[0].y.toFixed(1));
      k1.setAttribute('cx', end.x.toFixed(1)); k1.setAttribute('cy', end.y.toFixed(1));
      k1.style.display = this.freeEnd ? 'none' : '';
    }

    remove() {
      this.shadow.remove(); this.line.remove(); this.twist.remove();
      this.knots.forEach((k) => k.remove());
      if (this.hit) this.hit.remove();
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

  function ensureRope(s) {
    if (ropes.has(s.id)) return;
    const ends = ropeEnds(s);
    if (!ends) return;
    const r = new Rope(s.id, s.color, ends[0], ends[1], segmentsFor(ends[0], ends[1]));
    // start already hanging so a page load doesn't show every string falling
    for (let i = 0; i < 160; i++) r.step(ends[0], ends[1]);
    r.draw();
    ropes.set(s.id, r);
  }

  function removeRope(id) {
    const r = ropes.get(id);
    if (r) { r.remove(); ropes.delete(id); }
  }

  function syncRopes() {
    for (const s of state.strings) {
      if (ropeEnds(s)) ensureRope(s);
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
    ropes.set(s.id, r);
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
      if (r.hit) { r.hit.remove(); r.hit = null; }
      falling.add(r);
      setTimeout(() => {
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
  let idle = 0;
  let lastT = 0;

  function wakeRopes() {
    idle = 0;
    if (!rafId) { lastT = performance.now(); rafId = requestAnimationFrame(tick); }
  }

  function tick(t) {
    rafId = 0;
    const steps = clamp(Math.round((t - lastT) / 16.7), 1, 3);
    lastT = t;
    let motion = 0;
    for (let k = 0; k < steps; k++) {
      for (const s of state.strings) {
        const r = ropes.get(s.id);
        if (!r) continue;
        const ends = ropeEnds(s);
        if (ends) motion = Math.max(motion, r.step(ends[0], ends[1]));
      }
      for (const r of falling) {
        r.step(r.pts[0], null);
        motion = 1;
      }
      if (tempRope) {
        const from = getNote(stringMode.from);
        if (from) motion = Math.max(motion, tempRope.step(pinPoint(from), toBoard(pointer.x, pointer.y)));
      }
    }
    for (const r of ropes.values()) r.draw();
    for (const r of falling) r.draw();
    if (tempRope) tempRope.draw();
    idle = motion > 0.03 ? 0 : idle + 1;
    if (idle < 45 || tempRope) rafId = requestAnimationFrame(tick);
  }

  // ------------------------------------------------------------ string mode
  const spools = [...document.querySelectorAll('.spool')];

  function enterStringMode(color) {
    exitStringMode();
    stringMode = { color, from: null };
    document.body.classList.add('string-mode');
    spools.forEach((s) => s.classList.toggle('active', s.dataset.color === color));
    hint('Click a note to tie the string on. Esc to stop.', 0);
  }

  function exitStringMode() {
    if (tempRope) { tempRope.remove(); tempRope = null; }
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
  function openEditor({ paper, text = '', noteId = null, fromRect = null }) {
    exitStringMode();
    editing = { mode: noteId ? 'edit' : 'new', paper, noteId };
    editor.className = 'paper-' + paper;
    editorText.value = text;
    backdrop.hidden = false;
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
    editorText.blur();
  }

  function updateEditorCount() {
    const left = MAX_TEXT - editorText.value.length;
    editorCount.textContent = left <= 40 ? String(left) : '';
    editorCount.classList.toggle('low', left <= 10);
  }

  function finishEditor() {
    if (!editing) return;
    const text = cleanText(editorText.value);
    const ed = editing;
    if (!text) { closeEditor(); return; }

    if (ed.mode === 'edit') {
      const n = getNote(ed.noteId);
      closeEditor();
      if (n) { n.text = text; updateNoteEl(n); if (!n.pinned) pinNote(n); save(); }
      return;
    }

    if (state.notes.length >= MAX_NOTES) { hint('The board is full. Archive or trash a few notes first.'); closeEditor(); return; }

    // shrink the paper down to the cursor, then the note follows the cursor
    const p = PAPERS[ed.paper];
    const r = editor.getBoundingClientRect();
    const target = { x: pointer.x, y: pointer.y };
    const sc = (p.w * state.view.s) / r.width;
    const dx = target.x - (r.left + r.width / 2);
    const dy = target.y + (p.h / 2 - 40) * state.view.s - (r.top + r.height / 2);
    const anim = editor.animate(
      [{ transform: 'none' }, { transform: `translate(${dx}px, ${dy}px) scale(${sc})` }],
      { duration: 230, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' },
    );
    editing = null;
    anim.onfinish = () => {
      anim.cancel();
      backdrop.hidden = true;
      const n = {
        id: uid(), text, paper: ed.paper, x: 0, y: 0,
        rot: Math.round((Math.random() * 8 - 4) * 10) / 10,
        pinned: false, status: 'active', createdAt: Date.now(), archivedAt: null,
      };
      state.notes.push(n);
      const el = createNoteEl(n);
      el.classList.add('carried');
      carrying = n;
      followPointer();
      hint('Click anywhere to pin it.', 0);
      save();
    };
  }

  editorText.addEventListener('input', () => {
    if (/[\r\n]/.test(editorText.value)) editorText.value = editorText.value.replace(/[\r\n]+/g, ' ');
    updateEditorCount();
  });
  editorText.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finishEditor(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
  });
  backdrop.addEventListener('pointerdown', (e) => {
    if (e.target === backdrop) finishEditor();
  });

  document.querySelectorAll('.stack').forEach((st) => st.addEventListener('click', () => {
    if (carrying || editing) return;
    openEditor({ paper: st.dataset.paper, fromRect: st.getBoundingClientRect() });
  }));

  // ---------------------------------------------------------------- carry
  function followPointer() {
    if (carrying) {
      const p = PAPERS[carrying.paper];
      const b = toBoard(pointer.x, pointer.y);
      moveNote(carrying, b.x - p.w / 2, b.y - 40);
      trash.classList.toggle('hot', inRect(pointer.x, pointer.y, trash.getBoundingClientRect(), 14));
    } else if (gesture && gesture.type === 'note' && gesture.moved) {
      const b = toBoard(pointer.x, pointer.y);
      moveNote(gesture.note, b.x - gesture.offX, b.y - gesture.offY);
    }
  }

  function dropCarried() {
    const n = carrying;
    carrying = null;
    hint('');
    dropNote(n, pointer.x, pointer.y);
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
  // a click while carrying a new note drops it, wherever the click is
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

  viewport.addEventListener('pointerdown', (e) => {
    if (editing) return;
    pointer.x = e.clientX; pointer.y = e.clientY;

    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) { startPinch(); return; }
      if (touches.size > 2) return;
    }
    if (e.pointerType === 'mouse' && e.button === 1) { startPan(e, null); return; }
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const hitEl = e.target.closest && e.target.closest('.string-hit');
    if (hitEl) {
      if (isDoubleTap('string:' + hitEl.dataset.id, e.clientX, e.clientY)) cutString(hitEl.dataset.id);
      else hint('Double-click a string to cut it.', 1600);
      return;
    }

    const noteEl = e.target.closest && e.target.closest('.note');
    const n = noteEl ? getNote(noteEl.dataset.id) : null;

    if (stringMode && n) { stringClick(n.id); return; }

    if (n && !n.pinned) {
      const b = toBoard(e.clientX, e.clientY);
      gesture = {
        type: 'note', note: n, moved: false, sx: e.clientX, sy: e.clientY,
        offX: b.x - n.x, offY: b.y - n.y, id: e.pointerId,
      };
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    startPan(e, n);
  });

  function startPan(e, note) {
    gesture = {
      type: 'pan', note, moved: false, sx: e.clientX, sy: e.clientY,
      vx: state.view.x, vy: state.view.y, id: e.pointerId,
    };
    viewport.setPointerCapture(e.pointerId);
  }

  function startPinch() {
    const [a, b] = [...touches.values()];
    if (gesture && gesture.type === 'note' && gesture.moved) dropNote(gesture.note, pointer.x, pointer.y);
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
      clampView();
      applyView();
    } else if (gesture.type === 'note') {
      if (!gesture.moved) {
        gesture.moved = true;
        bringToFront(gesture.note);
        noteEls.get(gesture.note.id).classList.add('dragging');
      }
      followPointer();
      const overTrash = inRect(e.clientX, e.clientY, trash.getBoundingClientRect(), 14);
      trash.classList.toggle('hot', overTrash);
      noteEls.get(gesture.note.id).classList.toggle('over-trash', overTrash);
    }
  });

  function endPointer(e) {
    if (touches.has(e.pointerId)) {
      touches.delete(e.pointerId);
      if (gesture && gesture.type === 'pinch') {
        if (touches.size === 0) { gesture = null; save(); }
        return;
      }
    }
    if (!gesture || gesture.id !== e.pointerId) return;
    const g = gesture;
    gesture = null;
    viewport.classList.remove('panning');
    const cancelled = e.type === 'pointercancel';

    if (g.type === 'pan') {
      if (g.moved) { save(); return; }
      if (cancelled) return;
      if (g.note) {
        if (isDoubleTap('note:' + g.note.id, e.clientX, e.clientY)) unpinNote(g.note);
      } else if (stringMode) {
        if (stringMode.from) {
          if (tempRope) { tempRope.remove(); tempRope = null; }
          stringMode.from = null;
          hint('Click a note to tie the string on. Esc to stop.', 0);
        } else {
          exitStringMode();
        }
      }
    } else if (g.type === 'note') {
      const el = noteEls.get(g.note.id);
      if (g.moved) {
        el.classList.remove('dragging', 'over-trash');
        dropNote(g.note, e.clientX, e.clientY);
      } else if (!cancelled && isDoubleTap('note:' + g.note.id, e.clientX, e.clientY)) {
        const r = el.getBoundingClientRect();
        openEditor({ paper: g.note.paper, text: g.note.text, noteId: g.note.id, fromRect: r });
      }
      trash.classList.remove('hot');
    }
  }
  addEventListener('pointerup', endPointer);
  addEventListener('pointercancel', endPointer);

  viewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (editing) return;
    const lineMode = e.deltaMode === 1;
    const mouseWheel = lineMode || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
    if (e.ctrlKey || mouseWheel) {
      const dy = lineMode ? e.deltaY * 33 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015)));
    } else {
      state.view.x -= e.deltaX;
      state.view.y -= e.deltaY;
      clampView();
      applyView();
      followPointer();
      save();
    }
  }, { passive: false });

  // stop the browser's own drag-and-drop / context menu from interfering
  addEventListener('dragstart', (e) => e.preventDefault());
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());

  // ----------------------------------------------------------------- stamps
  document.querySelectorAll('.stamp').forEach((st) => {
    st.addEventListener('pointerdown', (e) => {
      if (carrying || editing) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      exitStringMode();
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
        if (target && ev.type === 'pointerup') {
          noteEls.get(target.id).classList.remove('stamp-target');
          stampNote(target, kind, ghost);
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

  function stampNote(n, kind, ghost) {
    const el = noteEls.get(n.id);
    // press the stamp down
    const press = ghost.animate(
      [{ scale: '1', opacity: 1 }, { scale: '0.82', opacity: 0.9 }, { scale: '1.1', opacity: 0 }],
      { duration: 260, easing: 'ease-out' },
    );
    press.onfinish = () => ghost.remove();

    const ink = document.createElement('div');
    ink.className = 'ink fresh ' + kind;
    ink.textContent = STAMPS[kind];
    el.append(ink);

    n.status = kind;
    n.archivedAt = Date.now();
    save();

    // strings tied to this note come off with it
    for (const s of state.strings) if (s.a === n.id || s.b === n.id) removeRope(s.id);
    el.style.pointerEvents = 'none';

    setTimeout(() => {
      const from = toScreen(pinPoint(n).x, pinPoint(n).y);
      const br = archiveBtn.getBoundingClientRect();
      const dx = (br.left + br.width / 2 - from.x) / state.view.s;
      const dy = (br.top + br.height / 2 - from.y) / state.view.s;
      const fly = el.animate(
        [{ translate: '0 0', scale: '1', opacity: 1 }, { translate: `${dx}px ${dy}px`, scale: '0.06', opacity: 0.4 }],
        { duration: 520, easing: 'cubic-bezier(.55,0,.7,.4)', fill: 'forwards' },
      );
      fly.onfinish = () => {
        el.remove();
        noteEls.delete(n.id);
        updateCounters(true);
        if (archivePanel.classList.contains('open')) renderArchive();
      };
    }, 650);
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
    const total = d + f;
    $('#ratio-d').style.width = total ? (d / total) * 100 + '%' : '0';
    $('#ratio-f').style.width = total ? (f / total) * 100 + '%' : '0';
    $('#ratio-text').textContent = total
      ? `${Math.round((f / total) * 100)}% of reviewed ideas were followed up.`
      : 'Stamp a note to review it. It lands here.';
    archiveBtn.title = `Archive · ${d} dismissed : ${f} followed up`;
    if (pop) restart(archiveBtn, 'pop');
  }

  function fmtDate(ts) {
    try {
      return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch { return ''; }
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

      const card = document.createElement('div');
      card.className = 'archive-card paper-' + n.paper;
      const t = document.createElement('div');
      t.className = 'note-text';
      t.textContent = n.text;
      const ink = document.createElement('div');
      ink.className = 'ink ' + n.status;
      ink.textContent = STAMPS[n.status];
      card.append(t, ink);

      const meta = document.createElement('div');
      meta.className = 'archive-meta';
      const date = document.createElement('span');
      date.textContent = n.archivedAt ? fmtDate(n.archivedAt) : '';
      const actions = document.createElement('div');
      actions.className = 'archive-actions';

      const back = document.createElement('button');
      back.type = 'button';
      back.textContent = 'Back to board';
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
      item.append(card, meta);
      archiveList.append(item);
    }
  }

  function restoreNote(n) {
    n.status = 'active';
    n.archivedAt = null;
    n.pinned = true;
    bringToFront(n);
    const el = createNoteEl(n);
    el.classList.add('appear');
    el.addEventListener('animationend', () => el.classList.remove('appear'), { once: true });
    syncRopes();
    updateCounters();
    closeArchive();
    const pp = pinPoint(n);
    centerView(pp.x, pp.y + PAPERS[n.paper].h / 2);
    applyView();
    save();
    hint('Back on the board.', 1600);
  }

  function openArchive() {
    exitStringMode();
    renderArchive();
    archivePanel.classList.add('open');
    archivePanel.setAttribute('aria-hidden', 'false');
  }
  function closeArchive() {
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

  // ------------------------------------------------------------------- zoom
  const zoomCenter = () => [innerWidth / 2, (innerHeight - 100) / 2];
  $('#zoom-in').addEventListener('click', () => zoomAt(...zoomCenter(), 1.2));
  $('#zoom-out').addEventListener('click', () => zoomAt(...zoomCenter(), 1 / 1.2));
  $('#zoom-reset').addEventListener('click', () => {
    const [cx, cy] = zoomCenter();
    zoomAt(cx, cy, 1 / state.view.s);
  });

  // --------------------------------------------------------------- keyboard
  addEventListener('keydown', (e) => {
    if (editing) return;
    if (e.key === 'Escape') {
      if (carrying) { dropCarried(); return; }
      if (stringMode) { exitStringMode(); return; }
      if (archivePanel.classList.contains('open')) { closeArchive(); return; }
    }
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.key === '+' || e.key === '=') zoomAt(...zoomCenter(), 1.2);
    else if (e.key === '-') zoomAt(...zoomCenter(), 1 / 1.2);
    else if (e.key === '0') { const [cx, cy] = zoomCenter(); zoomAt(cx, cy, 1 / state.view.s); }
  });

  // stamps are keyboard-focusable; Enter on one just explains how it works
  document.querySelectorAll('.stamp').forEach((st) => st.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hint('Drag the stamp onto a note.', 1800); }
  }));

  addEventListener('resize', () => { clampView(); applyView(); });

  // ---------------------------------------------------------------- startup
  function start() {
    const hadData = load();
    if (!hadData) {
      seedBoard();
      centerView(BOARD_W / 2 - 60, BOARD_H / 2 - 60);
    } else if (!state.view.x && !state.view.y) {
      centerView();
    }
    clampView();
    applyView();
    for (const n of state.notes) if (n.status === 'active') createNoteEl(n);
    syncRopes();
    updateCounters();
    save();
  }

  start();
})();
