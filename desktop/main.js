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

const { app, BrowserWindow, Menu, Notification, Tray, globalShortcut, ipcMain, nativeImage, net, protocol, screen, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const { pickUpdate } = require('./updates');

const IS_MAC = process.platform === 'darwin';

const SCHEME = 'app';
const HOST = 'ideaboard';
const ORIGIN = `${SCHEME}://${HOST}`;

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

// ------------------------------------------------------------ daily backups

const BACKUP_DIR = () => path.join(app.getPath('userData'), 'backups');
const BACKUP_RE = /^ideaboard-\d{4}-\d{2}-\d{2}\.json$/;
const BACKUPS_KEPT = 7;

function backupFile() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return path.join(BACKUP_DIR(), `ideaboard-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`);
}

async function saveBackup(text) {
  if (typeof text !== 'string' || !text.startsWith('{"app":"ideaboard-backup"')) return false;
  const file = backupFile();
  try {
    await fs.mkdir(BACKUP_DIR(), { recursive: true });
    await fs.writeFile(file + '.tmp', text);
    await fs.rename(file + '.tmp', file);
    const old = (await fs.readdir(BACKUP_DIR())).filter((f) => BACKUP_RE.test(f)).sort().slice(0, -BACKUPS_KEPT);
    for (const f of old) await fs.unlink(path.join(BACKUP_DIR(), f));
    return true;
  } catch { return false; }
}

// ------------------------------------------------------------- system tray

let tray = null;
let quitting = false;              // true once the app is really closing, not just hiding
let toldAboutTray = false;

const keepsRunning = () => readSettings().closeToTray !== false;

function showWindow() {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title).slice(0, 100), body: String(body).slice(0, 200) });
  n.on('click', showWindow);
  n.show();
}

function updateTray() {
  if (!keepsRunning()) {
    if (tray) { tray.destroy(); tray = null; }
    return;
  }
  if (tray) return;
  const size = IS_MAC ? 18 : 32;                 // the Mac menu bar shows it at its real size
  const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: size, height: size });
  tray = new Tray(icon);
  tray.setToolTip('Idea Board');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Idea Board', click: showWindow },
    { label: 'New note', click: () => summon() },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  if (!IS_MAC) tray.on('click', showWindow);      // on a Mac a click opens the menu
}

// ------------------------------------------------------------- new versions

const RELEASES_API = 'https://api.github.com/repos/akbyk/ideaboard/releases?per_page=20';
const RELEASES_PAGE = 'https://github.com/akbyk/ideaboard/releases/tag/';
const CHECK_EVERY = 12 * 60 * 60 * 1000;

const checksUpdates = () => readSettings().updateCheck !== false;
let lastCheck = null;              // { at, result }

/** Asks GitHub for the list of releases; nothing about the user or the board is sent. Nothing is downloaded. */
async function checkUpdates(force) {
  if (!force && !checksUpdates()) return null;
  if (!force && lastCheck && Date.now() - lastCheck.at < CHECK_EVERY) return lastCheck.result;
  let result;
  try {
    const res = await net.fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const found = pickUpdate(await res.json(), app.getVersion());
    result = { ok: true, version: found && found.version, url: found && RELEASES_PAGE + encodeURIComponent(found.tag) };
    lastCheck = { at: Date.now(), result };
  } catch { result = { ok: false }; }          // offline: asked again in an hour
  return result;
}

// ------------------------------------------------------- start with Windows

// Windows itself keeps this setting, so it also follows what is chosen in Task Manager.
const HIDDEN_ARG = '--hidden';
const canOpenAtLogin = () => process.platform === 'win32' && app.isPackaged;

