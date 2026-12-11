#!/usr/bin/env node
/**
 * Visual review shots. Sets up a few states and screenshots them so the look can
 * be judged without playing by hand.
 *
 *    node tools/shots.mjs [url]
 *
 * Writes .shots/*.png
 *
 * Deliberately uses ONE page: extra tabs get throttled in a headless browser and
 * then return stale frames, which silently hides exactly the state changes these
 * shots exist to show.
 */

import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const url = process.argv[2] ?? 'http://localhost:4173/';
const outDir = '.shots';

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__gridstone !== undefined, { polling: 100 });
await page.waitForTimeout(900);

// 1 — the start screen, with the block drifting behind it.
await page.screenshot({ path: `${outDir}/20-menu.png` });

// 1b — the rules card, now its own modal instead of a list on the menu.
await page.locator('#menu-help').click();
await page.waitForTimeout(250);
await page.screenshot({ path: `${outDir}/20b-help.png` });
await page.locator('#help-close').click();
await page.waitForTimeout(150);

// 2 — play puzzle 1: stone texture, numbers, default framing.
await page.locator('.level[data-index="0"]').click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/21-textured.png` });

// 3 — hover: a specific face should light up.
await page.mouse.move(690, 420);
await page.waitForTimeout(180);
console.log(
  'hover:',
  await page.evaluate(() => ({
    glow: window.__gridstone.block.faceGlow.visible,
    faces: window.__gridstone.numbers.faceCount,
  })),
);
await page.screenshot({ path: `${outDir}/22-hover.png` });

// 4 — partly carved, with keep-notes: brush colour against the stone.
await page.evaluate(() => {
  const app = window.__gridstone;
  const g = app.game;
  const p = g.puzzle;
  let broken = 0;
  for (let y = 0; y < p.h && broken < 8; y++)
    for (let z = 0; z < p.d && broken < 8; z++)
      for (let x = 0; x < p.w && broken < 8; x++)
        if (!p.isSolid(x, y, z) && g.chisel(x, y, z).ok) broken++;
  app.block.sync(g.board);
  app.numbers.sync(g.board);
  for (let z = 0; z < p.d; z++) g.brush(1, p.h - 1, z);
  app.block.sync(g.board);
});
await page.waitForTimeout(300);
await page.screenshot({ path: `${outDir}/23-carved.png` });

// 5 — the 5x5x5, to check numbers and texture at a larger size.
await page.evaluate(() => window.__gridstone.openMenu?.());
await page.waitForTimeout(200);
await page.evaluate(() => document.getElementById('menu').hidden = true);
await page.goto(`${url}?p=07-cup`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__gridstone !== undefined, { polling: 100 });
await page.waitForTimeout(700);
await page.locator('.level[data-index="6"]').click();
await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/24-cup.png` });

// 6 — a refused chisel: red cube plus a readable notice.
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
        const hit = app.pointer.hitAtClientPoint(cx, cy);
        if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z) return { cx, cy };
      }
  return null;
});
if (solid) {
  await page.mouse.move(solid.cx, solid.cy);
  await page.waitForTimeout(120);
  await page.mouse.click(solid.cx, solid.cy);
  await page.waitForTimeout(120);

  // The notice is short-lived by design and a capture of this scene takes
  // seconds under software GL, so a frame may well arrive after it has gone.
  // Smoke proves the notice is raised; these shots only show it when they catch
  // it. The box is reported either way, so a missing pill is never mistaken for
  // a missing notice.
  const notice = await page.evaluate(() => {
    const toast = document.getElementById('toast');
    const box = toast.getBoundingClientRect();
    return { hidden: toast.hidden, box: [Math.round(box.width), Math.round(box.height)] };
  });
  await page.screenshot({ path: `${outDir}/25-refused.png` });
  console.log(
    'refused:',
    await page.evaluate(() => ({
      lives: window.__gridstone.game.lives,
      toast: document.getElementById('toast').textContent,
    })),
    `notice box ${notice.box.join('x')}${notice.hidden ? ' (already gone)' : ''}`,
  );
}

// 7 — mobile: the in-game HUD and the start screen at phone width.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/26-phone-hud.png` });
await page.locator('#btn-levels').click();
await page.waitForTimeout(400);
await page.screenshot({ path: `${outDir}/27-phone-menu.png` });

// 8 — the worlds. Each one is a scene plus a light rig, so all four have to be
// checkable without editing code.
await page.setViewportSize({ width: 1280, height: 800 });
for (const world of ['cafe', 'forest', 'night']) {
  await page.goto(`${url}?world=${world}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__gridstone !== undefined, { polling: 100 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/28-world-${world}-menu.png` });
  const first = await page.evaluate(
    (w) => window.__gridstone.catalog.findIndex((p) => p.world === w),
    world,
  );
  await page.locator(`.level[data-index="${first}"]`).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/28-world-${world}.png` });
}

// 9 — run clues on the faces. Gapped lines are the whole point of them, so this
// uses the 5x5x5 whose cavity makes lines read like 1 3.
await page.goto(`${url}?p=07-cup&clues=runs`, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__gridstone !== undefined, { polling: 100 });
await page.waitForTimeout(600);
await page.locator('.level[data-index="6"]').click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/29-clues-runs.png` });

await browser.close();
console.log(`Shots written to ${outDir}/`);
