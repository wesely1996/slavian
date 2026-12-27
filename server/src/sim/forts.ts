// Forts as strongholds (forts.json): the Keep in four tiers (Camp, Fort,
// Fortress, Castle), the inner buildings (Militia Garrison, Shooting Range,
// Granary, Blacksmith, Caravan Yard) and up to three wall rings with their
// towers, one more for each tier after the Camp, all built one level at a
// time and paid from the village that built the fort, no higher than the
// tier allows; the Keep's zone of influence; the grain its Granary keeps and
// what it eats.
import { FORT_INNER, type GameData } from '../data/index.js';
import { hexDistance, type Hex } from './hex.js';
import { mapResources, type Resources } from './resources.js';
import { wallIntegrity } from './walls.js';

// What a level of a fort building costs and takes.
export interface FortBuildingDef {
  readonly name: string;
  readonly cost: Resources;
  readonly costGrowth: number;
  readonly buildSeconds: number;
  readonly timeGrowth: number;
  readonly maxLevel: number;
}

// What stands on a fort's plot: `keep`, the inner buildings (FORT_INNER),
// `w0`-`w2` (the walls, inner to outer) and `t<ring>-<slot>` (towers).
export interface FortPlot {
  readonly kind: string;
  readonly level: number;
}
export type FortPlots = Readonly<Record<string, FortPlot>>;

// A level queued in a fort (the first is rising).
export interface FortWork {
  readonly plot: string;
  readonly kind: string;
  readonly level: number;
  readonly completesAt: string;
}

// What a fort starts with once built: a Camp (the Keep at level 1) and the
// Granary at level 1.
export function startingPlots(): FortPlots {
  return { keep: { kind: 'keep', level: 1 }, granary: { kind: 'granary', level: 1 } };
}

export function levelOf(plots: FortPlots, plot: string): number {
  return plots[plot]?.level ?? 0;
}

const WALL = /^w([0-2])$/;
const TOWER = /^t([0-2])-(\d+)$/;

// The ring a wall or tower plot belongs to (0 inner, 2 outer), or null.
export function ringOf(plot: string): number | null {
  const m = WALL.exec(plot) ?? TOWER.exec(plot);
  return m ? Number(m[1]) : null;
}

const INNER = new Set<string>(FORT_INNER);

// Every plot of a fort, in order: the Keep, the inner buildings, then each
// ring's wall and its tower slots.
export function fortPlotIds(data: GameData): string[] {
  const out = ['keep', ...FORT_INNER];
  data.forts.rings.forEach((ring, i) => {
    out.push(`w${i}`);
    for (let s = 0; s < ring.slots; s++) out.push(`t${i}-${s}`);
  });
  return out;
}

// The building a plot holds or would hold: its cost and times as a
// BuildingDef, its ring's share of the village's for walls and towers.
export function fortBuildingDef(data: GameData, plot: string, kind: string): FortBuildingDef | null {
  if (plot === 'keep' || INNER.has(plot)) {
    if (kind !== plot) return null;
    return data.forts.buildings[plot as 'keep' | (typeof FORT_INNER)[number]];
  }
  const ring = ringOf(plot);
  if (ring === null) return null;
  const isWall = WALL.test(plot);
  const def = data.buildings.buildings[kind];
  if (!def || def.kind !== (isWall ? 'wall' : 'tower')) return null;
  if (!isWall && !(kind in data.walls.towers)) return null;
  const factor = data.forts.rings[ring]!.costFactor;
  return {
    name: def.name,
    cost: mapResources((k) => Math.round(def.cost[k] * factor)),
    costGrowth: def.costGrowth,
    buildSeconds: def.buildSeconds,
    timeGrowth: def.timeGrowth,
    maxLevel: isWall ? data.forts.wallMaxLevel : data.forts.towerMaxLevel,
  };
}

export function fortLevelCost(def: FortBuildingDef, level: number): Resources {
  const factor = def.costGrowth ** (level - 1);
  return mapResources((kind) => Math.round(def.cost[kind] * factor));
}

