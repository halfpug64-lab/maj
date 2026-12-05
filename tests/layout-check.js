#!/usr/bin/env node
// Layout check for the iPhone Duo (and a regular phone and an iPad).
//
//   node tests/layout-check.js            run every check
//   node tests/layout-check.js --shots    also save screenshots to tests/shots/
//   node tests/layout-check.js --only=duo only the sizes whose name contains "duo" (any case)
//
// Needs Playwright with Chromium (npm i playwright && npx playwright install chromium).
//
// What it does, at each screen size:
//   - serves the repo with env(safe-area-inset-right,0px) swapped for the side status bar's width
//     (84 on the Duo), since Chromium can't show the real one
//   - opens the home screen in every theme and checks each button there is on screen and that a tap at its
//     middle lands on it (nothing drawn over it)
//   - starts an American game, a Chinese game and a Canasta hand and checks the top bar the same way
//   - warns when a button is partly cut off at the top or bottom (still tappable)
//   - fails if unblockSplash() had to rescue a covered home screen button (the CSS is wrong)
//   - checks nothing tappable sits under the clock (the top-right 84 x 110 corner) when there's a side bar
//   - checks the page is never wider than the screen (iOS would zoom the whole page out)
//   - fails on any script error the page throws
//   - plays into the middle of an American and a Chinese hand (55 discards, two exposures for each opponent, the two
//     longest hands on the card starred) in Table view and in Fit to screen, then fails if a hand pattern is cut off,
//     the discards need scrolling to see, an opponent's exposures run past their name card, the page scrolls when the
//     layout should fit the screen, or The Card, How to play or Settings scrolls sideways
// Exits 1 if anything fails.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.argv.includes('--shots');
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).toLowerCase();
const SHOT_DIR = path.join(__dirname, 'shots');

// inset = what iOS reports for env(safe-area-inset-right); clock = the corner the icons actually fill.
const SIZES = [
  { name: 'Duo closed', width: 466, height: 678, inset: 84, clock: { w: 84, h: 110 } },
  { name: 'Duo open sideways', width: 890, height: 626, inset: 84, clock: { w: 84, h: 110 } },
  { name: 'iPhone', width: 393, height: 852, inset: 0, mobile: true },
  { name: 'iPhone sideways', width: 852, height: 393, inset: 59, mobile: true },
  { name: 'iPad', width: 820, height: 1180, inset: 0, mobile: true },
  { name: 'iPad sideways', width: 1180, height: 820, inset: 0, mobile: true },
];

// Theme keys from applyTheme() in index.html ('default' plus the editions).
const THEMES = ['default', 'nyc', 'paris', 'ocean', 'celestial', 'forest', 'desert', 'arctic', 'garden', 'volcano', 'candy', 'easy'];

