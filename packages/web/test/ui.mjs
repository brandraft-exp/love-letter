// Browser walkthrough: reach a table from the home page, then play a whole game by dragging and tapping.
// Needs a built server (pnpm build) and Chromium for playwright-core (npx playwright install chromium).
// Run: pnpm --filter <web package> test:ui
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const port = 18000 + Math.floor(Math.random() * 1000);
const dataDir = mkdtempSync(join(tmpdir(), 'reach-the-princess-ui-'));
const server = spawn('node', ['../server/dist/main.js'], {
  env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, WEB_DIST: new URL('../dist', import.meta.url).pathname },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(base + '/')).ok) break; } catch { /* retry */ }
  await new Promise((r) => setTimeout(r, 100));
}

const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 664 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const fits = async (where) => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1), `${where} scrolls the page`);

  // One tap from home to a dealt hand.
  await page.goto(base + '/');
  await page.waitForSelector('.world.ready', { timeout: 30000 });
  await page.click('.ranks button[aria-label="Guard"]');
  await page.waitForSelector('.rank-note h2:has-text("Guard")');
  await fits('home');
  await page.click('button:has-text("Play against bots")');
  await page.waitForSelector('.hand button');
  await fits('table');

  // The longer way: a room, a name, bots, options.
  await page.goto(base + '/');
  await page.click('button:has-text("Invite friends")');
  await page.waitForURL(/\/r\//);
  await page.fill('input[placeholder="Your name"]', 'Alice');
  await page.click('button:has-text("Sit down")');
  await page.selectOption('label:has-text("Bot speed") select', '1');
  await page.selectOption('label:has-text("Rounds to win") select', '1');
  await page.click('button:has-text("Add a bot")');
  await page.waitForSelector('.nm:text-is("Beatrix")');
  await page.click('button:has-text("Add a bot")');
  await page.waitForSelector('.nm:text-is("Cyrano")');
  await page.click('button:has-text("Start with 3")');

  let thrown = 0, tapped = 0;
  for (let n = 0; n < 200; n++) {
    if (await page.$('.is-final')) {
      if (thrown && tapped) break;
      await page.click('button:has-text("Play again")'); // knocked out before trying both ways to play
      await page.waitForSelector('.hand');
      continue;
    }
    const next = await page.$('.result button:has-text("Next round")');
    if (next) { await next.click(); continue; }
    if (!(await page.$('.hand button:not([disabled])'))) { await page.waitForTimeout(400); continue; }
    await page.waitForTimeout(300);
    // Never the Princess; the Countess when she is forced.
    const ranks = await page.$$eval('.hand button', (b) => b.map((x) => Number(x.dataset.rank)));
    if (!ranks.length) continue;
    const forced = ranks.includes(7) && (ranks.includes(5) || ranks.includes(6));
    const rank = forced ? 7 : Math.min(...ranks);
    const card = page.locator(`.hand button[data-rank="${rank}"]`).first();
    const from = await card.boundingBox();
    if (thrown <= tapped) {
      // Throw it: at the first rival still standing and unguarded, else onto the table.
      const seats = await page.$$eval('.seat[data-drop]', (els) => els.filter((e) => !/Out|Protected/.test(e.textContent)).map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + 30]; }));
      const to = [1, 2, 3, 5, 6].includes(rank) && seats[0] ? seats[0] : [195, 330];
      await page.mouse.move(from.x + 50, from.y + 60);
      await page.mouse.down();
      await page.mouse.move(to[0], to[1], { steps: 6 });
      await page.mouse.up();
      thrown++;
    } else {
      await card.click();
      const seat = page.locator('.seat.choosable, .mine button').first();
      if (await seat.count()) await seat.click();
      tapped++;
    }
    await page.waitForTimeout(150);
    const guess = page.locator('.guesses button:not([disabled])').first();
    if (await guess.count()) await guess.click();
    const play = page.locator('.composer .btn-cta');
    if (await play.count()) await play.click();
    await page.waitForTimeout(400);
  }
  check(thrown > 0 && tapped > 0, `played too few cards (${thrown} thrown, ${tapped} tapped)`);
  await page.waitForSelector('.is-final', { timeout: 20000 });
  await fits('end of game');
  await page.click('button:has-text("Play again")');
  await page.waitForSelector('.hand button');

  await page.click('nav button:has-text("History")');
  await page.waitForSelector('.side.open .entry');
  await page.click('.side-tabs button:has-text("Room")');
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.click('.side button:has-text("theme")');
  check(before !== await page.evaluate(() => document.documentElement.dataset.theme), 'theme toggle did nothing');
  console.log(`${thrown} cards thrown, ${tapped} tapped`);
} catch (e) {
  errors.push('walkthrough failed: ' + String(e));
} finally {
  await browser.close();
  server.kill();
}
if (errors.length) { console.error('UI test failed:\n  ' + errors.join('\n  ')); process.exit(1); }
console.log('UI walkthrough passed');
