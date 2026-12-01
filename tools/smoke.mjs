#!/usr/bin/env node
/**
 * Headless browser smoke test: drives the real UI, not the logic layer.
 *
 *    node tools/smoke.mjs [url]
 *
 * Assumes a server is serving the built app (default http://localhost:4173/).
 * Verifies that:
 *
 *  1. the page boots with no console or page errors, and WebGL is live,
 *  2. clicking a cube runs the current tool and updates the HUD,
 *  3. dragging orbits the camera without ever marking or breaking,
 *  4. the right button runs the other tool,
 *  5. on touch, a tap uses the current tool and a long press uses the other,
 *  6. carving the whole sculpture through real clicks reaches the win state,
 *  7. screenshots are captured for a visual check.
 */

import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';

const url = process.argv[2] ?? 'http://localhost:4173/';
const outDir = '.smoke';

const problems = [];
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) problems.push(name);
};

/** Read the live app state the HUD is showing. */
const readState = (page) =>
  page.evaluate(() => {
    const app = window.__gridstone;
    const g = app.game;
    let painted = 0;
    for (let i = 0; i < g.board.paint.length; i++) if (g.board.paint[i] === 1) painted++;
    return {
      puzzle: g.puzzle.name,
      dims: [g.puzzle.w, g.puzzle.h, g.puzzle.d],
      toChisel: g.cubesToChisel,
      remaining: g.board.remaining,
      lives: g.lives,
      status: g.status,
      tool: g.tool,
      moves: g.moves,
      painted,
      hudToChisel: document.getElementById('to-chisel').textContent,
      hudName: document.getElementById('puzzle-name').textContent,
      overlayHidden: document.getElementById('overlay').hidden,
      overlayTitle: document.getElementById('overlay-title').textContent,
      camera: app.stage.camera.position.toArray(),
    };
  });

/** Screen point of the first sculptable cube the app itself reports as visible. */
const findVisibleTarget = (page) =>
  page.evaluate(() => {
    const app = window.__gridstone;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    const p = app.game.puzzle;
    for (let y = 0; y < p.h; y++) {
      for (let z = 0; z < p.d; z++) {
        for (let x = 0; x < p.w; x++) {
          if (p.isSolid(x, y, z)) continue;
          if (!app.game.board.isPresent(x, y, z)) continue;
          const v = app.block.worldPosition(x, y, z);
          v.project(app.stage.camera);
          const cx = left + (v.x * 0.5 + 0.5) * width;
          const cy = top + (-v.y * 0.5 + 0.5) * height;
          const hit = app.pointer.cellAtClientPoint(cx, cy);
          if (hit && hit.x === x && hit.y === y && hit.z === z) return [cx, cy];
        }
      }
    }
    return null;
  });

/** Screen point of the first cube that belongs to the sculpture. */
const findVisibleSolid = (page) =>
  page.evaluate(() => {
    const app = window.__gridstone;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    const p = app.game.puzzle;
    for (let y = p.h - 1; y >= 0; y--) {
      for (let z = p.d - 1; z >= 0; z--) {
        for (let x = p.w - 1; x >= 0; x--) {
          if (!p.isSolid(x, y, z)) continue;
          const v = app.block.worldPosition(x, y, z);
          v.project(app.stage.camera);
          const cx = left + (v.x * 0.5 + 0.5) * width;
          const cy = top + (-v.y * 0.5 + 0.5) * height;
          const hit = app.pointer.cellAtClientPoint(cx, cy);
          if (hit && hit.x === x && hit.y === y && hit.z === z) return [cx, cy];
        }
      }
    }
    return null;
  });

