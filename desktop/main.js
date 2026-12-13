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

const { app, BrowserWindow, Menu, protocol, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const SCHEME = 'app';
const HOST = 'ideaboard';
const ORIGIN = `${SCHEME}://${HOST}`;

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
    webPreferences: {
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
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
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

    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }

    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
