# Idea Board

A corkboard for catching ideas. You write an idea on a sticky note, pin it, connect related notes with string, and stamp each one DISMISSED or FOLLOWED UP to send it to the archive. Ideas worth keeping can go in a scrapbook. It runs on a website (also offline) and as a Windows app.

Built with Java 21 and Spring Boot 4.1. The frontend is plain HTML, CSS and JS, with no build step.

## Run it

You need JDK 21 and Maven, or IntelliJ IDEA (it comes with Maven).

```
mvn spring-boot:run
```

Then open http://localhost:8080.

In IntelliJ: open the folder, wait for Maven to import, then run `IdeaBoardApplication`.

Run the tests (they check the security headers, the offline files and that write requests are refused):

```
mvn test
```

## How to use it

**Notes**

| Action | How |
|---|---|
| New idea | Click a paper stack, type, press Enter, then click to pin it. Esc keeps the text for next time |
| Sticky-note colour | Click a colour dot next to the sticky-note stack |
| Draw on a note | While writing, click the pencil next to the paper. Ctrl+Z undoes a line |
| Add a picture | The picture stack on the tray, or paste or drop an image file on the board |
| Move | Drag it |
| Edit | Double-click it. On a picture this picks it up, so + and − can resize it |
| Everything else | Right-click a note (hold it on a touch screen): colour, back of the note, tags, reminder, strings, stamps, copy, delete |
| Details, links and a checklist | Write on the back, from that menu |
| Reminder | Remind me, from that menu. The bell at the top right shows what is due |
| Delete | Drag it onto the trash, or press Delete |
| Select several | Shift+click notes, or Shift+drag a box around them. Then move, colour, stamp, tag, copy or delete them together |

**Organising**

| Action | How |
|---|---|
| Connect notes | Click a yarn spool, click note A, then click note B. Esc stops |
| Label a string | Choose Strings in the note's menu |
| Cut a string | Double-click the string |
| Labelled area | Click "area" on the tray and drag a box. Drag its label to move it with the notes inside, drag the corner to resize it |
| Review | Drag DISMISSED or FOLLOWED UP onto a note. It goes to the archive |
| Keep stamped notes on the board | Settings, untick "Stamped notes go straight to the archive". Then drop stamped notes in the archive box on the tray |
| Archive | Top-right button. Shows the dismissed : followed up count |
| Help | The ? button, or the ? key. "Show me around" there repeats the tour from the first visit |
| Search | Magnifying glass, or Ctrl+F. Looks through the board, the archive and every corkboard. `#tag` finds a tag |
| Older ideas | Once a week the bell brings back a few ideas you have not stamped yet. Settings, Older ideas turns it off or lets you look any time |

**Board**

| Action | How |
|---|---|
| Undo / redo | Buttons at the top left, or Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) |
| Pan / zoom | Drag the empty board / mouse wheel, pinch, or Ctrl+scroll |
| Show all notes | Button next to the zoom, or F |
| Save the board as a picture | Download button, top right (high-resolution PNG) |
| Export / import notes | Settings, Export as text / Import (paste the file, or a list with one idea per line) |
| Full backup | Settings, Back up everything / Restore |

**Keyboard.** Tab moves through the notes and tools. On a note: arrow keys move it, Enter edits, B opens the back, T edits tags, M opens the menu, Delete removes it. Anywhere on the board: Ctrl+A selects all, + / − zoom, 0 goes back to 100%, F fits all notes, / or Ctrl+F searches. To connect notes, press Enter on a yarn spool and then on each note.

## Scrapbook

The book icon at the top right of the corkboard opens the scrapbook (`/scrapbook.html`), on the website and in the desktop app. It is a book of two-page spreads for keeping the ideas you caught:

| Action | How |
|---|---|
| Open / close the book | Click the cover; the left arrow on pages 1–2 closes it. Rename it from the cover |
| Turn pages | Arrow buttons, or the arrow keys / Page Up / Page Down. The + after the last pages adds two new ones (the arrow keys never add pages) |
| Add things | From the tray: notes on any paper, washi tape, handwriting (Aa), stickers, photos (you can also paste or drop them), and notes copied from the corkboard ("from board" — followed-up ideas keep their stamp). Each one follows the mouse; click to stick it down |
| Draw | The pen. Lines close together in the same ink become one drawing. The eraser takes away whole lines. Esc puts either down |
| Change something | Click it. Drag to move, drag the round handle to turn and resize (Shift snaps the angle). The toolbar has edit, tape, colour, frame, front/back, copy and delete |
| Keyboard | Delete, Ctrl+D copy, arrows nudge, [ ] turn, + / − size, Enter edits, Ctrl+Z / Ctrl+Y undo and redo (it turns to the page that changed) |
| See all pages | "All pages" under the book. Click one to go there |
| Save a spread as a picture | Download button, top right |
| Save the whole book as a PDF | The page button next to it |