function opensAtLogin() {
  if (!canOpenAtLogin()) return null;
  return app.getLoginItemSettings({ args: [HIDDEN_ARG] }).executableWillLaunchAtLogin;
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
    return { shortcut, active: shortcutActive, closeToTray: keepsRunning(), version: app.getVersion(), updateCheck: checksUpdates(), openAtLogin: opensAtLogin() };
  });
  ipcMain.handle('ib:set-shortcut', (event, accelerator) => {
    if (!isOurPage(event)) return null;
    return applyShortcut(accelerator);
  });
  ipcMain.handle('ib:reset-shortcut', (event) => {
    if (!isOurPage(event)) return null;
    return applyShortcut(DEFAULT_SHORTCUT);
  });
  ipcMain.handle('ib:set-close-to-tray', (event, on) => {
    if (!isOurPage(event)) return null;
    writeSettings({ ...readSettings(), closeToTray: on === true });
    updateTray();
    return keepsRunning();
  });
  ipcMain.handle('ib:check-updates', (event, force) => (isOurPage(event) ? checkUpdates(force === true) : null));
  ipcMain.handle('ib:set-update-check', (event, on) => {
    if (!isOurPage(event)) return null;
    writeSettings({ ...readSettings(), updateCheck: on === true });
    return checksUpdates();
  });
  ipcMain.handle('ib:set-open-at-login', (event, on) => {
    if (!isOurPage(event) || !canOpenAtLogin()) return null;
    app.setLoginItemSettings({ openAtLogin: on === true, args: [HIDDEN_ARG] });
    return opensAtLogin();
  });
  ipcMain.handle('ib:notify', (event, title, body) => {
    if (isOurPage(event)) notify(title, body);
  });
  ipcMain.handle('ib:backup-due', (event) => isOurPage(event) && !fsSync.existsSync(backupFile()));
  ipcMain.handle('ib:save-backup', (event, text) => (isOurPage(event) ? saveBackup(text) : false));
  ipcMain.handle('ib:open-backups', async (event) => {
    if (!isOurPage(event)) return;
    await fs.mkdir(BACKUP_DIR(), { recursive: true });
    await shell.openPath(BACKUP_DIR());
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

/** Where the window was last time, as long as that is still on a connected screen. */
function lastWindow() {
  const b = readSettings().window;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return { width: 1280, height: 820 };
  const seen = screen.getAllDisplays().some(({ workArea: a }) =>
    b.x + b.width > a.x + 120 && b.x < a.x + a.width - 120 && b.y >= a.y - 8 && b.y < a.y + a.height - 60);
  const size = { width: b.width, height: b.height };
  return seen ? { x: b.x, y: b.y, ...size } : size;
}

/** Windows opens a window a few pixels off from what was asked, so saving the plain size would
    make it grow at every start. Save what was asked for, plus what the user changed since. */
function rememberWindow(win, asked, opened, maximized) {
  const now = win.getNormalBounds();
  const bounds = {};
  for (const k of ['x', 'y', 'width', 'height']) bounds[k] = (asked[k] ?? opened[k]) + now[k] - opened[k];
  writeSettings({ ...readSettings(), window: { ...bounds, maximized } });
}

function createWindow(hidden = false) {
  const asked = lastWindow();
  const win = new BrowserWindow({
    ...asked,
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

  const opened = win.getNormalBounds();
  // Maximising also shows the window, so when starting hidden it has to wait until it is opened.
  let maximizeLater = readSettings().window?.maximized === true;
  const maximizeNow = () => { if (maximizeLater) { maximizeLater = false; win.maximize(); } };
  if (hidden) win.once('show', maximizeNow);
  else {
    maximizeNow();
    win.once('ready-to-show', () => win.show());
  }

  // The board does its own zooming; stop the browser-level pinch zoom from fighting it.
  // It has to be set again for every page, and only works once there is one.
  win.webContents.on('dom-ready', () => { win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}); });

  // The app never opens windows or leaves its own address. Web links (the GitHub icon,
  // links written on the back of a note) open in the normal browser; nothing else may.
  win.webContents.setWindowOpenHandler(({ url }) => {
    let target = null;
    try { target = new URL(url); } catch { /* not a link */ }
    if (target && (target.protocol === 'https:' || target.protocol === 'http:')) shell.openExternal(target.href);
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
  // Closing the window keeps the app in the system tray, so the shortcut and reminders still work.
  win.on('close', (event) => {
    rememberWindow(win, asked, opened, maximizeLater || win.isMaximized());
    if (quitting || !tray) return;
    event.preventDefault();
    if (win.isFullScreen()) {
      // a Mac leaves a black screen behind when a full screen window is hidden too early
      if (IS_MAC) win.once('leave-full-screen', () => win.hide());
      win.setFullScreen(false);
    }
    if (!IS_MAC || !win.isFullScreen()) win.hide();
    if (!toldAboutTray && !readSettings().trayExplained) {
      notify('Idea Board is still running', `Find it in the ${IS_MAC ? 'menu bar' : 'system tray'}. You can turn this off in Settings.`);
      writeSettings({ ...readSettings(), trayExplained: true });
    }
    toldAboutTray = true;
  });
  win.on('query-session-end', () => { quitting = true; });   // Windows is shutting down
  win.on('session-end', () => { quitting = true; });
  win.on('closed', () => { mainWindow = null; });
  return win;
}

// Two copies would fight over the same saved board, so only one may run.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(HIDDEN_ARG)) showWindow();
  });

  app.on('before-quit', () => { quitting = true; });
  app.setAppUserModelId('dev.alaz.ideaboard');   // Windows shows notifications under this name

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
    updateTray();
    createWindow(process.argv.includes(HIDDEN_ARG) && tray !== null);   // hidden only when the tray can bring it back
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(); else showWindow();
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
