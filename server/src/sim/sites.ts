// Ancient sites and lore scrolls (PLAN.md §8): where sites lie, who guards
// them, what exploring one finds, and what the group's scrolls give.
// Numbers in data/sites.json and data/lore.json.
import type { GameData, TerrainId } from '../data/index.js';
import { hex, hexDistance, hexKey, ring, type Hex } from './hex.js';
import { mapResources, type Resources } from './resources.js';
import { createRng } from './rng.js';
import { composeWave } from './waves.js';
import { commonItems } from './heroes.js';

export interface PlacedSite {
  readonly kind: string;
  readonly q: number;
  readonly r: number;
  readonly guardians: Record<string, number>;
}

// What a search found; `ember`: a Svarog's Ember besides. (Searches before
// the Ember became an extra could find one instead: type 'ember'.)
export type Find = (
  | { readonly type: 'resources'; readonly resources: Resources }
  | { readonly type: 'gear'; readonly item: string }
  | { readonly type: 'ember' }
  | { readonly type: 'scroll'; readonly scroll: string }
) & { readonly ember?: true };

// Whether a find brought a Svarog's Ember.
export function withEmber(find: Find): boolean {
  return find.type === 'ember' || find.ember === true;
}

function shuffled<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// How far out a hex is, from the Holy City (0) to the edge (1).
export function distanceShare(cell: Hex, radius: number): number {
  return radius > 0 ? Math.min(1, hexDistance(cell, hex(0, 0)) / radius) : 0;
}

export function guardiansFor(data: GameData, cell: Hex, radius: number, seed: number): Record<string, number> {
  const g = data.sites.guardians;
  const size = Math.round(g.baseUnits * (1 + g.distanceGrowth * distanceShare(cell, radius)));
  return composeWave(data, 'north', g.waveIndex, size, seed);
}

// Sites for a new world: mostly in the borderlands, a few mid-map, apart
// from each other and from where players start.
export function placeSites(
  data: GameData,
  input: { terrain: ReadonlyMap<string, TerrainId>; radius: number; startSites: readonly Hex[]; seed: number; players: number },
): PlacedSite[] {
  const p = data.sites.placement;
  const rng = createRng((input.seed ^ 0x51e5) >>> 0);
  const count = Math.max(p.min, p.perPlayer * input.players);
  const midCount = Math.round(count * p.midShare);
  const kinds = Object.entries(data.sites.kinds);
  const usable = [...input.terrain.entries()]
    .map(([key, type]) => {
      const [q, r] = key.split(',').map(Number);
      return { cell: hex(q!, r!), type };
    })
    .filter(({ cell, type }) => {
      if (type === 'holy_city' || data.terrain.terrain[type].moveCost === null) return false;
      if (!kinds.some(([, k]) => k.terrain.includes(type))) return false;
      return input.startSites.every((s) => hexDistance(s, cell) >= p.keepAway);
    })
    .sort((a, b) => a.cell.q - b.cell.q || a.cell.r - b.cell.r);
  const border = usable.filter(({ cell }) => hexDistance(cell, hex(0, 0)) >= input.radius - p.borderBand);
  const mid = usable.filter(({ cell }) => {
    const share = distanceShare(cell, input.radius);
    return share >= p.midRange[0] && share <= p.midRange[1];
  });
  const placed: PlacedSite[] = [];
  const take = (pool: typeof usable, n: number) => {
    let taken = 0;
    for (const { cell, type } of shuffled(pool, rng)) {
      if (taken >= n) break;
      if (placed.some((s) => hexDistance(hex(s.q, s.r), cell) < p.spacing)) continue;
      const fitting = kinds.filter(([, k]) => k.terrain.includes(type)).map(([id]) => id);
      const kind = fitting[Math.floor(rng() * fitting.length)]!;
      const watched = rng() < data.sites.kinds[kind]!.guardianChance;
      placed.push({ kind, q: cell.q, r: cell.r, guardians: watched ? guardiansFor(data, cell, input.radius, (input.seed ^ (placed.length * 0x9e37)) >>> 0) : {} });
      taken++;
    }
  };
  take(mid, midCount);
  take(border, count - midCount);
  return placed;
}

// What exploring a site turns up, seeded by the site: resources (more the
// further out), a piece of gear, or a scroll the group lacks; and besides,
// perhaps a Svarog's Ember (the kind's emberChance, shared by the players).
export function rollFind(
  data: GameData,
  input: {
    kind: string;
    seed: number;
    siteId: number;
    distance: number;
    foundScrolls: ReadonlySet<string>;
    ownedGear: ReadonlySet<string>;
    // A hard ruin's resources are worth this many times as much.
    lootFactor?: number;
    // Players in the world: the Ember's chance is split among them.
    players?: number;
  },
): Find {
  const rng = createRng((input.seed ^ Math.imul(input.siteId + 1, 0x2c1b3c6d) ^ 0xf1d) >>> 0);
  const weights = data.sites.kinds[input.kind]!.finds;
  const scrolls = Object.keys(data.lore.scrolls).filter((s) => !input.foundScrolls.has(s)).sort();
  const gear = commonItems(data).filter((i) => !input.ownedGear.has(i)).sort();
  const options = (['resources', 'gear', 'scroll'] as const).filter(
    (type) => weights[type] > 0 && (type !== 'scroll' || scrolls.length) && (type !== 'gear' || gear.length),
  );
  const total = options.reduce((sum, type) => sum + weights[type], 0);
  let roll = rng() * total;
  const type = options.find((t) => (roll -= weights[t]) < 0) ?? 'resources';
  let find: Find;
  if (type === 'gear') find = { type, item: gear[Math.floor(rng() * gear.length)]! };
  else if (type === 'scroll') find = { type, scroll: scrolls[Math.floor(rng() * scrolls.length)]! };
  else find = { type: 'resources', resources: mapResources((kind) => Math.round(data.sites.loot[kind] * (1 + input.distance) * (input.lootFactor ?? 1))) };
  const ember = rng() < data.sites.kinds[input.kind]!.emberChance / Math.max(1, input.players ?? 1);
  return ember ? { ...find, ember: true } : find;
}

