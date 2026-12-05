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
function inspect({ scope, clock }) {
  const problems = [], warnings = [];
  const W = innerWidth, H = innerHeight;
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

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  if (SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });
  const failures = [], notes = [];
  let total = 0;

  const sizes = SIZES.filter(s => s.name.toLowerCase().includes(ONLY));
  for (const size of sizes) {
    const open = async (url, theme, extraStorage = {}) => {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: !!size.mobile,
        hasTouch: !!size.mobile, serviceWorkers: 'block' });
      await ctx.addInitScript(([settings, news, extra]) => {
        if (sessionStorage.getItem('__seeded')) return;      // seed once, so a page's own redirect keeps its changes
        sessionStorage.setItem('__seeded', '1');
        localStorage.clear();
        localStorage.setItem('amj_settings', JSON.stringify(settings));
        localStorage.setItem('amj_news', news);
        for (const k in extra) localStorage.setItem(k, extra[k]);
      }, [{ bg: theme, rack: theme, tiles: theme === 'default' ? 'regular' : theme }, NEWS_ID, extraStorage]);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${base}/${size.inset}/${url}`, { waitUntil: 'load' });
      await page.waitForTimeout(900);   // let the start-up timers (theme, unblockSplash) run
      return { ctx, page, errors };
    };

    const check = async (what, page, errors, scope) => {
      const { problems, warnings, checked } = await page.evaluate(inspect, { scope, clock: size.inset ? (size.clock || null) : null });
      total += checked;
      for (const e of errors) problems.push('script error: ' + e);
      const tag = `${size.name} (${size.width}x${size.height}), ${what}`;
      if (problems.length) failures.push(...problems.map(p => `${tag}: ${p}`));
      notes.push(...warnings.map(p => `${tag}: ${p}`));
      console.log(`${problems.length ? 'FAIL' : warnings.length ? 'warn' : 'ok  '} ${tag} (${checked} buttons)`);
      if (SHOTS) await page.screenshot({ path: path.join(SHOT_DIR, `${size.name}-${what}`.replace(/[^\w-]+/g, '_') + '.png') });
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
    console.log(`\n${notes.length} warning(s) (still tappable, but partly hidden):`);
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
