'use strict';

/*
 * Idea Board — desktop shell.
 *
 * The web app is plain static files, so this wrapper only has to show them.
 * The files are served through a custom app://ideaboard/ address instead of
 * file://, which keeps the absolute paths (/assets/..., /js/...), the strict
 * Content-Security-Policy and localStorage working exactly as on the website.
 *
 * The board is saved in this app's own storage (the user's AppData folder),
 * so it is separate from the board on the website.
 */

const { app, BrowserWindow, Menu, globalShortcut, ipcMain, protocol, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');

const SCHEME = 'app';
const HOST = 'ideaboard';
const ORIGIN = `${SCHEME}://${HOST}`;

// The GitHub icon in the app opens this page in the normal browser, and nothing else ever may.
const REPO_URL = 'https://github.com/akbyk/ideaboard';

// Alt+Shift+N avoids AltGr (Ctrl+Alt) on Turkish and other keyboards, and common IDE/browser shortcuts.
const DEFAULT_SHORTCUT = 'Alt+Shift+N';

// Same colour as --wood-dark in style.css; the system window buttons are drawn on it.
const BAR_COLOR = '#3a2412';

// Dev: serve the web app's own folder. Packaged: electron-builder copies it to resources/static.
const STATIC_DIR = app.isPackaged
  ? path.join(process.resourcesPath, 'static')
  : path.resolve(__dirname, '..', 'src', 'main', 'resources', 'static');

// Same policy the website sends (see SecurityConfig.java and static/_headers).
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

// Only these file types are ever served. Anything else (like _headers) is a 404.
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function reply(status, body, type) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': type || 'text/plain; charset=utf-8',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

async function handleRequest(request) {
  const url = new URL(request.url);
  if (url.hostname !== HOST) return reply(404, 'Not found');

  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return reply(400, 'Bad request'); }
  if (rel.endsWith('/')) rel += 'index.html';

  const file = path.resolve(STATIC_DIR, '.' + rel);
  if (!file.startsWith(STATIC_DIR + path.sep)) return reply(403, 'Forbidden');

  const type = MIME[path.extname(file).toLowerCase()];
  if (!type) return reply(404, 'Not found');

  try {
    return reply(200, await fs.readFile(file), type);
  } catch {
    return reply(404, 'Not found');
  }
}


// ------------------------------------------------------------- settings file

const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');

// Electron accelerator we accept: modifiers, then one key. At least one modifier must not be Shift.
const KEY_RE = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Up|Down|Left|Right)$/;
const MODS = ['Control', 'Alt', 'Shift', 'Super'];

function validAccelerator(value) {
  if (typeof value !== 'string' || value.length > 40) return false;
  const parts = value.split('+');
  const key = parts.pop();
  if (!KEY_RE.test(key) || parts.length === 0) return false;
  if (new Set(parts).size !== parts.length) return false;
  if (!parts.every((m) => MODS.includes(m))) return false;
  return parts.some((m) => m !== 'Shift');
}

function readSettings() {
  try {
    const raw = fsSync.readFileSync(SETTINGS_FILE(), 'utf8');
    if (raw.length > 4000) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch { return {}; }
}

function writeSettings(data) {
  const file = SETTINGS_FILE();
  const tmp = file + '.tmp';
  try {
    fsSync.writeFileSync(tmp, JSON.stringify(data));
    fsSync.renameSync(tmp, file);
  } catch { /* the shortcut still works for this session */ }
}

// ------------------------------------------------------------- global shortcut

let mainWindow = null;
let shortcut = DEFAULT_SHORTCUT;   // the one we want
let shortcutActive = false;        // whether the system accepted it

function summon() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  // Windows only lets a program take focus from another one when it is on top for a moment.
  win.setAlwaysOnTop(true);
  win.focus();
  win.setAlwaysOnTop(false);
  win.webContents.focus();
  win.webContents.send('ib:quick-note');
}

function tryRegister(accelerator) {
  try { return globalShortcut.register(accelerator, summon); } catch { return false; }
}

// Returns { ok, shortcut, active, error? }. On failure the previous shortcut stays in place.
function applyShortcut(next) {
  if (!validAccelerator(next)) {
    return { ok: false, shortcut, active: shortcutActive, error: 'That shortcut is not allowed.' };
  }
  if (next === shortcut && shortcutActive) return { ok: true, shortcut, active: true };

  const previous = shortcut;
  const wasActive = shortcutActive;
  if (shortcutActive) globalShortcut.unregister(previous);

  if (tryRegister(next)) {
    shortcut = next;
    shortcutActive = true;
    writeSettings({ ...readSettings(), shortcut });
    return { ok: true, shortcut, active: true };
  }

  if (wasActive) shortcutActive = tryRegister(previous);
  return { ok: false, shortcut, active: shortcutActive, error: 'Another program already uses that shortcut. Try a different one.' };
}

function isOurPage(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return typeof url === 'string' && url.startsWith(ORIGIN + '/');
}

function registerIpc() {
  ipcMain.handle('ib:get-settings', (event) => {
    if (!isOurPage(event)) return null;
    return { shortcut, active: shortcutActive };
  });
  ipcMain.handle('ib:set-shortcut', (event, accelerator) => {
    if (!isOurPage(event)) return null;
    return applyShortcut(accelerator);
  });
  ipcMain.handle('ib:reset-shortcut', (event) => {
    if (!isOurPage(event)) return null;
    return applyShortcut(DEFAULT_SHORTCUT);
  });
}

function startShortcut() {
  const saved = readSettings().shortcut;
  shortcut = validAccelerator(saved) ? saved : DEFAULT_SHORTCUT;
  shortcutActive = tryRegister(shortcut);
  if (!shortcutActive && shortcut !== DEFAULT_SHORTCUT) {
    const fallback = tryRegister(DEFAULT_SHORTCUT);
    if (fallback) { shortcut = DEFAULT_SHORTCUT; shortcutActive = true; }
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    title: 'Idea Board',
    backgroundColor: '#2b1b0e',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    // Borderless: our own 36px bar (drawn by the page) with the system's minimise/maximise/close on it.
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {} : {
      titleBarOverlay: { color: BAR_COLOR, symbolColor: '#f3ead6', height: 36 },
    }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  win.once('ready-to-show', () => win.show());

  // The board does its own zooming; stop the browser-level pinch zoom from fighting it.
  win.webContents.setVisualZoomLevelLimits(1, 1);

  // The app never opens windows or leaves its own address.
  // Only the GitHub icon may open anything, and only the repo page, in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === REPO_URL) shell.openExternal(REPO_URL);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith(ORIGIN + '/')) event.preventDefault();
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12' && !app.isPackaged) {
      win.webContents.toggleDevTools();
    }
  });

  win.loadURL(ORIGIN + '/');
  mainWindow = win;
  win.on('closed', () => { mainWindow = null; });
  return win;
}

// Two copies would fight over the same saved board, so only one may run.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    protocol.handle(SCHEME, handleRequest);

    // No camera, microphone, location, etc. — this app asks for nothing.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    // The board's own "download" buttons (text export, board picture) create blob: links.
    // Those are saved through the normal Save dialog; any other download is refused.
    session.defaultSession.on('will-download', (event, item) => {
      if (!item.getURL().startsWith(`blob:${ORIGIN}/`)) event.preventDefault();
    });

    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }

    registerIpc();
    startShortcut();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
