/**
 * Worlds: the settings that group sculptures into a progression.
 *
 * A world is presentation plus a slice of the catalogue. It is deliberately a
 * plain data object — the renderer owns what a world *looks* like, the menu owns
 * how it is listed, and the puzzle data only names which world it belongs to.
 *
 * Order is the journey: the workshop teaches the rules on small blocks, then the
 * café, the forest and finally the night shift grow the sculptures and the
 * deduction. Keep this list in the order a player should meet it.
 */

export const WORLD_ORDER = ['workshop', 'cafe', 'forest', 'night'] as const;

export type WorldId = (typeof WORLD_ORDER)[number];

export interface WorldInfo {
  id: WorldId;
  /** Name shown on the level select and in the HUD. */
  name: string;
  /** One line for the world tab. */
  tagline: string;
  /** Short paragraph for the world panel. */
  blurb: string;
}

export const WORLDS: Record<WorldId, WorldInfo> = {
  workshop: {
    id: 'workshop',
    name: 'The Workshop',
    tagline: 'Where the chisel is learned',
    blurb:
      'Sawdust, pegboards and a bench that has seen better days. Small blocks, patient numbers — the place to learn that a face counts the row behind it.',
  },
  cafe: {
    id: 'cafe',
    name: 'Corner Café',
    tagline: 'Warm mugs, warmer windows',
    blurb:
      'Steam on the glass and a lamp over every table. The blocks get a little larger here, and so do the shapes hiding inside them.',
  },
  forest: {
    id: 'forest',
    name: 'Whispering Forest',
    tagline: 'Green light through the canopy',
    blurb:
      'Moss, mushrooms and old pines. The carvings grow taller than they are wide, so reading the vertical lines starts to matter.',
  },
  night: {
    id: 'night',
    name: 'Moonlit Night',
    tagline: 'Stars over the last shift',
    blurb:
      'A quiet blue hour for the biggest sculptures. Every line you leave standing has to earn its place in the silhouette.',
  },
};

export function isWorldId(value: string | null | undefined): value is WorldId {
  return typeof value === 'string' && (WORLD_ORDER as readonly string[]).includes(value);
}

/** Sort rank for a world, used to order the catalogue. */
export function worldRank(id: WorldId): number {
  return WORLD_ORDER.indexOf(id);
}
