#!/usr/bin/env node
/**
 * Export LÖVE/Gridstone `.txt` sculpture puzzles to JSON.
 *
 * The text format is the one Gridstone's `src/loader.lua` (parseCube) reads:
 *
 *     name Table
 *
 *     #.#
 *     ...
 *     #.#
 *
 *     ###
 *     ###
 *     ###
 *
 * ...where blank lines separate layers, listed bottom-to-top, one string per
 * depth row (z), one character per x. `#` is a cube, anything else is empty.
 *
 * Output goes to src/puzzles/data/<id>.json, which the app globs. The JSON keeps
 * `layers` verbatim so puzzle data ports unchanged; clues are derived at runtime
 * by the logic layer.
 *
 * Worlds are directories: `puzzles/txt/` itself is the workshop, and a
 * subdirectory such as `puzzles/txt/cafe/` names its world. The exporter adds
 * `world` and `order` (the leading number of the filename) so the catalogue can
 * group and sort without knowing anything about the filesystem.
 *
 *   node tools/export-puzzles.mjs [sourceDir] [outDir]
 */

import { readdir, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.resolve(root, process.argv[2] ?? 'puzzles/txt');
const outDir = path.resolve(root, process.argv[3] ?? 'src/puzzles/data');

/** Must match `WORLD_ORDER` in src/logic/worlds.ts. */
const KNOWN_WORLDS = new Set(['workshop', 'cafe', 'forest', 'night']);

/** Mirrors loader.lua's `trim`. */
const trim = (s) => s.replace(/^\s+/, '').replace(/\s+$/, '');

/**
 * Port of Loader.parseCube: `name <title>` header, blank-line separated layers.
 * @returns {{name: string, layers: string[][]}}
 */
function parseCube(text) {
  const def = { name: null, layers: [] };
  let current = null;

  const pushLayer = () => {
    if (current && current.length > 0) def.layers.push(current);
    current = null;
  };

  for (const rawLine of text.split('\n')) {
    const line = trim(rawLine);
    if (line === '') {
      pushLayer();
      continue;
    }
    const nameMatch = line.match(/^name:\s*(.+)$/) ?? line.match(/^name\s+(\S.*)$/);
    if (nameMatch) {
      def.name = nameMatch[1].trim();
    } else {
      current ??= [];
      current.push(line);
    }
  }
  pushLayer();

  return { name: def.name ?? 'Sculpture', layers: def.layers };
}

/**
 * Validate that a parsed puzzle is a well-formed rectangular block, the same
 * invariant `Cube.new` asserts (cube layer rows must have equal length).
 */
function validate(id, { layers }) {
  const problems = [];
  if (layers.length === 0) {
    return [`${id}: no layers found`];
  }
  const h = layers.length;
  const d = layers[0].length;
  const w = layers[0][0].length;

  if (w === 0 || d === 0) problems.push(`${id}: empty first layer`);

  layers.forEach((layer, y) => {
    if (layer.length !== d) {
      problems.push(`${id}: layer ${y + 1} has ${layer.length} rows, expected ${d}`);
    }
    layer.forEach((row, z) => {
      if (row.length !== w) {
        problems.push(
          `${id}: layer ${y + 1} row ${z + 1} is ${row.length} wide, expected ${w}`,
        );
      }
      if (/[^#.]/.test(row)) {
        problems.push(`${id}: layer ${y + 1} row ${z + 1} has unexpected characters`);
      }
    });
  });

  if (!problems.length) {
    const cubes = layers.flat().join('').split('').filter((c) => c === '#').length;
    if (cubes === 0) problems.push(`${id}: shape is empty`);
    if (cubes === w * h * d) problems.push(`${id}: shape fills the whole block (nothing to carve)`);
  }
  return problems;
}

/**
 * Line clues, ported from Cube.new:
 *   v[z][x] counts cubes at (x, *, z) over y
 *   x[y][z] counts cubes at (*, y, z) over x
 *   z[y][x] counts cubes at (x, y, *) over z
 */
function clues(layers) {
  const h = layers.length;
  const d = layers[0].length;
  const w = layers[0][0].length;
  const solid = (x, y, z) => layers[y][z][x] === '#';

  const v = [], x = [], zz = [];
  for (let y = 0; y < h; y++) {
    x[y] = [];
    zz[y] = [];
    for (let z = 0; z < d; z++) {
      x[y][z] = 0;
      for (let xi = 0; xi < w; xi++) x[y][z] += solid(xi, y, z) ? 1 : 0;
    }
    for (let xi = 0; xi < w; xi++) {
      zz[y][xi] = 0;
      for (let z = 0; z < d; z++) zz[y][xi] += solid(xi, y, z) ? 1 : 0;
    }
  }
  for (let z = 0; z < d; z++) {
    v[z] = [];
    for (let xi = 0; xi < w; xi++) {
      v[z][xi] = 0;
      for (let y = 0; y < h; y++) v[z][xi] += solid(xi, y, z) ? 1 : 0;
    }
  }
  return { v, x, z: zz };
}

/** Sanity checks that a shape can actually be carved from the outside in. */
function reachability(layers) {
  const h = layers.length, d = layers[0].length, w = layers[0][0].length;
  const solid = (x, y, z) => layers[y][z][x] === '#';
  const seen = new Set();
  const queue = [];
  const key = (x, y, z) => `${x},${y},${z}`;

  // Flood fill the outside air, then any empty cell the air cannot reach is sealed.
  for (let y = 0; y < h; y++)
    for (let z = 0; z < d; z++)
      for (let x = 0; x < w; x++)
        if (!solid(x, y, z) && (x === 0 || y === 0 || z === 0 || x === w - 1 || y === h - 1 || z === d - 1)) {
          seen.add(key(x, y, z));
          queue.push([x, y, z]);
        }

  while (queue.length) {
    const [x, y, z] = queue.pop();
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
      const nx = x + dx, ny = y + dy, nz = z + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= w || ny >= h || nz >= d) continue;
      if (solid(nx, ny, nz) || seen.has(key(nx, ny, nz))) continue;
      seen.add(key(nx, ny, nz));
      queue.push([nx, ny, nz]);
    }
  }

  let sealed = 0;
  for (let y = 0; y < h; y++)
    for (let z = 0; z < d; z++)
      for (let x = 0; x < w; x++)
        if (!solid(x, y, z) && !seen.has(key(x, y, z))) sealed++;

  return sealed;
}

