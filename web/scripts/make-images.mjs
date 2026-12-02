// Draws the two pictures the page's <head> points at and writes them to public/:
//   preview.png   the card a chat or email client shows when the link is pasted (1200 x 630)
//   icon-180.png  the icon a phone uses for a home-screen shortcut
// They are committed, so this only needs running again if the wording or the colours change:
//   node scripts/make-images.mjs
// It uses the browser Playwright installs for the smoke test.

import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const out = new URL('../public/', import.meta.url);
const icon = readFileSync(new URL('favicon.svg', out), 'utf8');
// The dashboard's typeface, put into the card itself so that the picture does not depend on the fonts of the machine that draws it.
const font = readFileSync(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url)).toString('base64');

const card = `<!doctype html>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: 'Inter Variable'; font-style: normal; font-weight: 100 900;
    src: url(data:font/woff2;base64,${font}) format('woff2-variations');
  }
  * { box-sizing: border-box; margin: 0; }
  body {
    width: 1200px; height: 630px; display: flex; flex-direction: column;
    background: #f4f5f7; color: #111827;
    font: 30px/1.4 'Inter Variable', sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .banner { padding: 16px 72px; background: #111827; color: #fff; font-size: 25px; font-weight: 600; letter-spacing: 0.02em; }
  main { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 22px; padding: 0 72px; }
  .mark { width: 76px; height: 76px; }
  .mark svg { width: 100%; height: 100%; display: block; }
  h1 { font-size: 80px; font-weight: 650; line-height: 1.08; letter-spacing: -0.03em; }
  p { max-width: 940px; color: #4b5563; font-size: 34px; }
  ul { display: flex; gap: 12px; list-style: none; padding: 0; margin-top: 10px; }
  li { padding: 8px 20px; border: 2px solid #e4e7ec; border-radius: 999px; background: #fff; color: #4b5563; font-size: 23px; font-weight: 500; white-space: nowrap; }
</style>
<div class="banner">Testnet demo. Fictional fund. Not an offer of securities.</div>
<main>
  <div class="mark">${icon}</div>
  <h1>Sample Treasury Fund</h1>
  <p>A working tokenized money-market fund on the Sepolia testnet.</p>
  <ul><li>Approved investors only</li><li>A compliance check on every transfer</li><li>Full activity log</li></ul>
</main>`;

const browser = await chromium.launch();

const cardPage = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await cardPage.setContent(card);
await cardPage.evaluate(() => document.fonts.ready);
// The card is a fixed size, so anything wider than it would be cut off without a word.
const spill = await cardPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
if (spill > 0) throw new Error(`The card's content is ${spill}px wider than the card.`);
const last = await cardPage.evaluate(() => document.querySelector('li:last-child').getBoundingClientRect().right);
if (last > 1200 - 72) throw new Error(`The list ends at ${Math.round(last)}px, past the card's right margin.`);
await cardPage.screenshot({ path: new URL('preview.png', out).pathname });

const iconPage = await browser.newPage({ viewport: { width: 180, height: 180 } });
await iconPage.setContent(`<style>body { margin: 0 } svg { display: block; width: 180px; height: 180px }</style>${icon}`);
await iconPage.screenshot({ path: new URL('icon-180.png', out).pathname });

await browser.close();
console.log('Wrote public/preview.png and public/icon-180.png');
