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
          if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z &&
              document.elementFromPoint(cx, cy) === app.canvas) return [cx, cy];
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
          if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z &&
              document.elementFromPoint(cx, cy) === app.canvas) return [cx, cy];
        }
      }
    }
    return null;
  });

const centreOf = async (page) => {
  const box = await page.locator('#stage').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/**
 * A point on the canvas with no cube under it. Dragging here is the camera
 * gesture, so the tests must not assume the middle of the screen is empty.
 */
const backgroundPoint = (page) =>
  page.evaluate(() => {
    const app = window.__gridstone;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    const candidates = [
      [0.06, 0.92],
      [0.94, 0.92],
      [0.06, 0.08],
      [0.94, 0.08],
      [0.5, 0.96],
      [0.5, 0.04],
    ];
    for (const [fx, fy] of candidates) {
      const x = left + width * fx;
      const y = top + height * fy;
      if (!app.pointer.cellAtClientPoint(x, y) && document.elementFromPoint(x, y) === app.canvas) {
        return { x, y };
      }
    }
    return null;
  });

/**
 * Two screen points on neighbouring cubes, so one drag sweeps across both. Used
 * to prove a sweep is a single stroke.
 */
const findStrokePair = (page) =>
  page.evaluate(() => {
    const app = window.__gridstone;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    const p = app.game.puzzle;
    const hits = new Map();
    for (let y = 0; y < p.h; y++)
      for (let z = 0; z < p.d; z++)
        for (let x = 0; x < p.w; x++) {
          if (!app.game.board.isPresent(x, y, z)) continue;
          const v = app.block.worldPosition(x, y, z).project(app.stage.camera);
          const cx = left + (v.x * 0.5 + 0.5) * width;
          const cy = top + (-v.y * 0.5 + 0.5) * height;
          const hit = app.pointer.cellAtClientPoint(cx, cy);
          if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z &&
              document.elementFromPoint(cx, cy) === app.canvas) {
            hits.set(`${x},${y},${z}`, { cx, cy, cell: { x, y, z } });
          }
        }
    for (const a of hits.values())
      for (const [dx, dy, dz] of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ]) {
        const b = hits.get(`${a.cell.x + dx},${a.cell.y + dy},${a.cell.z + dz}`);
        if (!b) continue;
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        if (d > 18 && d < 120) return [a, b];
      }
    return null;
  });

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
  const probe = await page.evaluate(
    ([x, y]) => window.__gridstone.pointer.cellAtClientPoint(x, y),
    [mid.x, mid.y],
  );
  if (!probe) console.log('    (no cube under the touch point)', mid);

  // One finger drags the block, exactly as a mouse does. Start on a cube that
  // belongs to the sculpture: under the old mapping this gesture chiselled it
  // and cost a life. `findVisibleSolid` is recomputed because the camera moves.
  const grabPoint = (await findVisibleSolid(page)) ?? [mid.x, mid.y];
  const beforeTouchDrag = await readState(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: grabPoint[0], y: grabPoint[1], id: 1 }],
  });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: grabPoint[0] + i * 14, y: grabPoint[1] - i * 4, id: 1 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(page);
  const afterTouchDrag = await readState(page);
  const touchMoved = Math.hypot(
    afterTouchDrag.camera[0] - beforeTouchDrag.camera[0],
    afterTouchDrag.camera[1] - beforeTouchDrag.camera[1],
    afterTouchDrag.camera[2] - beforeTouchDrag.camera[2],
  );
  check('touch drag turns the block without carving',
    touchMoved > 0.5 &&
      afterTouchDrag.moves === beforeTouchDrag.moves &&
      afterTouchDrag.lives === beforeTouchDrag.lives &&
      afterTouchDrag.remaining === beforeTouchDrag.remaining,
    `moved ${touchMoved.toFixed(2)}, moves ${beforeTouchDrag.moves}->${afterTouchDrag.moves}, ` +
      `lives ${beforeTouchDrag.lives}->${afterTouchDrag.lives}`);

  // Long press arms the gesture. It must not act while held, because the finger
  // may still turn into a sweep; releasing without moving uses the other tool.
  const holdPoint = (await findVisibleTarget(page)) ?? [mid.x, mid.y];
  const beforeHold = await readState(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: holdPoint[0], y: holdPoint[1], id: 1 }],
  });
  let armed = true;
  await page
    .waitForFunction(() => window.__gridstone.pointer.armed !== null, {
      timeout: 8000,
      polling: 100,
    })
    .catch(() => {
      armed = false;
    });
  const duringHold = await readState(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(180);

  const afterHold = await readState(page);
  check(
    'a long press arms without acting, then release uses the other tool',
    armed &&
      duringHold.moves === beforeHold.moves &&
      duringHold.lives === beforeHold.lives &&
      afterHold.moves === beforeHold.moves + 1 &&
      afterHold.remaining === beforeHold.remaining &&
      afterHold.lives === beforeHold.lives &&
      afterHold.painted === beforeHold.painted + 1,
    `armed ${armed}, during hold moves ${beforeHold.moves}->${duringHold.moves}, ` +
      `after release moves ${beforeHold.moves}->${afterHold.moves}, ` +
      `remaining ${beforeHold.remaining}->${afterHold.remaining}, ` +
      `kept ${beforeHold.painted}->${afterHold.painted}`,
  );

  // A short tap is the current tool again (the chisel here).
  await page.touchscreen.tap(holdPoint[0], holdPoint[1]);
  await page.waitForTimeout(180);
  const afterTap = await readState(page);
  const acted = afterTap.moves > afterHold.moves || afterTap.lives < afterHold.lives;
  check('tap uses the current tool', acted,
    `moves ${afterHold.moves}->${afterTap.moves}, lives ${afterHold.lives}->${afterTap.lives}`);

  // Long press then drag is the touch sweep: the arm decides that the gesture is
  // a tool stroke, so the camera stands down and both cubes are painted.
  await page.evaluate(() => window.__gridstone.restart());
  await page.waitForTimeout(150);
  await page.keyboard.press('2'); // brush: a safe tool for a sweep of unknown cubes
  await page.waitForTimeout(100);
  const sweepPair = await findStrokePair(page);
  if (!sweepPair) {
    check('long press then drag sweeps with the current tool', false,
      'no two neighbouring cubes in reach');
  } else {
    const beforeSweep = await readState(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: sweepPair[0].cx, y: sweepPair[0].cy, id: 1 }],
    });
    let sweepArmed = true;
    await page
      .waitForFunction(() => window.__gridstone.pointer.armed !== null, {
        timeout: 8000,
        polling: 100,
      })
      .catch(() => {
        sweepArmed = false;
      });
    for (let i = 1; i <= 6; i++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{
          x: sweepPair[0].cx + ((sweepPair[1].cx - sweepPair[0].cx) * i) / 6,
          y: sweepPair[0].cy + ((sweepPair[1].cy - sweepPair[0].cy) * i) / 6,
          id: 1,
        }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(180);
    const afterSweep = await readState(page);
    check('long press then drag sweeps with the current tool',
      sweepArmed &&
        afterSweep.painted >= beforeSweep.painted + 2 &&
        afterSweep.moves >= beforeSweep.moves + 2 &&
        afterSweep.lives === beforeSweep.lives,
      `armed ${sweepArmed}, painted ${beforeSweep.painted}->${afterSweep.painted}, ` +
        `moves ${beforeSweep.moves}->${afterSweep.moves}`);
  }

  await page.screenshot({ path: `${outDir}/04-touch.png` });
  console.log('    (touch checks complete)');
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

  // 1b ------------------------------------------------------- the start screen
  const menuState = await page.evaluate(() => {
    const menu = document.getElementById('menu');
    const cards = [...document.querySelectorAll('.level')];
    return {
      open: !menu.hidden,
      cards: cards.length,
      names: cards.map((c) => c.querySelector('.level__name').textContent),
      continueLabel: document.getElementById('menu-continue').textContent,
    };
  });
  check('start screen lists the first world\'s puzzles', menuState.open && menuState.cards === 7,
    `${menuState.cards} cards, continue says "${menuState.continueLabel}"`);
  // Shape names are the payoff, so they stay hidden until solved.
  check('shape names stay hidden until solved',
    menuState.names.every((n) => n === '???'),
    menuState.names.join(', '));
  await page.screenshot({ path: `${outDir}/00-menu.png` });

  // Worlds: the catalogue is grouped into settings, and only the active world's
  // shelf is on screen. The scene behind the menu previews the selection too.
  const worldTabs = await page.evaluate(() => ({
    total: window.__gridstone.catalog.length,
    tabs: [...document.querySelectorAll('.world-tab')].map((tab) => ({
      world: tab.dataset.world,
      selected: tab.getAttribute('aria-selected'),
      name: tab.querySelector('.world-tab__name').textContent,
    })),
  }));
  check('the catalogue spans four worlds',
    worldTabs.tabs.length === 4 && worldTabs.total === 22,
    `${worldTabs.total} sculptures in ${worldTabs.tabs.length} worlds`);
  check('the current world is selected on open',
    worldTabs.tabs[0].selected === 'true' && worldTabs.tabs[0].world === 'workshop',
    worldTabs.tabs.map((t) => `${t.world}:${t.selected}`).join(', '));

  // Rules live in their own modal now, not in the level list.
  await page.locator('#menu-help').click();
  await page.waitForTimeout(160);
  const helpOpen = await page.evaluate(() => ({
    open: !document.getElementById('help').hidden,
    focused: document.activeElement?.id,
    sections: document.querySelectorAll('.help__block').length,
  }));
  check('how-to-play is a separate dialog',
    helpOpen.open && helpOpen.focused === 'help-panel' && helpOpen.sections === 3,
    `open ${helpOpen.open}, focus ${helpOpen.focused}, ${helpOpen.sections} sections`);
  await page.screenshot({ path: `${outDir}/00b-help.png` });
  await page.locator('#help-close').click();
  await page.waitForTimeout(120);
  check('the help dialog closes',
    await page.evaluate(() => document.getElementById('help').hidden));

  // Switching world changes the shelf and previews the room behind the menu.
  await page.locator('.world-tab[data-world="cafe"]').click();
  await page.waitForTimeout(160);
  const cafeMenu = await page.evaluate(() => ({
    cards: document.querySelectorAll('.level').length,
    selected: document.querySelector('.world-tab[aria-selected="true"]')?.dataset.world,
    scene: document.getElementById('scene').dataset.world,
    appWorld: document.getElementById('app').dataset.world,
  }));
  check('world tabs switch the shelf and the scene',
    cafeMenu.cards === 5 && cafeMenu.selected === 'cafe' &&
      cafeMenu.scene === 'cafe' && cafeMenu.appWorld === 'cafe',
    `${cafeMenu.cards} cards, selected ${cafeMenu.selected}, scene ${cafeMenu.scene}`);
  await page.locator('.world-tab[data-world="workshop"]').click();
  await page.waitForTimeout(120);

  // The only level arrows were in the game header; they are gone.
  check('no level arrows in the game header',
    (await page.locator('#btn-prev, #btn-next, .buttons button[aria-label*="puzzle"]').count()) === 0);

  // Play puzzle 1 from the picker.
  await page.locator('.level[data-index="0"]').click();
  await page.waitForTimeout(250);
  const afterSelect = await page.evaluate(() => ({
    menuOpen: !document.getElementById('menu').hidden,
    autoRotate: window.__gridstone.stage.controls.autoRotate,
  }));
  check('choosing a level closes the menu and starts play',
    afterSelect.menuOpen === false && afterSelect.autoRotate === false,
    `menu open ${afterSelect.menuOpen}, autoRotate ${afterSelect.autoRotate}`);
  await page.screenshot({ path: `${outDir}/01-start.png` });

  // 2 -------------------------------------------------------------- clicking
  const mid = await centreOf(page);
  await page.mouse.click(mid.x, mid.y);
  const afterClick = await readState(page);
  check('click runs the current tool', afterClick.moves > start.moves || afterClick.lives < start.lives,
    `moves ${start.moves}->${afterClick.moves}, lives ${start.lives}->${afterClick.lives}`);

  // A tap is a one-cube stroke, but it must end like one. Before this check, an
  // unfinished stroke left App.stroking true: the clicked cube stayed lit and
  // every later hover was ignored.
  const hoverTarget = await findVisibleTarget(page);
  if (!hoverTarget) {
    check('hover still works after a click', false, 'no visible target');
  } else {
    await page.mouse.move(hoverTarget[0], hoverTarget[1]);
    await page.waitForTimeout(120);
    const hoverAfterClick = await page.evaluate(() => ({
      stroking: window.__gridstone.stroking,
      hovered: window.__gridstone.hovered !== null,
      glow: window.__gridstone.block.faceGlow.visible,
    }));
    check('hover still works after a click',
      !hoverAfterClick.stroking && hoverAfterClick.hovered && hoverAfterClick.glow,
      JSON.stringify(hoverAfterClick));

    const away = await backgroundPoint(page);
    await page.mouse.move(away.x, away.y);
    await page.waitForTimeout(120);
    const cleared = await page.evaluate(() => ({
      hovered: window.__gridstone.hovered === null,
      glow: window.__gridstone.block.faceGlow.visible,
    }));
    check('moving off the block clears the highlight',
      cleared.hovered && !cleared.glow, JSON.stringify(cleared));
  }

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

  // 2c ------------------------------------------------------- clue style
  // The faces can print the line total or the nonogram run pattern. Both are
  // derived from one solution, so the same number of faces must be drawn either
  // way; only the labels change.
  const readClues = () =>
    page.evaluate(() => {
      const n = window.__gridstone.numbers;
      return {
        label: document.getElementById('clues-mode').textContent,
        mode: n.mode,
        faces: n.faceCount,
        names: [...n.object3d.children].map((m) => m.name).sort(),
      };
    });
  const totals = await readClues();
  await page.locator('#btn-clues').click();
  await page.waitForTimeout(180);
  const runs = await readClues();
  // Puzzle 1 is a cross, whose lines are all single runs, so its labels happen to
  // read the same in both modes; the gapped case is covered by the rules tests and
  // by the `?clues=runs` screenshot.
  check('clue style swaps totals for run patterns',
    totals.label === 'Totals' && totals.mode === 'total' &&
      runs.label === 'Runs' && runs.mode === 'runs' && runs.faces === totals.faces,
    `${totals.label}/${totals.mode} (${totals.faces} faces) -> ${runs.label}/${runs.mode} (${runs.faces} faces)`);
  await page.locator('#btn-clues').click();
  await page.waitForTimeout(180);
  const backToTotals = await readClues();
  check('clue style switches back',
    backToTotals.label === 'Totals' && backToTotals.mode === 'total' &&
      backToTotals.faces === totals.faces,
    `${backToTotals.label}/${backToTotals.mode}, ${backToTotals.faces} faces`);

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
  // A bare drag turns the block, wherever it starts; the background is still the
  // quietest place to begin one. A press that never moves is a click.
  const empty = await backgroundPoint(page);
  check('the background is free to grab', empty !== null, `${empty ? `${empty.x},${empty.y}` : 'none'}`);
  const beforeDrag = await readState(page);
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(empty.x + i * 22, empty.y - i * 4);
  await page.mouse.up();
  await settle(page);
  const afterDrag = await readState(page);
  const moved = Math.hypot(
    afterDrag.camera[0] - beforeDrag.camera[0],
    afterDrag.camera[1] - beforeDrag.camera[1],
    afterDrag.camera[2] - beforeDrag.camera[2],
  );
  check('background drag orbits the camera', moved > 0.5, `moved ${moved.toFixed(2)}`);
  check('background drag never marks or breaks',
    afterDrag.moves === beforeDrag.moves &&
      afterDrag.lives === beforeDrag.lives &&
      afterDrag.remaining === beforeDrag.remaining,
    `moves ${beforeDrag.moves}->${afterDrag.moves}, lives ${beforeDrag.lives}->${afterDrag.lives}`);

  // 3a ------------------------------------------------------ grab the block
  // The block is the obvious thing to grab, so a drag that starts on a cube must
  // turn it rather than chisel it. Start on a cube that belongs to the sculpture:
  // under the old mapping that press was a refused chisel and cost a life.
  const solid = await findVisibleSolid(page);
  if (!solid) {
    check('dragging on a cube turns it without using the tool', false,
      'no visible sculpture cube');
  } else {
    await page.evaluate(() => window.__gridstone.restart());
    await page.waitForTimeout(150);
    const beforeGrab = await readState(page);
    await page.mouse.move(solid[0], solid[1]);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(solid[0] + i * 18, solid[1] - i * 3);
    await page.mouse.up();
    await settle(page);
    const afterGrab = await readState(page);
    const grabMoved = Math.hypot(
      afterGrab.camera[0] - beforeGrab.camera[0],
      afterGrab.camera[1] - beforeGrab.camera[1],
      afterGrab.camera[2] - beforeGrab.camera[2],
    );
    check('dragging on a cube turns it without using the tool',
      grabMoved > 0.5 &&
        afterGrab.moves === beforeGrab.moves &&
        afterGrab.lives === beforeGrab.lives &&
        afterGrab.remaining === beforeGrab.remaining,
      `moved ${grabMoved.toFixed(2)}, moves ${beforeGrab.moves}->${afterGrab.moves}, ` +
        `lives ${beforeGrab.lives}->${afterGrab.lives}`);
  }

  // 3b ---------------------------------------------------------- carve sweep
  // Shift claims the drag for a sweep: the stylus gesture is still there, but it
  // is now deliberate instead of being the default for every press on the block.
  // The sweep uses the brush so the test cannot lose a life on a cube whose
  // contents it does not know.
  await page.evaluate(() => window.__gridstone.restart());
  await page.keyboard.press('2');
  await page.waitForTimeout(120);
  const pair = await findStrokePair(page);
  if (!pair) {
    check('Shift + drag sweeps the tool', false, 'no two neighbouring cubes in reach');
  } else {
    const beforeSweep = await readState(page);
    await page.keyboard.down('Shift');
    await page.mouse.move(pair[0].cx, pair[0].cy);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(
        pair[0].cx + ((pair[1].cx - pair[0].cx) * i) / 6,
        pair[0].cy + ((pair[1].cy - pair[0].cy) * i) / 6,
      );
    }
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(120);
    const afterSweep = await readState(page);
    check('Shift + drag sweeps the tool',
      afterSweep.painted >= beforeSweep.painted + 2,
      `painted ${beforeSweep.painted}->${afterSweep.painted} in one gesture`);
    check('a sweep is one stroke, not one action per pixel',
      afterSweep.moves >= beforeSweep.moves + 2 && afterSweep.lives === beforeSweep.lives,
      `moves ${beforeSweep.moves}->${afterSweep.moves}, lives ${beforeSweep.lives}->${afterSweep.lives}`);
    await page.evaluate(() => window.__gridstone.restart());
    await page.keyboard.press('1');
    await page.waitForTimeout(150);
  }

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
  await touchPage.locator('.level[data-index="0"]').click();
  await touchPage.waitForTimeout(250);
  await checkTouch(touchPage);
  await touchPage.close();
  await page.bringToFront();

  // 6 --------------------------------------------------------- carve to win
  // Click only cubes the app reports as visible, one at a time and freshly
  // probed each move, rotating when a viewing angle runs out of reach.
  await page.evaluate(() => window.__gridstone.restart());
  await settle(page);
  console.log('    (touch page closed; carving to win)');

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
      // A bare drag turns the block from any point; a quiet patch just keeps
      // the probing loop honest about where the press started.
      const grab = (await backgroundPoint(page)) ?? mid;
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) await page.mouse.move(grab.x + i * 30, grab.y);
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

  // A win must not trap the player behind a modal: the finished block is now a
  // display piece. The card docks at the bottom, the HUD steps aside, and the
  // canvas keeps the pointer so it can still be turned and zoomed.
  const winChrome = await page.evaluate(() => {
    const app = window.__gridstone;
    const overlay = document.getElementById('overlay');
    return {
      isWon: document.getElementById('app').classList.contains('is-won'),
      overlayClass: overlay.className,
      panelDisplay: getComputedStyle(document.querySelector('.panel')).display,
      footerDisplay: getComputedStyle(document.querySelector('.bar--bottom')).display,
      overlayEvents: getComputedStyle(overlay).pointerEvents,
      cardEvents: getComputedStyle(overlay.querySelector('.card')).pointerEvents,
      revealed: app.block.revealed,
      numbersVisible: app.numbers.object3d.visible,
    };
  });
  check('a win is a non-blocking reveal, not a modal',
    winChrome.isWon &&
      winChrome.overlayClass.includes('overlay--won') &&
      winChrome.panelDisplay === 'none' &&
      winChrome.footerDisplay === 'none' &&
      winChrome.overlayEvents === 'none' &&
      winChrome.cardEvents === 'auto' &&
      winChrome.revealed &&
      !winChrome.numbersVisible,
    JSON.stringify(winChrome));

  const finishedGrab = await findVisibleSolid(page);
  if (!finishedGrab) {
    check('the finished sculpture can still be turned', false,
      'no visible sculpture cube');
  } else {
    const beforeTurn = await readState(page);
    await page.mouse.move(finishedGrab[0], finishedGrab[1]);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(finishedGrab[0] + i * 16, finishedGrab[1] - i * 3);
    await page.mouse.up();
    await settle(page);
    const afterTurn = await readState(page);
    const turned = Math.hypot(
      afterTurn.camera[0] - beforeTurn.camera[0],
      afterTurn.camera[1] - beforeTurn.camera[1],
      afterTurn.camera[2] - beforeTurn.camera[2],
    );
    check('the finished sculpture can still be turned',
      turned > 0.5 &&
        afterTurn.status === 'won' &&
        afterTurn.moves === beforeTurn.moves &&
        afterTurn.lives === beforeTurn.lives,
      `moved ${turned.toFixed(2)}, status ${afterTurn.status}, moves ${beforeTurn.moves}->${afterTurn.moves}`);
  }

  // The level list is a detour, not an exit from the result screen.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const backFromMenu = await page.evaluate(() => ({
    menuOpen: !document.getElementById('menu').hidden,
    isWon: document.getElementById('app').classList.contains('is-won'),
    overlayHidden: document.getElementById('overlay').hidden,
  }));
  check('the result card comes back after the level list',
    !backFromMenu.menuOpen && backFromMenu.isWon && !backFromMenu.overlayHidden,
    JSON.stringify(backFromMenu));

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
          if (hit && hit.cell.x === x && hit.cell.y === y && hit.cell.z === z &&
              document.elementFromPoint(cx, cy) === app.canvas) return [cx, cy];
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
  // Go back to the levels list, then play the second puzzle from it.
  await page.locator('#btn-levels-2').click();
  await page.waitForTimeout(250);
  const backAtMenu = await page.evaluate(() => ({
    open: !document.getElementById('menu').hidden,
    solved: [...document.querySelectorAll('.level')].filter((c) =>
      c.classList.contains('level--solved')).length,
    names: [...document.querySelectorAll('.level__name')].map((n) => n.textContent),
  }));
  check('levels button returns to the picker',
    backAtMenu.open && backAtMenu.solved === 1,
    `menu open ${backAtMenu.open}, ${backAtMenu.solved} marked solved`);
  check('solving reveals that shape name', backAtMenu.names[0] === 'Cross',
    backAtMenu.names.join(', '));
  await page.screenshot({ path: `${outDir}/06-picker-progress.png` });

  await page.locator('.level[data-index="1"]').click();
  await settle(page);
  const next = await readState(page);
  check('choosing another level loads and resets',
    next.overlayHidden === true && next.toChisel > 0 && next.lives === 3,
    `${next.puzzle} ${next.dims.join('x')}`);
  await page.screenshot({ path: `${outDir}/03-next.png` });

  // 9 ------------------------------------------------------------- slice view
  // The grips are DOM controls projected onto the block's cut faces. Drag the
  // X grip inward one layer: the x=3 layer disappears, the x=2 cut face becomes
  // a real target, and its clue still describes the whole line.
  await page.goto(`${url}?p=cafe-01-mug`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__gridstone !== undefined, { timeout: 15000 });
  await page.waitForTimeout(250);
  await page.locator('.level[data-index="7"]').click();
  await page.waitForTimeout(300);

  const grips = await page.evaluate(() =>
    [...document.querySelectorAll('.slice-handle')].map((el) => ({
      axis: el.dataset.axis,
      value: el.querySelector('.slice-handle__value')?.textContent,
      display: getComputedStyle(el).display,
    })),
  );
  check('three labelled slice grips sit on the block',
    grips.length === 3 &&
      grips.every((g) => g.display !== 'none') &&
      grips.find((g) => g.axis === 'x')?.value === '4/4' &&
      grips.find((g) => g.axis === 'y')?.value === '3/3' &&
      grips.find((g) => g.axis === 'z')?.value === '3/3',
    JSON.stringify(grips));

  const fullFaces = await page.evaluate(() => ({
    count: window.__gridstone.block.mesh.count,
    faces: window.__gridstone.numbers.faceCount,
  }));
  const xBox = await page.locator('.slice-handle[data-axis="x"]').boundingBox();
  const axisUnit = await page.evaluate(() => window.__gridstone.handles.screenAxis('x'));
  if (!xBox) {
    check('dragging a slice grip hides a layer', false, 'no X grip');
  } else {
    await page.mouse.move(xBox.x + xBox.width / 2, xBox.y + xBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      xBox.x + xBox.width / 2 - axisUnit.unitX * 1.15,
      xBox.y + xBox.height / 2 - axisUnit.unitY * 1.15,
    );
    await page.mouse.up();
    await page.waitForTimeout(220);
  }
  const sliced = await page.evaluate(() => ({
    slice: window.__gridstone.slice,
    count: window.__gridstone.block.mesh.count,
    faces: window.__gridstone.numbers.faceCount,
    value: document.querySelector('.slice-handle[data-axis="x"] .slice-handle__value')?.textContent,
  }));
  check('dragging a slice grip hides a layer and rebuilds the cut view',
    sliced.value === '3/4' && sliced.slice.x === 3 &&
      sliced.count === 27 && sliced.faces < fullFaces.faces,
    JSON.stringify({ ...sliced, before: fullFaces.faces }));

  // Find a visible +x face on the new x=2 cut plane (x=3 is hidden).
  const cut = await page.evaluate(() => {
    const app = window.__gridstone;
    const p = app.game.puzzle;
    const { width, height, left, top } = app.canvas.getBoundingClientRect();
    for (let y = 0; y < p.h; y++) {
      for (let z = 0; z < p.d; z++) {
        const v = app.block.worldPosition(2, y, z);
        v.x += 0.5;
        v.project(app.stage.camera);
        const cx = left + (v.x * 0.5 + 0.5) * width;
        const cy = top + (-v.y * 0.5 + 0.5) * height;
        const hit = app.pointer.cellAtClientPoint(cx, cy);
        if (hit && hit.cell.x === 2 && hit.cell.y === y && hit.cell.z === z) {
          return { cx, cy, y, z };
        }
      }
    }
    return null;
  });

  await page.keyboard.press('2'); // brush, so the test cannot lose a life
  const beforeCut = await readState(page);
  if (cut) {
    await page.mouse.click(cut.cx, cut.cy);
    await page.waitForTimeout(180);
  }
  const afterCut = await page.evaluate(
    ([y, z]) => ({
      painted: window.__gridstone.game.board.isPainted(2, y, z),
      moves: window.__gridstone.game.moves,
    }),
    cut ? [cut.y, cut.z] : [0, 0],
  );
  check('a cube behind the cut face can be worked from inside',
    cut !== null && afterCut.painted && afterCut.moves === beforeCut.moves + 1,
    cut ? `cell x2,${cut.y},${cut.z}, painted ${afterCut.painted}` : 'no cut face hit');
  await page.screenshot({ path: `${outDir}/07-slice.png` });

  // Double-click restores that one axis; a focused grip's arrows slice without
  // orbiting the block; 0 restores everything.
  await page.locator('.slice-handle[data-axis="x"]').dblclick();
  await page.waitForTimeout(180);
  const afterDouble = await page.evaluate(() => ({
    slice: window.__gridstone.slice,
    count: window.__gridstone.block.mesh.count,
    value: document.querySelector('.slice-handle[data-axis="x"] .slice-handle__value')?.textContent,
  }));
  check('double-clicking a grip restores that axis',
    afterDouble.slice.x === 4 && afterDouble.count === 36 && afterDouble.value === '4/4',
    JSON.stringify(afterDouble));

  const cameraBeforeKey = await page.evaluate(() => window.__gridstone.stage.camera.position.toArray());
  await page.locator('.slice-handle[data-axis="x"]').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(180);
  const afterKey = await page.evaluate(() => ({
    slice: window.__gridstone.slice,
    value: document.querySelector('.slice-handle[data-axis="x"] .slice-handle__value')?.textContent,
    camera: window.__gridstone.stage.camera.position.toArray(),
  }));
  const cameraMoved = Math.hypot(
    afterKey.camera[0] - cameraBeforeKey[0],
    afterKey.camera[1] - cameraBeforeKey[1],
    afterKey.camera[2] - cameraBeforeKey[2],
  );
  check('a focused grip slices with the arrow keys, not the camera',
    afterKey.slice.x === 3 && afterKey.value === '3/4' && cameraMoved < 0.01,
    `slice.x ${afterKey.slice.x}, value ${afterKey.value}, camera moved ${cameraMoved.toFixed(2)}`);

  await page.keyboard.press('0');
  await page.waitForTimeout(180);
  const restored = await page.evaluate(() => ({
    slice: window.__gridstone.slice,
    count: window.__gridstone.block.mesh.count,
    value: document.querySelector('.slice-handle[data-axis="x"] .slice-handle__value')?.textContent,
  }));
  check('0 restores every slice layer',
    restored.value === '4/4' && restored.count === 36 &&
      restored.slice.x === 4 && restored.slice.y === 3 && restored.slice.z === 3,
    JSON.stringify(restored));

  // 10 ------------------------------------------------------------ console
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