The scrapbook is saved in the browser / app like the board (photos in IndexedDB). On phones it shows one page at a time. The page, cover and desk textures are generated for this project; the stickers are drawn in SVG for it.

## Where data lives

Each visitor's boards and scrapbook are saved in **their own browser** (localStorage, with pictures in IndexedDB). Nothing is stored on the server, so:

- different browsers and devices see different boards
- clearing browser data wipes that browser's board, so save a backup now and then
- there are no accounts, no database and no user data on your server to leak

**Moving or backing up.** Settings, Back up everything makes one file with every corkboard, the archive, the scrapbook and all pictures. Restore it on the other side; it replaces what is there. The text export only covers the current board, and importing it adds to what is there.

**Two tabs.** If the board is open in two tabs, changes from both are merged. If the same note was changed in both, the tab that saves last wins.

**Damaged data.** If saved data can't be read, it is set aside instead of overwritten, and no pictures are deleted. Settings then shows a button to download it.

## Offline and installing the website

After the first visit the website also works without a connection (`static/sw.js`), and it can be installed as an app from Chrome or Edge: Settings, Install Idea Board, or the install button in the address bar (`static/manifest.json`). The site also asks the browser not to clear its data when the disk fills up. When there is a connection, pages, styles and scripts always come from the network, so a new deploy shows up right away. This needs HTTPS or localhost.

If you add a file the pages need, add it to `FILES` in `sw.js`. If you replace an image or font under the same name, raise the number in `CACHE` there too, or returning visitors keep the old one.

## Security

The server only serves static files. It is set up for the public web:

- Only `GET` and `HEAD` requests to known static paths are allowed. Any other method or path gets a 403.
- No sessions, cookies, login form, or Spring's auto-generated default password.
- Strict Content-Security-Policy: `default-src 'none'`, scripts and styles only from this site, no `unsafe-inline`, and no framing (`frame-ancestors 'none'`).
- Other headers:
  - HSTS
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - a locked-down `Permissions-Policy`
  - COOP / COEP / CORP set to same-origin
- Error pages never include stack traces or exception details.
- In the browser, user text is only ever written with `textContent` or `value`, never as HTML, so notes can't inject scripts. Saved data is checked and cleaned when it loads.

## Desktop app (Windows)

The `desktop/` folder wraps the same web app in Electron, so it runs as a normal Windows program with its own icon and installer. It reads `src/main/resources/static` directly, so any change to the web app shows up in the desktop app too.

Try it in a window while developing (you need Node.js):

```
cd desktop
npm install
npm start
```

F11 toggles fullscreen. In this dev mode F12 opens the developer tools.

The window is borderless: the app draws its own top bar, with the usual minimise, maximise and close buttons on it.

**Desktop-only extras:**

- **Corkboards** (top right): up to 5 boards, each with its own notes, strings and archive. Rename, delete or add boards there. The current board's name is in the title bar.
- **Tearing pictures**: the + in the title bar opens a file picker. Drag across the picture to tear pieces off (Undo tear / Start over if you change your mind), then "Put it on the board". Before you pin it, + and − make it bigger or smaller.
- **System tray**: closing the window keeps the app running in the tray, so the hotkey and reminders still work. Right-click the tray icon to quit. Turn this off in Settings, Closing the window.
- **Window**: opens where you left it, at the same size.
- **Reminders** show as Windows notifications while the app is running.
- **Start with Windows**: Settings, Starting. It opens quietly in the tray. Windows keeps this setting, so Task Manager's Startup page shows it too.
- **New versions**: at most twice a day the app asks GitHub for the list of releases and shows a link in the title bar when there is a newer one. Nothing about you or your board is sent and nothing is downloaded by itself. Settings, New versions turns it off. Betas are only offered to people already on a beta.
- **Automatic backups**: once a day the app saves a full backup and keeps the last 7. Settings, Automatic backups opens the folder; use Restore to load one.

**Quick note hotkey.** Press `Alt+Shift+N` from any program and Idea Board comes to the front with the editor open on the paper you used last (sticky note colour, white, notebook page or grid strip). Anything half-written in the scrapbook is kept. It only works while the app is running (the tray counts). Change it in Settings: click Change, press the new keys, done. A shortcut must include Ctrl, Alt or the Windows key, and it is refused if another program already uses it.