const NEWS_ID = (fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').match(/const NEWS_ID='([^']+)'/) || [])[1] || '';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ico': 'image/x-icon' };

// One static server; the first path segment is the fake inset, e.g. /84/index.html.
function serve() {
  const server = http.createServer((req, res) => {
    const m = decodeURIComponent(req.url.split('?')[0]).match(/^\/(\d+)(\/.*)$/);
    if (!m) { res.writeHead(404); return res.end(); }
    const inset = m[1];
    let file = path.join(ROOT, m[2] === '/' ? '/index.html' : m[2]);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    const ext = path.extname(file);
    let body = fs.readFileSync(file);
    if (['.html', '.js', '.css'].includes(ext)) body = body.toString('utf8').replace(/env\(safe-area-inset-right,\s*0px\)/g, inset + 'px');
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

// Runs in the page. Checks the buttons under `scope` and the page width.
function inspect({ scope, clock, width }) {
  const problems = [], warnings = [];
  const W = Math.min(innerWidth, width), H = innerHeight;   // a phone widens the page to fit anything too wide: use the real screen width
  const sw = document.documentElement.scrollWidth;
  if (sw > W) problems.push(`page is ${sw}px wide on a ${W}px screen (iOS would zoom out)`);
  const root = document.querySelector(scope);
  if (!root) return { problems: [`${scope} not found`], warnings, checked: 0 };
  // unblockSplash() rescues covered home screen buttons at runtime by turning off clicks on whatever covers them.
  // If it had to, the page's CSS is wrong (a decoration is missing pointer-events:none), so say so.
  for (const el of root.querySelectorAll('[style*="pointer-events"]'))
    if (el.style.pointerEvents === 'none') problems.push(`${el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).trim().replace(/\s+/g, '.')} covered a button until unblockSplash() turned off its clicks: give it pointer-events:none in the CSS`);
  const label = el => (el.id ? '#' + el.id : el.tagName.toLowerCase()) + ` "${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
  const els = [...root.querySelectorAll('button, a[href], [role=button], [role=tab], [role=radio], select, input:not([type=hidden])')]
    .filter(el => el.offsetWidth && el.offsetHeight && !el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden');
  let checked = 0;
  for (const el of els) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    checked++;
    if (r.left < -1 || r.right > W + 1) { problems.push(`${label(el)} runs off the side of the screen (${Math.round(r.left)} to ${Math.round(r.right)} of ${W})`); continue; }
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (y < 0 || y > H) { problems.push(`${label(el)} is off screen and can't be scrolled to`); continue; }
    if (r.top < -1 || r.bottom > H + 1) warnings.push(`${label(el)} is cut off at the ${r.top < 0 ? 'top' : 'bottom'} of the screen (${Math.round(Math.max(-r.top, r.bottom - H))}px hidden)`);
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === el || el.contains(hit))) {
      const what = hit ? (hit.id ? '#' + hit.id : hit.tagName.toLowerCase() + (hit.className && typeof hit.className === 'string' ? '.' + hit.className.trim().split(/\s+/).join('.') : '')) : 'nothing';
      problems.push(`${label(el)} is covered: a tap at its middle hits ${what}`);
    }
    if (clock && r.right > W - clock.w && r.top < clock.h && r.bottom > 0) problems.push(`${label(el)} is under the clock (top-right ${clock.w} x ${clock.h})`);
  }
  return { problems, warnings, checked };
}

// Runs in the page mid-hand. Things a player would have to tap, scroll or squint to see.
function inspectGame({ fit, width }) {
  const problems = [], warnings = [];
  // On a phone the browser widens the page to fit anything too wide (iOS zooms out), so compare with the real screen width
  const W = Math.min(innerWidth, width), H = innerHeight, de = document.documentElement;
  if (de.scrollWidth > W) problems.push(`page is ${de.scrollWidth}px wide on a ${W}px screen (iOS would zoom out)`);
  // Fit to screen and Table view promise no page scrolling. Phones held sideways (under 560 tall) let Fit to screen scroll on purpose.
  if (fit && de.scrollHeight > H + 2) problems.push(`page scrolls (${de.scrollHeight}px tall on a ${H}px screen) in a layout that should fit`);
  for (const el of document.querySelectorAll('.hpat')) {
    if (!el.offsetWidth) continue;
    const box = el.closest('.bubble, .hint') || el.parentElement, r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (el.scrollWidth > el.clientWidth + 1 || r.right > b.right + 1) problems.push(`hand "${el.textContent.trim()}" is cut off`);
  }
  for (const d of document.querySelectorAll('.discards')) {
    if (!d.offsetWidth || getComputedStyle(d).overflowY === 'visible') continue;
    // fitDiscards() shrinks the tiles until they fit; at its smallest size (14px) a very full table may still scroll a little
    if (d.scrollHeight > d.clientHeight + 2) (d.classList.contains('fitted') ? warnings : problems).push(`the discards need scrolling to see (${d.scrollHeight}px of tiles in a ${d.clientHeight}px box${d.classList.contains('fitted') ? ', already at the smallest tile size' : ''})`);
  }
  for (const s of document.querySelectorAll('.seat')) {
    const sr = s.getBoundingClientRect();
    for (const e of s.querySelectorAll('.exp')) {
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > sr.right + 1 || r.left < sr.left - 1 || r.bottom > sr.bottom + 1)) {
        problems.push(`${s.querySelector('.pname')?.textContent || s.id}'s exposures run past their name card`); break;
      }
    }
  }
  return { problems, warnings };
}

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const failures = [], notes = [];
  let total = 0;

  const sizes = SIZES.filter(s => s.name.toLowerCase().includes(ONLY));
  for (const size of sizes) {
    const open = async (url, theme, extraStorage = {}, extraSettings = {}) => {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: !!size.mobile,
        hasTouch: !!size.mobile, serviceWorkers: 'block' });
      await ctx.addInitScript(([settings, news, extra]) => {
        if (sessionStorage.getItem('__seeded')) return;      // seed once, so a page's own redirect keeps its changes
        sessionStorage.setItem('__seeded', '1');
        localStorage.clear();
        localStorage.setItem('amj_settings', JSON.stringify(settings));
        localStorage.setItem('amj_news', news);
        for (const k in extra) localStorage.setItem(k, extra[k]);
      }, [{ bg: theme, rack: theme, tiles: theme === 'default' ? 'regular' : theme, ...extraSettings }, NEWS_ID, extraStorage]);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${base}/${size.inset}/${url}`, { waitUntil: 'load' });
      await page.waitForTimeout(900);   // let the start-up timers (theme, unblockSplash) run
      return { ctx, page, errors };
    };

    const check = async (what, page, errors, scope) => {
      const { problems, warnings, checked } = await page.evaluate(inspect, { scope, clock: size.inset ? (size.clock || null) : null, width: size.width });
      total += checked;
      for (const e of errors) problems.push('script error: ' + e);
      const tag = `${size.name} (${size.width}x${size.height}), ${what}`;
      if (problems.length) failures.push(...problems.map(p => `${tag}: ${p}`));
      notes.push(...warnings.map(p => `${tag}: ${p}`));
      console.log(`${problems.length ? 'FAIL' : warnings.length ? 'warn' : 'ok  '} ${tag} (${checked} buttons)`);
      if (SHOTS || problems.length) await page.screenshot({ path: path.join(SHOT_DIR, `${size.name}-${what}`.replace(/[^\w-]+/g, '_') + '.png') });
    };

    // Home screen, every theme
    for (const theme of THEMES) {
      const { ctx, page, errors } = await open('index.html', theme);
      await check(`home screen, ${theme} theme`, page, errors, '#splash');
      await ctx.close();
    }

    // In a game: the top bar (and anything else on the page) for each game
    for (const game of ['american', 'hk']) {
      const { ctx, page, errors } = await open('index.html', 'default');
      await page.click(`#splash [data-game="${game}"]`);
      await page.click('#btnStart');
      await page.waitForTimeout(900);
      await check(`${game === 'hk' ? 'Chinese' : 'American'} game top bar`, page, errors, '.bar-in');
      await ctx.close();
    }
    // Mid-hand, in the two layouts that fit the screen
    for (const game of ['american', 'hk']) for (const layout of ['table', 'fit']) {
      const { ctx, page, errors } = await open('index.html', 'default', {}, { layout, game, botSpeed: 'slow' });
      await page.click('#btnStart');
      await page.waitForTimeout(3000);
      await page.evaluate(() => {
        if (phase === 'charleston') startPlay();
        for (let i = 0; i < 55 && wall.length; i++) discards.push(wall.pop());
        for (const i of [1, 2, 3]) for (let k = 0; k < 2; k++) {
          const t = players[i].hand.splice(0, 3);
          players[i].exp.push(GAME === 'hk' ? { type: 'pung', tiles: t } : { tiles: t, n: 3, k: t[0].k });
        }
        if (GAME !== 'hk') [...HANDS].sort((a, b) => displayPat(b).length - displayPat(a).length).slice(0, 2).forEach(toggleStar);
        render();
      });
      await page.waitForTimeout(600);
      const what = `${game === 'hk' ? 'Chinese' : 'American'} mid-hand, ${layout === 'fit' ? 'Fit to screen' : 'Table view'}`;
      const { problems, warnings } = await page.evaluate(inspectGame, { fit: layout === 'table' || size.height >= 560, width: size.width });
      // The Card / How to play / Settings must not scroll sideways
      if (layout === 'table') for (const b of ['#btnCard', '#btnHelp', '#btnSettings']) {
        if (!(await page.$eval(b, e => !!e.offsetWidth).catch(() => false))) continue;
        await page.click(b); await page.waitForTimeout(500);
        const wide = await page.evaluate(() => [...document.querySelectorAll('#modal .box, .modal .box')].filter(e => e.offsetWidth && e.scrollWidth > e.clientWidth + 2).map(e => `${e.clientWidth} of ${e.scrollWidth}px`));
        for (const x of wide) problems.push(`${b} opens a box that scrolls sideways (${x})`);
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        await page.evaluate(() => document.querySelectorAll('#modal .x, #modal [data-close]').forEach(x => x.click()));
        await page.waitForTimeout(200);
      }
      for (const e of errors) problems.push('script error: ' + e);
      const tag = `${size.name} (${size.width}x${size.height}), ${what}`;
      failures.push(...problems.map(p => `${tag}: ${p}`));
      notes.push(...warnings.map(p => `${tag}: ${p}`));
      console.log(`${problems.length ? 'FAIL' : warnings.length ? 'warn' : 'ok  '} ${tag}`);
      if (SHOTS || problems.length) await page.screenshot({ path: path.join(SHOT_DIR, `${size.name}-${what}`.replace(/[^\w-]+/g, '_') + '.png') });
      await ctx.close();
    }
    {
      const { ctx, page, errors } = await open('canasta.html?deal=1', 'default');
      await check('Canasta game top bar', page, errors, '.top');
      await ctx.close();
    }
  }

  await browser.close();
  server.close();
  console.log(`\nChecked ${total} buttons across ${sizes.length} screen sizes.`);
  if (notes.length) {
    console.log(`\n${notes.length} warning(s) (still usable, but partly hidden):`);
    for (const n of notes) console.log('  - ' + n);
  }
  if (failures.length) {
    console.log(`\n${failures.length} problem(s):`);
    for (const f of failures) console.log('  - ' + f);
    process.exit(1);
  }
  console.log('Everything fits and every button can be tapped.');
}

main().catch(e => { console.error(e); process.exit(1); });
