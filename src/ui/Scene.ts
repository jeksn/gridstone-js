import type { WorldId } from '../logic/worlds';

/**
 * The room behind the block.
 *
 * Each world gets one hand-drawn pixel scene, kept as inline SVG: rectangles on a
 * small grid, scaled with `crispEdges`, so it stays sharp and costs no image
 * files. Props hug the edges because the middle of the screen belongs to the
 * sculpture; a backdrop that competes with the clue numbers is worse than none.
 *
 * The scene is pure decoration. The 3D lighting lives in `Stage`, and the UI
 * palette lives in CSS — this file only draws the place.
 */

const SCENE_SIZE = 'viewBox="0 0 320 180" width="100%" height="100%" preserveAspectRatio="xMidYMid slice"';

const WORKSHOP = `
<svg ${SCENE_SIZE} shape-rendering="crispEdges">
  <defs>
    <pattern id="planks" width="320" height="16" patternUnits="userSpaceOnUse">
      <rect width="320" height="16" fill="#6d4b33"/>
      <rect y="14" width="320" height="2" fill="#553a27"/>
      <rect x="40" width="2" height="14" fill="#5c402b"/>
      <rect x="150" width="2" height="14" fill="#5c402b"/>
      <rect x="250" width="2" height="14" fill="#5c402b"/>
    </pattern>
  </defs>
  <rect width="320" height="180" fill="url(#planks)"/>
  <rect y="128" width="320" height="52" fill="#4a3322"/>
  <rect y="128" width="320" height="5" fill="#7d593c"/>
  <rect y="133" width="320" height="2" fill="#382516"/>
  <rect x="0" y="146" width="320" height="2" fill="#3a2717"/>

  <!-- pegboard, left wall -->
  <rect x="8" y="26" width="66" height="72" fill="#3f2e20"/>
  <rect x="11" y="29" width="60" height="66" fill="#513b28"/>
  <g fill="#2f2116">
    <rect x="18" y="38" width="3" height="3"/><rect x="34" y="50" width="3" height="3"/>
    <rect x="50" y="38" width="3" height="3"/><rect x="26" y="70" width="3" height="3"/>
    <rect x="44" y="78" width="3" height="3"/><rect x="58" y="64" width="3" height="3"/>
  </g>
  <!-- hammer -->
  <rect x="28" y="40" width="4" height="30" fill="#a9814f"/>
  <rect x="22" y="36" width="17" height="7" fill="#c7cbd0"/>
  <!-- saw -->
  <rect x="52" y="44" width="3" height="24" fill="#8a6238"/>
  <path d="M55 50 h13 l-3 4 h-10 z M55 58 h13 l-3 4 h-10 z M55 66 h10 l-3 4 h-7 z" fill="#b9c0c7"/>

  <!-- shelf, right wall -->
  <rect x="246" y="52" width="68" height="5" fill="#9c7347"/>
  <rect x="250" y="57" width="60" height="3" fill="#684a2c"/>
  <g>
    <rect x="254" y="34" width="12" height="18" fill="#7fb4c9"/>
    <rect x="254" y="31" width="12" height="4" fill="#5b8ea3"/>
    <rect x="270" y="28" width="11" height="24" fill="#d8a04d"/>
    <rect x="270" y="25" width="11" height="4" fill="#b47b2e"/>
    <rect x="285" y="36" width="14" height="16" fill="#9d6b46"/>
    <rect x="285" y="32" width="14" height="5" fill="#c58b5d"/>
  </g>

  <!-- hanging lamp, top centre-left -->
  <rect x="112" y="0" width="3" height="18" fill="#2c2118"/>
  <path d="M96 18 h35 l-6 12 h-23 z" fill="#3f4c58"/>
  <rect x="103" y="30" width="21" height="4" fill="#f3d28a"/>
  <circle cx="113" cy="34" r="26" fill="#ffd98a" opacity="0.08"/>

  <!-- workbench along the bottom -->
  <rect x="0" y="140" width="320" height="12" fill="#8a6038"/>
  <rect x="0" y="140" width="320" height="4" fill="#a97a47"/>
  <rect x="18" y="152" width="8" height="28" fill="#5c3f26"/>
  <rect x="294" y="152" width="8" height="28" fill="#5c3f26"/>
  <rect x="54" y="130" width="22" height="10" fill="#6d7a83"/>
  <rect x="58" y="124" width="14" height="6" fill="#8d9aa4"/>
  <rect x="236" y="133" width="26" height="7" fill="#7a5a35"/>
  <rect x="240" y="126" width="18" height="7" fill="#a5804f"/>
</svg>`;