// Real-time milliseconds.
export function fortBuildMs(def: FortBuildingDef, level: number, worldSpeed: number): number {
  return Math.round((def.buildSeconds * def.timeGrowth ** (level - 1) * 1000) / worldSpeed);
}

// The fort's plots as they will stand once its queue is done.
export function plannedPlots(plots: FortPlots, queue: readonly FortWork[]): FortPlots {
  const out: Record<string, FortPlot> = { ...plots };
  for (const w of queue) out[w.plot] = { kind: w.kind, level: w.level };
  return out;
}

// Why `kind` can't rise a level on `plot` (null: it can), after what is
// queued (forts.json queueSlots).
export function fortBuildProblem(data: GameData, standing: FortPlots, queue: readonly FortWork[], plot: string, kind: string): string | null {
  if (queue.length >= data.forts.queueSlots) return `The fort's builders have ${data.forts.queueSlots} levels queued already`;
  const plots = plannedPlots(standing, queue);
  const def = fortBuildingDef(data, plot, kind);
  if (!def) return 'That cannot be built there';
  const now = plots[plot];
  if (now && now.kind !== kind) return 'Something else stands there';
  const level = (now?.level ?? 0) + 1;
  if (level > def.maxLevel) return 'It is at its highest level';
  const ring = ringOf(plot);
  if (ring !== null) {
    const rule = data.forts.rings[ring]!;
    if (levelOf(plots, 'keep') < rule.keepLevel) return `The ${rule.name.toLowerCase()} needs a ${data.forts.tiers[rule.keepLevel - 1]?.name ?? 'higher tier'}: raise the Keep`;
    if (!WALL.test(plot)) {
      const wall = levelOf(plots, `w${ring}`);
      if (wall === 0) return 'Build the wall first';
      if (level > wall) return 'A tower cannot rise above its wall';
      const slot = Number(TOWER.exec(plot)![2]);
      if (slot >= rule.slots) return 'That cannot be built there';
    }
  }
  // The tier caps every building but the Keep.
  if (plot !== 'keep') {
    const tier = fortTier(data, plots);
    if (level > tier.buildingCap) return `A ${tier.name} lets its buildings rise to level ${tier.buildingCap}: raise the Keep`;
  }
  return null;
}

// The fort's tier (forts.json tiers), by its Keep: Camp, Fort, Fortress, Castle.
export function fortTier(data: GameData, plots: FortPlots): { readonly name: string; readonly buildingCap: number } {
  const tiers = data.forts.tiers;
  return tiers[Math.min(tiers.length, Math.max(1, levelOf(plots, 'keep'))) - 1]!;
}

// What the fort's inner buildings give at the fort only (forts.json
// effectsPerLevel): its battles' fighters, the caravans bringing its grain.
export function fortBonuses(data: GameData, plots: FortPlots): Record<string, number> {
  const out: Record<string, number> = {};
  for (const plot of FORT_INNER) {
    const level = levelOf(plots, plot);
    if (level === 0) continue;
    for (const [key, value] of Object.entries(data.forts.buildings[plot].effectsPerLevel)) out[key] = (out[key] ?? 0) + value * level;
  }
  return out;
}

// How far the Keep's zone of influence reaches.
export function zoneRadius(data: GameData, plots: FortPlots): number {
  const keep = levelOf(plots, 'keep');
  if (keep === 0) return 0;
  return data.forts.zone.base + Math.floor((keep - 1) / data.forts.zone.every);
}

export interface ZoneFort {
  readonly kind: string;
  readonly status: string;
  readonly villageId: number | null;
  readonly q: number;
  readonly r: number;
  readonly plots: FortPlots;
}

// Whether `cell` lies in the zone of a standing fort built by `villageId`.
export function inFortZone(data: GameData, forts: readonly ZoneFort[], villageId: number, cell: Hex): boolean {
  return forts.some(
    (f) => f.kind === 'fort' && f.status === 'standing' && f.villageId === villageId && hexDistance(cell, { q: f.q, r: f.r }) <= zoneRadius(data, f.plots),
  );
}

