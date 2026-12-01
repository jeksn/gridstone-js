#!/usr/bin/env node
/**
 * Visual review shots: sets up a few states and screenshots them so the look
 * can be judged without playing by hand.
 *
 *    node tools/shots.mjs [url]
 *
 * Writes .shots/*.png
 */

import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const url = process.argv[2] ?? 'http://localhost:4173/';
const outDir = '.shots';

/** Aim the camera at a friendly three-quarter view. */
async function frame(page, azimuth = 0.72, elevation = 0.62, distance = 1) {
  await page.evaluate(
    ([az, el, dist]) => {
      const app = window.__gridstone;
      const p = app.game.puzzle;
      const radius = 0.5 * Math.hypot(p.w, p.h, p.d) + 0.5;
      const d = radius * 4.2 * dist;
      app.stage.camera.position.set(
        Math.cos(az) * Math.cos(el) * d,
        Math.sin(el) * d,
        Math.sin(az) * Math.cos(el) * d,
      );
      app.stage.controls.update();
    },
    [azimuth, elevation, distance],
  );
  await page.waitForTimeout(350);
}

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__gridstone !== undefined);
await page.waitForTimeout(500);

// 1 — untouched 5x5x5 in the app's own default framing.
await page.screenshot({ path: `${outDir}/01-block.png` });

// 2 — partly carved, with keep-notes: the brush colour against the stone.
await page.evaluate(() => {
  const app = window.__gridstone;
  const g = app.game;
  // Chisel a shaft down the middle so the cavity is visible from above.
  for (let y = 4; y >= 2; y--)
    for (let z = 1; z <= 3; z++)
      for (let x = 1; x <= 3; x++) g.chisel(x, y, z);
  // Mark a few rim keeps.
  for (let z = 0; z <= 4; z++) g.brush(z, 4, 0);
  g.brush(2, 4, 4);
  app.block.sync(g.board);
});
await frame(page, 0.72, 0.85);
await page.screenshot({ path: `${outDir}/02-carved.png` });

// 3 — close on the cavity, straight-ish down.
await frame(page, 1.2, 1.15, 0.82);
await page.screenshot({ path: `${outDir}/03-close.png` });

// 4 — hover state and the readout.
await frame(page, 0.9, 0.5);
await page.evaluate(() => window.__gridstone.handleHover({ x: 2, y: 4, z: 0 }));
await page.screenshot({ path: `${outDir}/04-hover.png` });

// 5 — a small puzzle, to check framing scales down.
await page.keyboard.press('n');
await page.keyboard.press('n');
await page.waitForTimeout(400);
await frame(page, 0.72, 0.6);
await page.screenshot({ path: `${outDir}/05-small.png` });

// 6 — mobile layout.
const phone = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
});
await phone.goto(url, { waitUntil: 'networkidle' });
await phone.waitForFunction(() => window.__gridstone !== undefined);
await phone.bringToFront();
await phone.waitForTimeout(500);
await phone.screenshot({ path: `${outDir}/06-phone.png` });

await browser.close();
console.log(`Shots written to ${outDir}/`);