const CAFE = `
<svg ${SCENE_SIZE} shape-rendering="crispEdges">
  <defs>
    <pattern id="paper" width="16" height="16" patternUnits="userSpaceOnUse">
      <rect width="16" height="16" fill="#ead6b8"/>
      <rect x="0" y="0" width="8" height="8" fill="#efddc2"/>
      <rect x="8" y="8" width="8" height="8" fill="#efddc2"/>
    </pattern>
  </defs>
  <rect width="320" height="180" fill="url(#paper)"/>
  <rect y="118" width="320" height="62" fill="#b98a5c"/>
  <rect y="118" width="320" height="6" fill="#d3a675"/>
  <rect y="124" width="320" height="2" fill="#96683f"/>
  <rect y="150" width="320" height="2" fill="#a3744a"/>

  <!-- window, right -->
  <rect x="238" y="18" width="72" height="84" fill="#6f4d32"/>
  <rect x="244" y="24" width="60" height="72" fill="#9cc6d6"/>
  <rect x="244" y="24" width="60" height="28" fill="#b6dbe6"/>
  <rect x="272" y="24" width="4" height="72" fill="#6f4d32"/>
  <rect x="244" y="58" width="60" height="4" fill="#6f4d32"/>
  <g fill="#7fa88f">
    <rect x="248" y="72" width="14" height="6"/><rect x="254" y="78" width="14" height="6"/>
    <rect x="288" y="76" width="12" height="8"/>
  </g>
  <rect x="238" y="102" width="72" height="7" fill="#8a6040"/>

  <!-- chalkboard, left -->
  <rect x="12" y="30" width="68" height="66" fill="#5a3a26"/>
  <rect x="17" y="35" width="58" height="56" fill="#2f3b33"/>
  <g fill="#d9e4cf" opacity="0.85">
    <rect x="24" y="43" width="32" height="3"/>
    <rect x="24" y="51" width="42" height="2"/>
    <rect x="24" y="57" width="24" height="2"/>
    <rect x="24" y="66" width="38" height="2"/>
    <rect x="24" y="72" width="30" height="2"/>
  </g>
  <rect x="48" y="80" width="16" height="2" fill="#e9b45c"/>

  <!-- pendant lamps -->
  <g>
    <rect x="92" y="0" width="3" height="26" fill="#4a3524"/>
    <path d="M78 26 h31 l-5 11 h-21 z" fill="#a35b3c"/>
    <rect x="84" y="37" width="19" height="3" fill="#ffe2a0"/>
    <circle cx="93" cy="44" r="24" fill="#ffd27a" opacity="0.10"/>
    <rect x="204" y="0" width="3" height="18" fill="#4a3524"/>
    <path d="M192 18 h27 l-4 9 h-19 z" fill="#a35b3c"/>
    <rect x="197" y="27" width="17" height="3" fill="#ffe2a0"/>
    <circle cx="205" cy="34" r="20" fill="#ffd27a" opacity="0.10"/>
  </g>

  <!-- counter along the bottom -->
  <rect x="0" y="132" width="320" height="14" fill="#7b4b2c"/>
  <rect x="0" y="132" width="320" height="4" fill="#a06a42"/>
  <rect x="0" y="146" width="320" height="34" fill="#5d3721"/>
  <g>
    <rect x="96" y="120" width="14" height="12" fill="#f4ead8"/>
    <rect x="99" y="124" width="8" height="8" fill="#6b4429"/>
    <rect x="116" y="122" width="14" height="10" fill="#e7d7bd"/>
    <rect x="119" y="125" width="8" height="7" fill="#6b4429"/>
    <rect x="196" y="118" width="18" height="14" fill="#f4ead8"/>
    <rect x="200" y="122" width="10" height="10" fill="#6b4429"/>
    <rect x="202" y="112" width="4" height="7" fill="#c0c8cc"/>
  </g>

  <!-- plant, bottom left -->
  <rect x="26" y="132" width="16" height="14" fill="#a35b3c"/>
  <g fill="#5f8f5a">
    <rect x="28" y="118" width="12" height="12"/>
    <rect x="22" y="122" width="8" height="7"/>
    <rect x="38" y="120" width="8" height="9"/>
  </g>
</svg>`;

