# Controls and the pointer state machine

The control scheme exists to answer one question: **can the player grab the
block?** The block fills most of the screen, so making it a dead zone for the
camera was the wrong trade. A bare drag therefore always turns the block; a click
applies the tool; a deliberate modifier (or a pen) claims the drag for a sweep.

## Player-facing mapping

| Input | Action |
| --- | --- |
| Drag (mouse, one finger) | Turn the block — start anywhere, including on a cube |
| Click / tap a cube | Use the current tool on that cube |
| `Shift` + drag on a cube | Sweep the current tool across every cube crossed |
| Pen drag on a cube | Sweep (a stylus has no separate camera button) |
| Right drag | Turn the block |
| `Space` / `Alt` + drag | Turn the block (kept for old muscle memory) |
| Right click | Use the *other* tool |
| Long press (touch), release | Use the *other* tool |
| Long press (touch), then drag | Sweep with the current tool |
| `1` / `2` | Pick chisel / brush |
| `X` | Swap chisel ↔ brush |
| Drag the `X` / `Y` / `Z` grip on the block | Hide layers along that axis; drag back out to restore |
| Double-click / double-tap a grip | Restore that axis |
| `S` | Focus the next slice grip |
| Arrow keys on a focused grip | Hide / restore a layer (`Home` / `End` for the ends) |
| `0` | Show every layer again |
| `←` `→` `↑` `↓` | Turn the block (`Shift` = fine step) |
| `F` | Recentre the view |
| `R` | Restart the puzzle |
| `H` | Open the rules card |
| `Esc` | Back to the level list |

Touch also supports two-finger pinch/rotate (`OrbitControls.touches.TWO =
DOLLY_ROTATE`), which is the natural "manipulate the whole object" gesture.

## Why this mapping

The previous mapping was the stylus original's: a press on the block was a
stroke, a press elsewhere was an orbit. It made sweeping immediate, but it made
the most obvious grab handle — the sculpture — unusable for turning. A drag
intended as "spin" could chisel a cube and cost a life.

The current mapping separates the two intentions by **gesture shape** instead of
**press location**:

- A press that never moves (within 6 px) is a click, so every cube is one click
  away.
- A press that moves is a camera grab, no matter what it started on.
- `Shift` (or a pen, which has no right button) opts the drag into a tool stroke.
- Right-drag and `Space`/`Alt`+drag remain camera-only escape hatches.
- Touch cannot hold a modifier, so a still long press *arms* the gesture: release
  without moving is the other tool, drag is a current-tool sweep.

The result is that turning the block cannot cost a life, while the sweep is still
available one deliberate action away.

## State machine (`src/render/PointerInput.ts`)

Constants:

| Constant | Value | Meaning |
| --- | --- | --- |
| `DRAG_THRESHOLD_PX` | 6 | Movement beyond this turns a press into a drag. |
| `LONG_PRESS_MS` | 420 | A still touch/pen press arms the gesture. |
| `CLICK_MAX_MS` | 900 | A mouse press held longer is not treated as a click on release. |

State fields, in the order they matter:

| Field | Meaning |
| --- | --- |
| `activePointer` | The pointer id that owns the gesture; a second pointer is pinch/zoom. |
| `pending` | The cube the press landed on, waiting to become a click. |
| `armed` | A touch long press has armed a sweep; move sweeps, release uses the other tool. |
| `dragging` | The press has exceeded the threshold and is a camera grab. |
| `stroking` | A tool stroke is sweeping across the block. |
| `strokeCell` | Last cube emitted, so a stroke touches each cube once. |
| `acted` | This gesture already applied the tool; release must not act again. |
| `consumed` | The gesture is spent (for example a second finger arrived). |

### Press (`pointerdown`)

1. If another pointer is active: clear the long-press timer, mark the gesture
   consumed, end any stroke, and let `OrbitControls` handle pinch/zoom.
2. Record start position/time, reset flags, pick the cube under the press (only
   for the primary button).
3. `wantsStroke(event)` decides whether the game allows an action at all (menu,
   help, overlay, `Space`/`Alt` or status can veto).
4. If the press is allowed and either `Shift` is held or the pointer is a pen:
   **begin the stroke immediately**. This is the sweep path.
5. Otherwise, if the press is on a cube: set `pending`. On touch, start the
   long-press timer. A mouse click waits for `pointerup`.

### Move (`pointermove`)

- If not yet dragging and movement exceeds the threshold:
  - If `armed`: begin a stroke at the armed cube (and then emit the current cube
    in the same event).
  - Else if `pending`: drop the pending click and let the camera grab. **This is
    the fix for accidental life loss.**
  - Else: clear hover and let the camera grab.
- If `stroking`: raycast and emit the cube under the pointer (one action per
  cube).
- If not dragging: update hover + readout.

### Release (`pointerup`)

- If a stroke is active: end it and return.
- If `armed` and the press did not drag: use the **other** tool on the armed cube.
- A short, still primary-button press that has not acted: pick the cube and run
  the current tool as a one-cube stroke.