const centreOf = async (page) => {
  const box = await page.locator('#stage').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** OrbitControls eases after a gesture; wait until the camera actually stops. */
async function settle(page) {
  let previous = null;
  for (let i = 0; i < 40; i++) {
    const camera = await page.evaluate(() => window.__gridstone.stage.camera.position.toArray());
    if (previous && camera.every((v, k) => Math.abs(v - previous[k]) < 1e-4)) return;
    previous = camera;
    await page.waitForTimeout(80);
  }
}

async function checkTouch(page) {
  // Chromium only synthesises touch pointer events once emulation is on, and
  // needs a beat to apply it before the first dispatch.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  await page.waitForTimeout(120);

  const mid = await centreOf(page);
  const before = await readState(page);
  const probe = await page.evaluate(
    ([x, y]) => window.__gridstone.pointer.cellAtClientPoint(x, y),
    [mid.x, mid.y],
  );
  if (!probe) console.log('    (no cube under the touch point)', mid);

  // Long press: the secondary tool, which is the brush while the chisel is up.
  // Poll for the effect instead of trusting wall-clock timing: a slow frame
  // budget can delay the press timer past the release.
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: mid.x, y: mid.y, id: 1 }],
  });
  let held = true;
  await page
    .waitForFunction((moves) => window.__gridstone.game.moves > moves, before.moves, {
      timeout: 8000,
      // rAF polling never ticks on a throttled page, so the timeout would never
      // be evaluated either. Poll on a real timer instead.
      polling: 100,
    })
    .catch(() => {
      held = false;
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(150);

  const afterHold = await readState(page);
  check(
    'long press brushes instead of breaking',
    held &&
      afterHold.moves === before.moves + 1 &&
      afterHold.remaining === before.remaining &&
      afterHold.lives === before.lives &&
      afterHold.painted === before.painted + 1,
    `moves ${before.moves}->${afterHold.moves}, remaining ${afterHold.remaining}, ` +
      `kept ${before.painted}->${afterHold.painted}`,
  );

  // A short tap is the current tool again (the chisel here).
  await page.touchscreen.tap(mid.x, mid.y);
  await page.waitForTimeout(150);
  const afterTap = await readState(page);
  const acted = afterTap.moves > afterHold.moves || afterTap.lives < afterHold.lives;
  check('tap uses the current tool', acted,
    `moves ${afterHold.moves}->${afterTap.moves}, lives ${afterHold.lives}->${afterTap.lives}`);

  await page.screenshot({ path: `${outDir}/04-touch.png` });
}

async function main() {
  await mkdir(outDir, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });

  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  console.log(`\nSmoke test against ${url}\n`);
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__gridstone !== undefined, { timeout: 15000 });
  await page.waitForTimeout(400); // let the first frames settle

  // 1 ---------------------------------------------------------------- boot
  const webgl = await page.evaluate(() => {
    const canvas = document.getElementById('stage');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  });
  check('WebGL context is live', webgl);

  const start = await readState(page);
  check('puzzle loaded from JSON', start.puzzle.length > 0 && start.hudName === start.puzzle,
    `${start.puzzle} ${start.dims.join('x')}`);
  check('starts on puzzle 1', start.puzzle === 'Cross' && start.dims.join('') === '333',
    `${start.puzzle} ${start.dims.join('x')}`);
  check('HUD mirrors the board', start.hudToChisel === String(start.toChisel),
    `hud ${start.hudToChisel} / board ${start.toChisel}`);
  check('starts solid with full lives', start.status === 'playing' && start.lives === 3);
  await page.screenshot({ path: `${outDir}/01-start.png` });

  // 2 -------------------------------------------------------------- clicking
  const mid = await centreOf(page);
  await page.mouse.click(mid.x, mid.y);
  const afterClick = await readState(page);
  check('click runs the current tool', afterClick.moves > start.moves || afterClick.lives < start.lives,
    `moves ${start.moves}->${afterClick.moves}, lives ${start.lives}->${afterClick.lives}`);

  // 2b -------------------------------------------------- numbers & refusal
  const numbers = await page.evaluate(() => {
    const n = window.__gridstone.numbers;
    return { faces: n.faceCount, meshes: n.object3d.children.length, visible: n.object3d.visible };
  });
  // A solid block shows exactly its outer shell: 2*(wh + wd + hd).
  const shell = 2 * (start.dims[0] * start.dims[1] + start.dims[0] * start.dims[2]
    + start.dims[1] * start.dims[2]);
  check('clue numbers are printed on the block',
    numbers.visible && numbers.faces === shell,
    `${numbers.faces} faces (shell ${shell}) across ${numbers.meshes} digit meshes`);

  // Chiselling a cube must print fresh numbers on the faces it opens. Digit
  // counts can cancel out, so compare where every quad actually sits.
  const signature = () =>
    page.evaluate(() => {
      const out = [];
      for (const mesh of window.__gridstone.numbers.object3d.children) {
        const m = mesh.instanceMatrix.array;
        for (let i = 0; i < mesh.count; i++) {
          const o = i * 16;
          out.push(
            `${mesh.name}@${m[o + 12].toFixed(2)},${m[o + 13].toFixed(2)},${m[o + 14].toFixed(2)}`,
          );
        }
      }
      return out.sort().join('|');
    });
  const signatureBefore = await signature();
  const openTarget = await findVisibleTarget(page);
  if (openTarget) {
    await page.mouse.click(openTarget[0], openTarget[1]);
    await page.waitForTimeout(120);
    const signatureAfter = await signature();
    check(
      'numbers follow the carve',
      signatureAfter !== signatureBefore,
      `${signatureBefore.split('|').length} -> ${signatureAfter.split('|').length} numbers placed`,
    );
  }

  // A refused chisel must say so: red flash on the cube and a written reason.
  const beforeRefusal = await readState(page);
  const solidTarget = await findVisibleSolid(page);
  if (solidTarget) {
    await page.mouse.click(solidTarget[0], solidTarget[1]);
    await page.waitForTimeout(120);
    const refusal = await page.evaluate(() => {
      const app = window.__gridstone;
      const toast = document.getElementById('toast');
      const cols = app.block.mesh.instanceColor;
      // The rejected cube is tinted red in the instance buffer.
      let tinted = false;
      if (cols) {
        for (let i = 0; i < cols.array.length; i += 3) {
          if (cols.array[i] > 0.8 && cols.array[i + 1] < 0.3 && cols.array[i + 2] < 0.35) {
            tinted = true;
            break;
          }
        }
      }
      return {
        lives: app.game.lives,
        toastHidden: toast.hidden,
        toastOpacity: getComputedStyle(toast).opacity,
        toastText: toast.textContent,
        tinted,
      };
    });
    check('a refused chisel costs a life and explains itself',
      refusal.lives === beforeRefusal.lives - 1 &&
        refusal.toastHidden === false &&
        refusal.toastOpacity === '1' &&
        /sculpture/.test(refusal.toastText) &&
        refusal.tinted,
      `lives ${beforeRefusal.lives}->${refusal.lives}, toast "${refusal.toastText}" ` +
        `opacity ${refusal.toastOpacity}, cube tinted ${refusal.tinted}`);
    await page.evaluate(() => window.__gridstone.restart());
    await page.waitForTimeout(150);
  }

  // 3 ---------------------------------------------------------------- drag
  const beforeDrag = await readState(page);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(mid.x + i * 22, mid.y + i * 4);
  await page.mouse.up();
  await settle(page);
  const afterDrag = await readState(page);
  const moved = Math.hypot(
    afterDrag.camera[0] - beforeDrag.camera[0],
    afterDrag.camera[1] - beforeDrag.camera[1],
    afterDrag.camera[2] - beforeDrag.camera[2],
  );
  check('drag orbits the camera', moved > 0.5, `moved ${moved.toFixed(2)}`);
  check('drag never marks or breaks',
    afterDrag.moves === beforeDrag.moves &&
      afterDrag.lives === beforeDrag.lives &&
      afterDrag.remaining === beforeDrag.remaining,
    `moves ${beforeDrag.moves}->${afterDrag.moves}, lives ${beforeDrag.lives}->${afterDrag.lives}`);

  // 4 -------------------------------------------------------- right button
  const beforeRight = await readState(page);
  await page.mouse.click(mid.x, mid.y, { button: 'right' });
  const afterRight = await readState(page);
  check('right click uses the other tool',
    afterRight.tool === beforeRight.tool &&
      afterRight.moves > beforeRight.moves &&
      afterRight.remaining === beforeRight.remaining,
    `tool still ${afterRight.tool}, moves ${beforeRight.moves}->${afterRight.moves}`);

  // 5 --------------------------------------------------------------- touch
  const touchPage = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  });
  touchPage.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
  await touchPage.goto(url, { waitUntil: 'networkidle' });
  await touchPage.waitForFunction(() => window.__gridstone !== undefined, { timeout: 15000 });
  // A background tab has its timers throttled, which would starve the
  // long-press timer. A real player always has the game in front.
  await touchPage.bringToFront();
  await touchPage.waitForTimeout(400);
  await checkTouch(touchPage);
  await touchPage.close();
  await page.bringToFront();

  // 6 --------------------------------------------------------- carve to win
  // Click only cubes the app reports as visible, one at a time and freshly
  // probed each move, rotating when a viewing angle runs out of reach.
  await page.evaluate(() => window.__gridstone.restart());
  await settle(page);

  let carves = 0;
  let spins = 0;
  let aimed = false;
  while (carves < 400) {
    const state = await readState(page);
    if (state.status !== 'playing') break;

    const target = await findVisibleTarget(page);
    if (target) {
      await page.mouse.click(target[0], target[1]);
      carves++;
      continue;
    }

    // Nothing reachable from here: turn the block a few times, then look
    // straight down into the cavity. (Drag-to-orbit is verified separately, so
    // framing the camera here only saves the test from pixel-guessing.)
    if (spins < 4) {
      spins++;
      await page.mouse.move(mid.x, mid.y);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) await page.mouse.move(mid.x + i * 30, mid.y);
      await page.mouse.up();
      await settle(page);
      continue;
    }
    if (!aimed) {
      aimed = true;
      await page.evaluate(() => {
        const app = window.__gridstone;
        app.stage.camera.position.set(0.01, 14, 0.01);
        app.stage.controls.update();
      });
      await settle(page);
      continue;
    }
    break;
  }

  const finished = await readState(page);
  check('carved the whole sculpture by clicking', finished.status === 'won',
    `status ${finished.status}, ${carves} clicks, ${finished.toChisel} left`);
  check('win overlay is shown',
    finished.overlayHidden === false && finished.overlayTitle === finished.puzzle,
    `"${finished.overlayTitle}"`);
  check('no chisel ever hit the sculpture', finished.lives === 3, `lives ${finished.lives}`);
  check('completed lines auto-painted the shape', finished.painted > 0,
    `${finished.painted} cubes marked`);
  await page.screenshot({ path: `${outDir}/02-solved.png` });

  // 7 ------------------------------------------------------- running out of lives
  // Three rejected chisels on the same sculpture cube must end the run and say so.
  const doomed = await page.evaluate(() => {
    const app = window.__gridstone;
    app.restart();
    const p = app.game.puzzle;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    // Find a visible cube that belongs to the sculpture.
    for (let y = 0; y < p.h; y++) {
      for (let z = 0; z < p.d; z++) {
        for (let x = 0; x < p.w; x++) {
          if (!p.isSolid(x, y, z)) continue;
          const v = app.block.worldPosition(x, y, z);
          v.project(app.stage.camera);
          const cx = left + (v.x * 0.5 + 0.5) * width;
          const cy = top + (-v.y * 0.5 + 0.5) * height;
          const hit = app.pointer.cellAtClientPoint(cx, cy);
          if (hit && hit.x === x && hit.y === y && hit.z === z) return [cx, cy];
        }
      }
    }
    return null;
  });
  await settle(page);
  if (!doomed) {
    check('losing all lives ends the run', false, 'no visible sculpture cube to click');
  } else {
    for (let i = 0; i < 3; i++) await page.mouse.click(doomed[0], doomed[1]);
    await page.waitForTimeout(200);
    const dead = await readState(page);
    check('losing all lives ends the run',
      dead.status === 'lost' && dead.lives === 0 && dead.overlayHidden === false,
      `status ${dead.status}, lives ${dead.lives}, overlay ${dead.overlayHidden ? 'hidden' : 'shown'}`);
    await page.screenshot({ path: `${outDir}/05-lost.png` });
  }

  // 8 -------------------------------------------------------- puzzle switch
  await page.keyboard.press('n');
  await settle(page);
  const next = await readState(page);
  check('next puzzle loads and resets',
    next.overlayHidden === true && next.toChisel > 0 && next.lives === 3,
    `${next.puzzle} ${next.dims.join('x')}`);
  await page.screenshot({ path: `${outDir}/03-next.png` });

  // 9 ------------------------------------------------------------- console
  check('no console or page errors', consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(' | '));

  await browser.close();

  console.log(
    problems.length === 0
      ? `\nAll checks passed. Screenshots in ${outDir}/\n`
      : `\n${problems.length} check(s) failed: ${problems.join(', ')}\n`,
  );
  process.exit(problems.length === 0 ? 0 : 1);
}

await main();