const FOREST = `
<svg ${SCENE_SIZE} shape-rendering="crispEdges">
  <rect width="320" height="180" fill="#a7d3c1"/>
  <rect width="320" height="44" fill="#bfe1d1"/>
  <rect width="320" height="18" fill="#d6ecdf"/>
  <circle cx="258" cy="34" r="14" fill="#ffe9a3"/>
  <circle cx="258" cy="34" r="10" fill="#fff4c9"/>

  <!-- distant hills -->
  <path d="M0 96 q40 -26 80 -4 q34 18 70 2 q44 -20 88 0 q46 22 82 0 v86 H0 z" fill="#7fb89b"/>
  <path d="M0 112 q46 -18 92 0 q52 22 104 0 q56 -20 124 4 v64 H0 z" fill="#5f9d7f"/>

  <!-- tree trunks and canopies, edges -->
  <g>
    <rect x="18" y="30" width="16" height="112" fill="#6b4a2f"/>
    <rect x="10" y="24" width="32" height="20" fill="#3f7a4e"/>
    <rect x="0" y="40" width="52" height="18" fill="#4f8d5a"/>
    <rect x="4" y="58" width="40" height="16" fill="#3d7349"/>
    <rect x="14" y="46" width="10" height="10" fill="#5d9e67"/>
  </g>
  <g>
    <rect x="282" y="42" width="18" height="100" fill="#6b4a2f"/>
    <rect x="270" y="36" width="42" height="22" fill="#3f7a4e"/>
    <rect x="264" y="56" width="56" height="18" fill="#4f8d5a"/>
    <rect x="274" y="72" width="42" height="16" fill="#3d7349"/>
    <rect x="288" y="60" width="10" height="10" fill="#5d9e67"/>
  </g>

  <!-- fallen log and mushrooms in the foreground -->
  <rect y="140" width="320" height="40" fill="#3f6f4b"/>
  <rect y="140" width="320" height="5" fill="#568a5f"/>
  <rect x="104" y="150" width="112" height="16" fill="#6b4a2f"/>
  <rect x="104" y="150" width="112" height="4" fill="#8a6240"/>
  <ellipse cx="216" cy="158" rx="7" ry="8" fill="#8a6240"/>
  <g>
    <rect x="84" y="164" width="4" height="10" fill="#e8dfc8"/>
    <rect x="74" y="158" width="24" height="8" fill="#c85a4e"/>
    <rect x="78" y="156" width="16" height="3" fill="#df7264"/>
    <rect x="236" y="166" width="4" height="9" fill="#e8dfc8"/>
    <rect x="227" y="160" width="22" height="7" fill="#c85a4e"/>
  </g>
  <g fill="#e8dfc8" opacity="0.7">
    <rect x="48" y="102" width="4" height="4"/><rect x="130" y="92" width="3" height="3"/>
    <rect x="190" y="112" width="4" height="4"/><rect x="246" y="96" width="3" height="3"/>
    <rect x="72" y="124" width="3" height="3"/>
  </g>
</svg>`;

const NIGHT = `
<svg ${SCENE_SIZE} shape-rendering="crispEdges">
  <rect width="320" height="180" fill="#1b2740"/>
  <rect width="320" height="50" fill="#223252"/>
  <rect width="320" height="16" fill="#2a3c60"/>
  <circle cx="268" cy="30" r="15" fill="#f2e7bd"/>
  <circle cx="263" cy="26" r="12" fill="#223252"/>
  <g fill="#dfe9ff">
    <rect x="24" y="18" width="3" height="3"/><rect x="66" y="30" width="2" height="2"/>
    <rect x="108" y="14" width="3" height="3"/><rect x="150" y="34" width="2" height="2"/>
    <rect x="196" y="20" width="3" height="3"/><rect x="232" y="42" width="2" height="2"/>
    <rect x="292" y="52" width="2" height="2"/><rect x="44" y="52" width="2" height="2"/>
    <rect x="132" y="54" width="2" height="2"/><rect x="188" y="60" width="2" height="2"/>
  </g>

  <!-- pine silhouettes -->
  <g fill="#141d30">
    <path d="M0 180 V96 l24 -34 24 34 -12 0 18 26 -16 0 22 30 -18 0 24 28 H0 z"/>
    <path d="M320 180 V86 l-26 -38 -26 38 13 0 -19 28 17 0 -23 32 19 0 -25 34 h70 z"/>
  </g>
  <g fill="#1f2c45">
    <path d="M0 180 V132 q38 -18 76 0 q42 18 84 0 q46 -20 92 0 q34 12 68 2 v46 z"/>
  </g>

  <!-- fireflies -->
  <g fill="#ffe9a3" opacity="0.9">
    <rect x="88" y="122" width="3" height="3"/><rect x="124" y="138" width="2" height="2"/>
    <rect x="210" y="126" width="3" height="3"/><rect x="246" y="146" width="2" height="2"/>
    <rect x="166" y="150" width="2" height="2"/>
  </g>
  <g fill="#ffe9a3" opacity="0.14">
    <rect x="82" y="116" width="15" height="15"/><rect x="204" y="120" width="15" height="15"/>
  </g>

  <!-- a lantern on the left, the one warm thing -->
  <rect x="44" y="150" width="4" height="22" fill="#2a2318"/>
  <rect x="34" y="136" width="24" height="16" fill="#3a3324"/>
  <rect x="38" y="140" width="16" height="9" fill="#ffca6b"/>
  <rect x="34" y="132" width="24" height="4" fill="#4a4130"/>
  <circle cx="46" cy="146" r="22" fill="#ffca6b" opacity="0.10"/>
</svg>`;

const SCENES: Record<WorldId, string> = {
  workshop: WORKSHOP,
  cafe: CAFE,
  forest: FOREST,
  night: NIGHT,
};

export class Scene {
  private readonly root: HTMLElement;
  private current: WorldId | null = null;

  constructor(root: HTMLElement = document.getElementById('scene') as HTMLElement) {
    if (!root) throw new Error('missing #scene in index.html');
    this.root = root;
  }

  setWorld(world: WorldId): void {
    if (this.current === world) return;
    this.current = world;
    this.root.dataset.world = world;
    this.root.innerHTML = SCENES[world];
  }
}