/**
 * Every `.txt` below `srcDir`, carrying the world it belongs to.
 *
 * A world is the top-level directory under `puzzles/txt`; files sitting directly
 * in that root are the workshop, which keeps the original seven puzzles' ids
 * (and therefore old saved progress) untouched.
 */
async function collect(dir, prefix = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await collect(full, [...prefix, entry.name])));
    } else if (entry.name.endsWith('.txt')) {
      const world = prefix[0] ?? 'workshop';
      const base = path.basename(entry.name, '.txt');
      // A nested world directory still gets a stable, unique id.
      const id = prefix.length === 0 ? base : `${prefix.join('-')}-${base}`;
      const orderMatch = base.match(/^(\d+)/);
      found.push({
        file: full,
        world,
        id,
        order: orderMatch ? Number(orderMatch[1]) : 999,
      });
    }
  }
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

async function main() {
  const files = await collect(srcDir);
  if (!files.length) {
    console.error(`No .txt puzzles in ${srcDir}`);
    process.exit(1);
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const problems = [];
  const seen = new Map();
  for (const { file, world, id, order } of files) {
    const text = await readFile(file, 'utf8');
    const parsed = parseCube(text);

    if (!KNOWN_WORLDS.has(world)) {
      problems.push(`${id}: unknown world "${world}" (expected ${[...KNOWN_WORLDS].join(', ')})`);
    }
    if (seen.has(id)) {
      problems.push(`${id}: duplicate id (also ${seen.get(id)})`);
    }
    seen.set(id, file);

    const found = validate(id, parsed);
    problems.push(...found);
    if (found.some((p) => p.includes('no layers') || p.includes('empty'))) continue;

    const h = parsed.layers.length;
    const d = parsed.layers[0].length;
    const w = parsed.layers[0][0].length;
    const sealed = reachability(parsed.layers);
    if (sealed > 0) {
      problems.push(`${id}: ${sealed} empty cell(s) sealed inside the shape (not carvable)`);
    }

    const json = {
      id,
      name: parsed.name,
      world,
      order,
      size: { w, h, d },
      layers: parsed.layers,
    };
    await writeFile(path.join(outDir, `${id}.json`), `${JSON.stringify(json, null, 2)}\n`);

    const c = clues(parsed.layers);
    const total = c.v.flat().reduce((a, b) => a + b, 0);
    console.log(
      `  ${id.padEnd(22)} ${parsed.name.padEnd(10)} ${w}x${h}x${d}  ` +
        `${world.padEnd(8)} ${total} cubes to find, ${w * h * d - total} to chisel`,
    );
  }

  if (problems.length) {
    console.error('\nPuzzle problems:');
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`\nExported ${files.length} puzzles to ${path.relative(root, outDir)}`);
}

await main();