// What the group's scrolls add to every player's bonuses.
export function loreBonuses(data: GameData, scrolls: Iterable<string>): Record<string, number> {
  const bonuses: Record<string, number> = {};
  for (const scroll of scrolls) {
    for (const [key, value] of Object.entries(data.lore.scrolls[scroll]?.effects ?? {})) bonuses[key] = (bonuses[key] ?? 0) + value;
  }
  return bonuses;
}

export function siteKey(site: { q: number; r: number }): string {
  return hexKey(hex(site.q, site.r));
}

// How far from `center` scouts may search: to the map's farthest edge.
export function ruinSearchReach(center: Hex, radius: number): number {
  return radius + hexDistance(center, hex(0, 0));
}

// Real-time ms scouts searching from `center` are away: searchHours, and
// hoursPerHex there and back for each hex to the ruin they find (finding
// nothing, they comb the land out to the map's edge).
export function ruinSearchMs(data: GameData, center: Hex, radius: number, found: Hex | null, worldSpeed: number): number {
  const rules = data.scouting.ruinSearch;
  const distance = found ? hexDistance(center, found) : ruinSearchReach(center, radius);
  return Math.round(((rules.searchHours + 2 * rules.hoursPerHex * distance) * 3_600_000) / worldSpeed);
}

// What scouts searching around `center` turn up, seeded by the search: a
// forgotten ruin on the nearest free ground (ring by ring, out to the map's
// edge) that suits a kind of site, at least `spacing` from the unexplored
// sites (`sites`). Null when the roll fails or there is no such ground.
export function searchRuin(
  data: GameData,
  input: {
    terrain: ReadonlyMap<string, TerrainId>;
    radius: number;
    center: Hex;
    taken: ReadonlySet<string>;
    sites: readonly Hex[];
    scouts: number;
    seed: number;
  },
): PlacedSite | null {
  const rules = data.scouting.ruinSearch;
  const rng = createRng((input.seed ^ 0x7417) >>> 0);
  if (rng() >= Math.min(rules.maxChance, rules.chancePerScout * input.scouts)) return null;
  const kinds = Object.entries(data.sites.kinds);
  const usable: { cell: Hex; type: TerrainId }[] = [];
  const reach = ruinSearchReach(input.center, input.radius);
  for (let d = 1; d <= reach && !usable.length; d++) {
    for (const cell of ring(input.center, d)) {
      const type = input.terrain.get(hexKey(cell));
      if (!type || type === 'holy_city' || data.terrain.terrain[type].moveCost === null || input.taken.has(hexKey(cell))) continue;
      if (!kinds.some(([, k]) => k.terrain.includes(type))) continue;
      if (input.sites.some((s) => hexDistance(s, cell) < rules.spacing)) continue;
      usable.push({ cell, type });
    }
  }
  if (!usable.length) return null;
  const { cell, type } = usable[Math.floor(rng() * usable.length)]!;
  const fitting = kinds.filter(([, k]) => k.terrain.includes(type)).map(([id]) => id);
  const kind = fitting[Math.floor(rng() * fitting.length)]!;
  const watched = rng() < data.sites.kinds[kind]!.guardianChance;
  return { kind, q: cell.q, r: cell.r, guardians: watched ? guardiansFor(data, cell, input.radius, (input.seed ^ 0x9e37) >>> 0) : {} };
}

// Real-time ms an army of `units` takes to search a site of `kind`: the
// more of them, the faster (sites.json search).
export function searchMs(data: GameData, kind: string, units: Readonly<Record<string, number>>, worldSpeed: number): number {
  const count = Object.values(units).reduce((sum, n) => sum + Math.max(0, n), 0);
  const share = Math.max(data.sites.search.minShare, 1 / (1 + data.sites.search.perUnit * Math.max(0, count - 1)));
  // Without scouts to read the ground it takes the longer.
  const slow = scoutsIn(data, units) > 0 ? 1 : data.sites.search.noScoutsFactor;
  return (data.sites.kinds[kind]!.exploreHours * 3_600_000 * share * slow) / worldSpeed;
}

// How many scouts (of any kind) are among `units`.
export function scoutsIn(data: GameData, units: Readonly<Record<string, number>>): number {
  return Object.entries(units).reduce((sum, [unit, n]) => sum + (data.units.units[unit]?.family === 'scout' ? Math.max(0, n) : 0), 0);
}

// What scouts along on a search find besides the site's find: a share of
// its loot, more with every scout (sites.json search.scoutLoot).
export function scoutLoot(data: GameData, scouts: number, distance: number, lootFactor = 1): Resources {
  const share = Math.min(data.sites.search.scoutLoot.max, data.sites.search.scoutLoot.perScout * scouts);
  return mapResources((kind) => Math.round(data.sites.loot[kind] * (1 + distance) * lootFactor * share));
}