// The grain a fort keeps at most, by its Granary.
export function grainCapacity(data: GameData, fort: { readonly plots?: FortPlots | undefined }): number {
  return data.forts.granary.grainBase + data.forts.granary.grainPerLevel * levelOf(fort.plots ?? {}, 'granary');
}

// The grain a standing fort eats a game hour (its defenders' too).
export function fortUpkeep(data: GameData, plots: FortPlots, defenders: Readonly<Record<string, number>> = {}): number {
  const men = Object.values(defenders).reduce((a, b) => a + b, 0);
  return data.forts.upkeep.grainPerHour + data.forts.upkeep.perKeepLevel * levelOf(plots, 'keep') + data.forts.upkeep.perDefender * men;
}

// The defenders the Militia Garrison keeps at its level: perLevel x level
// x growth^(level - 1) of each kind, rounded.
export function defendersWanted(data: GameData, plots: FortPlots): Record<string, number> {
  const level = levelOf(plots, 'garrison');
  const out: Record<string, number> = {};
  if (level <= 0) return out;
  const scale = level * data.forts.garrison.growth ** (level - 1);
  for (const [unit, n] of Object.entries(data.forts.garrison.perLevel)) {
    const count = Math.round(n * scale);
    if (count > 0) out[unit] = count;
  }
  return out;
}

// How many fallen defenders come back every musterHours: musterShare of
// the full garrison, at least one.
export function musterSize(data: GameData, plots: FortPlots): number {
  const total = Object.values(defendersWanted(data, plots)).reduce((a, b) => a + b, 0);
  return Math.max(1, Math.round(total * data.forts.garrison.musterShare));
}

// A ring's walls to batter down: a village wall's of its level (with its
// gate towers) times wallIntegrityGrowth^(level - 1).
export function ringIntegrity(data: GameData, plots: FortPlots, ring: number): number {
  const level = levelOf(plots, `w${ring}`);
  if (level <= 0) return 0;
  return Math.round(wallIntegrity(data, ringPlots(plots, ring)) * data.forts.wallIntegrityGrowth ** (level - 1));
}

// `count` fallen defenders come back, one at a time, each the kind most
// short of what the Garrison keeps (in perLevel's order on a tie).
export function musterDefenders(data: GameData, plots: FortPlots, defenders: Readonly<Record<string, number>>, count: number): Record<string, number> {
  const wanted = defendersWanted(data, plots);
  const out: Record<string, number> = {};
  for (const [unit, n] of Object.entries(defenders)) if (n > 0 && (wanted[unit] ?? 0) > 0) out[unit] = Math.min(n, wanted[unit]!);
  for (let i = 0; i < count; i++) {
    let best: string | null = null;
    let short = 0;
    for (const unit of Object.keys(data.forts.garrison.perLevel)) {
      const gap = (wanted[unit] ?? 0) - (out[unit] ?? 0);
      if (gap > short) {
        best = unit;
        short = gap;
      }
    }
    if (!best) break;
    out[best] = (out[best] ?? 0) + 1;
  }
  return out;
}

// The village-style plots of a fort's wall ring (sim/walls.ts): its wall
// on "w" and its towers on "t0"...
export function ringPlots(plots: FortPlots, ring: number): Record<string, { building: string; level: number }> {
  const out: Record<string, { building: string; level: number }> = {};
  const wall = plots[`w${ring}`];
  if (wall) out.w = { building: 'wall', level: wall.level };
  for (const [id, p] of Object.entries(plots)) {
    const m = TOWER.exec(id);
    if (m && Number(m[1]) === ring) out[`t${m[2]}`] = { building: p.kind, level: p.level };
  }
  return out;
}

// The rings a horde meets, outer to inner: those with walls built.
export function standingRings(plots: FortPlots): number[] {
  return [2, 1, 0].filter((ring) => levelOf(plots, `w${ring}`) > 0);
}
