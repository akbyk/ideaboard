# Idea Board
Live on https://ideaboard.alazd.workers.dev/! 

A corkboard for catching ideas. You write an idea on a sticky note, pin it, connect related notes with string, and stamp each one DISMISSED or FOLLOWED UP to send it to the archive.

Built with Java 21 and Spring Boot 4.1. The frontend is plain HTML, CSS and JS, with no build step.


## How to use it

| Action | How |
|---|---|
| New idea | Click a paper stack, type, press Enter, then click to pin it |
| Move a pinned note | Double-click it to unpin, drag it, drop it (it pins itself again) |
| Edit | Double-click a loose (unpinned) note |
| Delete | Drag a loose note onto the trash |
| Connect notes | Click a yarn spool, click note A, then click note B. Esc stops |
| Cut a string | Double-click the string |
| Review | Drag DISMISSED or FOLLOWED UP onto a note. It goes to the archive |
| Archive | Top-right button. Shows the dismissed : followed up count |
| Pan / zoom | Drag the empty board / mouse wheel, pinch, or ctrl+scroll |
