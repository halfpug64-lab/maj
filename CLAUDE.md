# Notes for working on this project

Browser games: American Mah Jongg and Chinese mahjong (`index.html` + `hk.js`) and American Canasta (`canasta.html`).
Live at https://halfpug64-lab.github.io/maj/ (GitHub Pages builds the working branch).
Bump `VERSION` in `sw.js` on every deploy so phones pick up the new files. When `hk.js` changes, also bump the
`hk.js?v=` number in `index.html` (use the new `VERSION` number by habit). The offline cache serves `?v=` scripts instantly,
so that number is what keeps the page and its script in step. `index.html` is the only place that names it: `sw.js`
reads every `?v=` script out of the saved pages at install, so don't list them in `FILES`.

**Home screen buttons must always be clickable.** Decorations on the start screen (`.splash-skyline` and friends) must have
`pointer-events:none`: a skyline drawn over the buttons once made "Deal me in" dead in the Paris and NYC themes.
`unblockSplash()` also frees any covered button at runtime, taps made while the page is still loading are queued, and a
watchdog offers "Reload a fresh copy" if the game doesn't start. Check with `document.elementFromPoint` on each button
across themes and window sizes after any start-screen change.
The "What's new" pop-up lives in `index.html` (`NEWS` and `NEWS_ID`). For a new batch of updates, rewrite `NEWS` and change `NEWS_ID` so it shows once again.

## iPhone Duo (the owner plays on one, often as a Home Screen app)

Sizes in points: closed 466 x 678; open about 890 x 626 sideways. Test at these, plus a regular phone and an iPad.

**The side status bar.** On the closed screen and when open sideways, the clock, Wi-Fi and battery sit in a column on
the right instead of across the top. iOS reports the whole right edge as reserved (`env(safe-area-inset-right)`, about 84),
but the icons only fill the top corner (roughly the top 110 points).

- The page cannot draw into that strip, except for its background. iOS fills it with the page's background,
  which is why the game table looks edge to edge. While the start screen (`#splash`) is up, a small script gives
  `body` the start screen's gradient so the strip matches. Don't set a flat color there: it shows as a bar.
- Only things in the top corner need to stay clear of the clock: the top bar's buttons (they keep
  `padding-right: max(16px, env(safe-area-inset-right))`) and the right-hand player's name card in table view
  (pushed down with `calc(min(env(safe-area-inset-right,0px),1px)*60)`, which is 60px with a side inset and 0 without).
- Anything centered top-to-bottom (the start screen, side racks) can ignore the reserved edge on tall sideways screens:

  ```css
  @media (min-width:600px) and (orientation:landscape) and (min-height:500px) { /* use even 16px sides */ }
  ```

  Regular iPhones held sideways are under 500 points tall, so they skip this and keep the inset: their camera cutout
  sits in the middle of that edge.

**Width.** Anything wider than the screen makes iOS zoom the whole page out. The top bar needs the
`@media (max-width:480px)` rules (no logo, tighter buttons) to fit the closed screen.

**How to check.** Playwright's Chromium can't show the real side bar. Fake it by serving the pages with
`env(safe-area-inset-right,0px)` replaced by `84px`, and draw an 84 x 110 box in the top-right corner to see what the
clock would cover. Also check `document.documentElement.scrollWidth === innerWidth` at every size.

**If something only breaks on the phone:** pages show load errors in a red box (file and line), and
`?debug=1` adds a tap tracer (where each tap lands and what it hit).

**Automated layout check.** `node tests/layout-check.js` runs all of the above in Playwright (Duo closed and open
with the fake 84px side bar, a regular iPhone both ways, an iPad both ways, every home screen theme, and the top bar in
each game, plus each mahjong game mid-hand in Table view and Fit to screen: hands cut off with "…", discards that need
scrolling, opponents' exposures past their name card, boxes that scroll sideways). Add `--only=duo` to test some sizes, `--shots` to save screenshots to `tests/shots/`. It also runs on GitHub
Actions on every push that touches the pages.
