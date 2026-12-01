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

// 2 — a refused chisel, on the foreground page with a real click so the frame
// actually repaints. Both the cube flash and the toast must be visible.
const solid = await page.evaluate(() => {
  const app = window.__gridstone;
  const p = app.game.puzzle;
  const { width, height, left, top } = app.canvas.getBoundingClientRect();
  for (let y = p.h - 1; y >= 0; y--)
    for (let z = p.d - 1; z >= 0; z--)
      for (let x = p.w - 1; x >= 0; x--) {
        if (!p.isSolid(x, y, z)) continue;
        const v = app.block.worldPosition(x, y, z);
        v.project(app.stage.camera);
        const cx = left + (v.x * 0.5 + 0.5) * width;
        const cy = top + (-v.y * 0.5 + 0.5) * height;
        const hit = app.pointer.cellAtClientPoint(cx, cy);
        if (hit && hit.x === x && hit.y === y && hit.z === z) return { cx, cy };
      }
  return null;
});
if (solid) {
  await page.mouse.click(solid.cx, solid.cy);
  await page.waitForTimeout(140);
  console.log(
    'refused chisel:',
    await page.evaluate(() => {
      const toast = document.getElementById('toast');
      return {
        lives: window.__gridstone.game.lives,
        toastHidden: toast.hidden,
        toastOpacity: getComputedStyle(toast).opacity,
        toastText: toast.textContent,
      };
    }),
  );
  await page.screenshot({ path: `${outDir}/09-refused.png` });
}

// 3 — partly carved, with keep-notes: the brush colour against the stone.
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

// 6 — the 5x5x5 with its clue numbers, plus a refused chisel.
const cup = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
await cup.goto(`${url}?p=07-cup`, { waitUntil: 'networkidle' });
// Without focus the page's compositor stops painting and screenshots come back
// stale, which silently hides exactly the state changes this shot exists to show.
await cup.bringToFront();
await cup.waitForFunction(() => window.__gridstone !== undefined, { polling: 100 });
await cup.waitForTimeout(600);
console.log(
  'cup numbers:',
  await cup.evaluate(() => {
    const n = window.__gridstone.numbers;
    return `${n.faceCount} faces across ${n.object3d.children.length} digit meshes`;
  }),
);
await cup.screenshot({ path: `${outDir}/07-numbers-cup.png` });

// A refused chisel must be visibly refused, not silently ignored.
const refusal = await cup.evaluate(() => {
  const app = window.__gridstone;
  // The corner nearest the camera, so a flash cannot hide behind the block.
  const cell = { x: 4, y: 4, z: 4 };
  const before = { lives: app.game.lives, solid: app.game.puzzle.isSolid(cell.x, cell.y, cell.z) };
  app.handleAction(cell, false);
  const toast = document.getElementById('toast');
  const style = getComputedStyle(toast);
  const rect = toast.getBoundingClientRect();
  return {
    before,
    livesAfter: app.game.lives,
    toastHidden: toast.hidden,
    toastText: toast.textContent,
    display: style.display,
    opacity: style.opacity,
    visibility: style.visibility,
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
  };
});
console.log('refusal:', JSON.stringify(refusal, null, 1));
await cup.waitForTimeout(140);
console.log(
  'after 140ms:',
  await cup.evaluate(() => {
    const app = window.__gridstone;
    const toast = document.getElementById('toast');
    const style = getComputedStyle(toast);
    // Is the cube nearest the camera actually tinted in the instance buffer?
    const cols = app.block.mesh.instanceColor;
    const id = app.block.cells.findIndex((c) => c.x === 4 && c.y === 4 && c.z === 4);
    return {
      opacity: style.opacity,
      display: style.display,
      id,
      instanceColor: cols && id >= 0 ? Array.from(cols.array.slice(id * 3, id * 3 + 3)).map((v) => v.toFixed(2)) : null,
    };
  }),
);
await cup.screenshot({ path: `${outDir}/08-refused.png` });

// 7 — mobile layout, reusing the cup page: a third tab gets its timers
// throttled, which starves the first-frame wait.
await cup.setViewportSize({ width: 390, height: 844 });
await cup.waitForTimeout(500);
await cup.screenshot({ path: `${outDir}/06-phone.png` });

await browser.close();
console.log(`Shots written to ${outDir}/`);
