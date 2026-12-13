# Idea Board

A corkboard for catching ideas. You write an idea on a sticky note, pin it, connect related notes with string, and stamp each one DISMISSED or FOLLOWED UP to send it to the archive.

Built with Java 21 and Spring Boot 4.1. The frontend is plain HTML, CSS and JS, with no build step.

## Run it

You need JDK 21 and Maven, or IntelliJ IDEA (it comes with Maven).

```
mvn spring-boot:run
```

Then open http://localhost:8080.

In IntelliJ: open the folder, wait for Maven to import, then run `IdeaBoardApplication`.

Run the tests (they check the security headers and that write requests are refused):

```
mvn test
```

## How to use it

| Action | How |
|---|---|
| New idea | Click a paper stack, type, press Enter, then click to pin it |
| Sticky-note colour | Click a colour dot next to the sticky-note stack |
| Draw on a note | While writing, click the pencil next to the paper. Ctrl+Z undoes a line |
| Move a pinned note | Double-click it to unpin, drag it, drop it (it pins itself again) |
| Edit | Double-click a loose (unpinned) note |
| Delete | Drag a loose note onto the trash |
| Connect notes | Click a yarn spool, click note A, then click note B. Esc stops |
| Cut a string | Double-click the string |
| Review | Drag DISMISSED or FOLLOWED UP onto a note. It goes to the archive |
| Keep stamped notes on the board | Settings, untick "Stamping a note sends it straight to the archive". Then drop stamped notes in the archive box on the tray |
| Undo / redo | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) |
| Export / import notes | Settings, Export as text / Import (paste the file, or a list with one idea per line) |
| Save the board as a picture | Download button, top right (high-resolution PNG) |
| Archive | Top-right button. Shows the dismissed : followed up count |
| Pan / zoom | Drag the empty board / mouse wheel, pinch, or ctrl+scroll |

## Where data lives

Each visitor's board is saved in **their own browser** (localStorage). Nothing is stored on the server, so:

- different browsers and devices see different boards
- clearing browser data wipes that browser's board
- there are no accounts, no database and no user data on your server to leak
- to move a board, use Settings, Export as text, then Import on the other side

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

- **Corkboards** (the button left of the archive counter): up to 5 boards, each with its own notes, strings and archive. Rename, delete or add boards there. The current board's name is in the title bar.
- **Pictures**: the + in the title bar opens a file picker. Drag across the picture to tear pieces off (Undo tear / Start over if you change your mind), then "Put it on the board". Before you pin it, + and − make it bigger or smaller. Double-click a pinned picture to unpin it, double-click again to pick it up and resize it. Pictures are stored on this computer (inside the app's data), so they are included in a text export but not on the website.

**Quick note hotkey.** Press `Alt+Shift+N` from any program and Idea Board comes to the front with the editor open on the paper you used last (sticky note colour, white, notebook page or grid strip). It only works while the app is running. Change it in Settings (gear icon): click Change, press the new keys, done. A shortcut must include Ctrl, Alt or the Windows key, and it is refused if another program already uses it.

Build the installer:

```
cd desktop
npm run dist
```

The installer is created at `desktop/dist/IdeaBoard-Setup-0.1.0.exe`. Double-click it to install. It adds a desktop shortcut and a Start menu entry.

Good to know:

- The board is saved in the app's own storage (`%APPDATA%\Idea Board`), so it is separate from the board on the website. Uninstalling keeps it.
- The first build on Windows can fail with "Cannot create symbolic link: A required privilege is not held by the client". Turn on Developer Mode (Settings, then For developers), or run the terminal as administrator, and build again.
- The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC" the first time. Click More info, then Run anyway. Removing the warning needs a paid code-signing certificate.
- Same safety rules as the website: the page cannot reach Node or your files, the same Content-Security-Policy is applied, it can't open other sites, and it requests no permissions.
- Closing the window quits the app, and the hotkey stops working with it.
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

The web-sized images and the font are in `src/main/resources/static/assets/`. The full-size originals in the project root are git-ignored. Before going public, fill in `Image Sources.txt` and make sure each image's license allows use on a public website.

## Settings, fonts and credits

The gear icon (top right, next to the GitHub icon) opens Settings. You can switch the note font between Handwriting (default), OpenDyslexic and Regular. The choice is saved in the browser or app and applies to notes, the editor and the archive.

The sticky-note colours are recoloured copies of the yellow note, and the archive box is a recoloured file-drawer icon.

OpenDyslexic is included under the SIL Open Font License; the license text is in `static/assets/OpenDyslexic-LICENSE.txt`.