- A right-button release with no drag: run the other tool.
- Anything else (drag, long hold, consumed gesture) does nothing.

### Cancel / leave / second pointer

`pointercancel` and the arrival of a second pointer clear `armed`, pending and
stroke state. `pointerleave` only clears hover when no button is down; the drag
still owns the pointer capture through the canvas.

## Where the handlers live

`PointerInput` is deliberately device-only; it knows cubes and gestures, not
rules. `App` supplies:

| Handler | What it does |
| --- | --- |
| `onHover` | Highlight the cube, draw the target ring, update the line readout. |
| `onStroke(hit, first)` | Apply the current tool; first cube special-cases brush value. |
| `onStrokeEnd` | Clear stroke state and report auto-painted lines. |
| `onOther(hit)` | Apply the opposite tool once (right click / long-press release). |
| `wantsStroke(event)` | False in menu/help/overlays, or when `Space`/`Alt` says "camera". |
| `onClaimsDrag(claims)` | `Stage.setDragOrbits(!claims)` so a stroke and the camera never fight. |

`App.wantsStroke` does **not** know about `Shift` or pen. Those are gesture
choices inside `PointerInput`; `wantsStroke` is only the game-state veto. Keep
that separation if you add modifiers.

## Slice view

Slice is the port of the original's `Up`/`Down` layer trick. It is a **view
filter**, not a rule: the board still contains every cube, win detection is
unchanged, and clues keep counting hidden cubes. It exists so an interior cube
can be reached before every layer in front of it has been carved.

The state lives in `App`, not `PointerInput`:

```ts
slice = { x: 4, y: 3, z: 3 }; // visible depth from the negative side
isVisible = (x, y, z) => x < slice.x && y < slice.y && z < slice.z;
```

Reducing a count hides layers from the **positive** side. The cube at the cut
boundary keeps its face, so `exposedFaces(board, isVisible)` treats the hidden
neighbour as absent and prints the full line clue on that cut face. `BlockView`
and `ClueNumbers` both receive the same predicate, so the mesh and its numbers
cannot disagree.

`src/render/SliceHandles.ts` owns three DOM grips, one projected onto each cut
face. The grips are DOM rather than 3D meshes so they stay a large, fixed screen
size, can be focused with Tab, and never share pointer events with the canvas.
`App.start` calls `handles.update()` after each render because the grips must
follow orbit, zoom and resize.

- Drag a grip along its axis to hide or restore layers; it snaps to whole layers.
- The value on the grip is `visible / total`; the axis letter and colour identify
  it, so there is no “active axis” to remember.
- Double-click / double-tap restores that axis; `0` restores all. A win resets the slice to
  full before the reveal, so the finished sculpture is never shown cut open.
- On touch the grips are 60 px; `touch-action: none` keeps the drag from scrolling.

The original LÖVE game only slices **Y** (height), because its camera is fixed
above the block. This port adds X and Z; the direction is the same rule — hide
the side you are looking through and orbit to the cut face. Hiding from the
negative side is not implemented; if you need a cut from the other direction, add
a direction flag so the predicate becomes `x >= from && x < to`. For access, the
positive-side cut viewed from that side is sufficient.

## Adding a gesture safely

1. Decide whether it is a **camera** gesture or a **tool** gesture. Camera
   gestures must never call `onStroke`.
2. Add state to `PointerInput` and clear it on `pointerup`, `pointercancel`, and
   second-pointer down. Stale state is the main source of "acted twice" bugs.
3. If it starts a stroke, call `beginStroke` (which claims the drag) and finish
   with `endStroke`.
4. Add a smoke check that starts the gesture **on a sculpture cube** and asserts
   `lives`, `moves` and `remaining` are unchanged for camera gestures.
5. Update the table in `README.md`, the rules card in `index.html`, and this
   document.

## Known constraints

- A **pen** carves on press by default because a stylus is the game's native
  tool. To orbit with a pen, use `Space`/`Alt` or the right mouse button.
- `Shift` is both "sweep" (drag) and "fine turn" (arrow keys). This is
  intentional: the two gestures cannot collide.
- A short click on a cube with `Shift` is still one tool action (the stroke
  begins and ends on that cube).
- The result card is non-modal on a win, so orbit/zoom keep working; the card
  itself must stay `pointer-events: auto` while the overlay root stays `none`.
- Slice is a view, so a hidden cube is still standing for clue counts, auto-paint
  and the win check. Never remove hidden cubes from the board to implement it.
- A slice direction only hides the positive side; orbit to the cut face. For the
  other direction, add a direction flag (see the slice section).
- The grips are DOM, not 3D meshes. If you add a fourth axis of controls, keep
  them out of the canvas pointer path so the camera stays independent.
- There is no keyboard cursor yet; arrows turn the block but cannot select a
  cube. See [roadmap.md](roadmap.md).