Build the installer:

```
cd desktop
npm run dist
```

The installer is created at `desktop/dist/IdeaBoard-Setup-0.3.0-beta.2.exe`. Raise `version` in `desktop/package.json` for each release, so Windows treats it as an update. Double-click it to install. It adds a desktop shortcut and a Start menu entry.

### Tests

```
cd desktop
npm test
```

This starts the real app, hidden and with empty temporary profiles, and checks saving, backing up, restoring, damaged data and full storage (`backup.test.js`), and what you see and do on the board and in the scrapbook (`board.test.js`). It takes about two minutes and never touches your own board.

### Mac

A Mac app can only be built on a Mac. GitHub does it: on the repository page open Actions, "Mac app", Run workflow. When it is done, the two .dmg files (arm64 for Apple silicon, x64 for Intel) are at the bottom of that run. On a Mac of your own, `npm run dist:mac` does the same.

The app is not notarized by Apple (that needs a paid developer account), so macOS blocks it the first time. Open it once, then System Settings, Privacy & Security, Open Anyway. "Start with Windows" has no Mac version yet.

Good to know:

- The board is saved in the app's own storage (`%APPDATA%\Idea Board`), so it is separate from the board on the website. Uninstalling keeps it.
- The first build on Windows can fail with "Cannot create symbolic link: A required privilege is not held by the client". Turn on Developer Mode (Settings, then For developers), or run the terminal as administrator, and build again.
- The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC" the first time. Click More info, then Run anyway. Removing the warning needs a paid code-signing certificate.
- Same safety rules as the website: the page cannot reach Node or your files, the same Content-Security-Policy is applied, it can't navigate to other sites, and the page is granted no permissions. Web links (http and https only) open in your normal browser. The page can only ask the app for a few fixed things, listed in `desktop/preload.js`.
- Only one copy runs at a time, because two copies would fight over the same saved board.

## Deploying to Cloudflare (recommended)

The app is fully static, so Cloudflare serves the `src/main/resources/static` folder directly. It's free, comes with HTTPS and DDoS protection, and needs no Java on the server.

- `wrangler.jsonc` tells Cloudflare which folder to serve.
- `static/_headers` holds the same security headers that `SecurityConfig.java` sets.
- `static/404.html` is the not-found page.

You need Node.js and a free Cloudflare account. First time:

```
npx wrangler login
npx wrangler deploy
```

You get a `https://ideaboard.<your-subdomain>.workers.dev` URL. After that, run `npx wrangler deploy` whenever you change something. To preview locally with Cloudflare's own server first: `npx wrangler dev`.

To use your own domain: Cloudflare dashboard → Workers & Pages → ideaboard → Settings → Domains & Routes.

The Spring Boot app still works for local development (`mvn spring-boot:run`). Keep both header sets the same if you change one.

## Deploying elsewhere (Spring Boot / Docker)

Put it behind HTTPS. The app reads `X-Forwarded-*` headers from the proxy, so HSTS works behind it. The port comes from the `PORT` environment variable (default 8080).

```
docker build -t ideaboard .
docker run -p 8080:8080 ideaboard
```

The image runs as a non-root user.

## Assets

The web-sized images and the font are in `src/main/resources/static/assets/`. The papers, pin, yarn, bin, archive drawer and app icon were made for this project; `tools/make-images.py` draws them all except the icon, which is put together from the note and the pin. The stamp is cut from a CC0 photo on Wikimedia Commons and the cork is from Unsplash. `Image Sources.txt` has the links.

The `note-*.webp` and `pin-shadow.webp` files are the papers and the pin with their shadow already drawn in, because blurring hundreds of shadows live is slow. After changing a paper or the pin, make them again with `node tools/bake-shadows.js`.

## Settings, fonts and credits

The gear icon (top right) opens Settings. You can switch the note font between Handwriting (default), OpenDyslexic and Regular. The choice is saved in the browser or app and applies to notes, the editor and the archive.

OpenDyslexic is included under the SIL Open Font License; the license text is in `static/assets/OpenDyslexic-LICENSE.txt`.

## License

The code is under the MIT License, see `LICENSE`. These parts are not:

- **AlazSays**, the handwriting font, was made by akbyk for this project. All rights reserved; see `static/assets/alazsays-LICENSE.txt`.
- **OpenDyslexic** is under the SIL Open Font License.
- **The cork photo** is under the Unsplash License, and **the stamp photo** is CC0. `Image Sources.txt` has the links.
