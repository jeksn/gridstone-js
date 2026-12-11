import { chromium } from 'playwright';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__gridstone !== undefined);
await page.waitForTimeout(600);

// Log every action and rejection.
await page.evaluate(() => {
  const app = window.__gridstone;
  window.__log = [];
  const orig = app.handleAction.bind(app);
  app.handleAction = (cell, secondary) => {
    const before = { moves: app.game.moves, lives: app.game.lives, remaining: app.game.board.remaining };
    const r = orig(cell, secondary);
    window.__log.push({
      cell,
      secondary,
      before,
      after: { moves: app.game.moves, lives: app.game.lives, remaining: app.game.board.remaining },
    });
  };
});

const box = await page.locator('#stage').boundingBox();
const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

// What is actually under the pointer at a few spots?
const probes = await page.evaluate(([cx, cy]) => {
  const app = window.__gridstone;
  const p = app.game.puzzle;
  const out = [];
  for (const [dx, dy] of [[0, 0], [40, 0], [-40, 0], [0, 40], [0, -40], [70, 60], [-70, 60]]) {
    const cell = app.pointer.cellAtClientPoint(cx + dx, cy + dy);
    out.push({
      at: [dx, dy],
      cell,
      solid: cell ? p.isSolid(cell.x, cell.y, cell.z) : null,
      present: cell ? app.game.board.isPresent(cell.x, cell.y, cell.z) : null,
    });
  }
  return out;
}, [mid.x, mid.y]);
console.log('probes:', JSON.stringify(probes, null, 1));

// A realistic human click: small wobble between down and up.
console.log('\n--- click with 2px wobble on the centre cube ---');
await page.mouse.move(mid.x, mid.y);
await page.mouse.down();
await page.mouse.move(mid.x + 2, mid.y + 1);
await page.mouse.up();
await page.waitForTimeout(200);
console.log('log:', JSON.stringify(await page.evaluate(() => window.__log), null, 1));

// Now click something that is definitely not part of the shape.
await page.evaluate(() => (window.__log = []));
const blank = await page.evaluate(([cx, cy]) => {
  const app = window.__gridstone;
  const p = app.game.puzzle;
  const { width, height, left, top } = app.canvas.getBoundingClientRect();
  for (let y = p.h - 1; y >= 0; y--) {
    for (let z = 0; z < p.d; z++) {
      for (let x = 0; x < p.w; x++) {
        if (p.isSolid(x, y, z)) continue;
        if (!app.game.board.isPresent(x, y, z)) continue;
        const v = app.block.worldPosition(x, y, z);
        v.project(app.stage.camera);
        const px = left + (v.x * 0.5 + 0.5) * width;
        const py = top + (-v.y * 0.5 + 0.5) * height;
        const hit = app.pointer.cellAtClientPoint(px, py);
        if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z) return { px, py, cell: { x, y, z } };
      }
    }
  }
  return null;
}, [mid.x, mid.y]);

if (blank) {
  console.log('\n--- click a chiselable cube', blank.cell, '---');
  await page.mouse.click(blank.px, blank.py);
  await page.waitForTimeout(200);
  console.log('log:', JSON.stringify(await page.evaluate(() => window.__log), null, 1));
} else {
  console.log('\nno visible chiselable cube found');
}

// Does hover work at all?
const hoverShown = await page.evaluate(() => {
  const app = window.__gridstone;
  app.handleHover({ x: 0, y: 0, z: 0 });
  return app.block.hoverOutline.visible;
});
console.log('\nhover outline visible after handleHover:', hoverShown);

await browser.close();
