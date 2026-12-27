// Daily map events (data/events.json): each game day after the first, one
// rises near one of the players' villages: captives held in a camp, a hard
// ruin, a shipyard on a river bank for the group to build a boat at, a
// cultists' ritual, or (rarely, each once a run) a trading place to raise:
// a mountain city, a forest fortress or a great mountain mine.
import type { GameData, TerrainId } from '../data/index.js';
import type { CampReward } from '../db/camps.js';
import { hexDistance, hexKey, neighbors, ring, type Hex } from './hex.js';
import { edgeKey, riverWater } from './land.js';
import { frontOf, type Front } from './mapgen.js';
import { mapResources, type Resources } from './resources.js';
import { createRng } from './rng.js';
import { guardiansFor, type PlacedSite } from './sites.js';
import { composeWave, type Composition } from './waves.js';

export type MapEventPlan =
  | { kind: 'captives'; cell: Hex; front: Front; guards: Composition; reward: CampReward }
  | { kind: 'ruin'; cell: Hex; site: PlacedSite }
  | { kind: 'shipyard'; cell: Hex; edge: { a: Hex; b: Hex }; front: Front; raiders: Composition }
  | { kind: 'ritual'; cell: Hex; front: Front; guards: Composition }
  | { kind: TradingPlace; cell: Hex; front: Front; raiders: Composition };

// The trading places (events.json): paid for and defended like a
// shipyard; built, each trades its goods for grain brought by caravan.
export const TRADING_PLACES = ['mountain_city', 'forest_fortress', 'mountain_mine'] as const;
export type TradingPlace = (typeof TRADING_PLACES)[number];

export function isTradingPlace(kind: string): kind is TradingPlace {
  return (TRADING_PLACES as readonly string[]).includes(kind);
}

// The land a trading place's hex becomes while it stands (null: it stays
// as it was), and what it turns back into when lost.
export const PLACE_LAND: Record<TradingPlace, { land: TerrainId | null; lost: TerrainId | null }> = {
  mountain_city: { land: 'mountain_city', lost: 'mountain' },
  forest_fortress: { land: null, lost: null },
  mountain_mine: { land: 'mountain_mine', lost: 'mountain' },
};

// What each project is called in a sentence ("The boat is already paid for").
export const PROJECT_NAMES: Record<'boat' | TradingPlace, string> = {
  boat: 'The boat',
  mountain_city: 'The mountain city',
  forest_fortress: 'The forest fortress',
  mountain_mine: 'The great mountain mine',
};

// What a built trading place gives for each grain a caravan brings.
export function tradeOf(data: GameData, kind: string): { resource: 'wood' | 'stone' | 'grain' | 'iron'; perGrain: number } | null {
  return isTradingPlace(kind) ? data.events.kinds[kind].trade : null;
}

// The front an event at `cell` belongs to: the land it rose in, or the first
// active one.
export function eventFront(cell: Hex, activeFronts: readonly Front[]): Front {
  const own = frontOf(cell);
  return activeFronts.includes(own) ? own : activeFronts[0]!;
}

// An event's bounty on `day` of the run (events.json reward).
export function eventBounty(data: GameData, day: number): Resources {
  const grown = 1 + data.events.reward.growthPerDay * (Math.max(1, day) - 1);
  return mapResources((k) => Math.round(data.events.reward.resources[k] * grown));
}

// What the mountain cities standing (built) give every member: each its
// productionBonus more of every resource.
export function mountainCityBonuses(data: GameData, projects: readonly { kind: string; status: string }[]): Record<string, number> {
  const built = projects.filter((p) => p.kind === 'mountain_city' && p.status === 'done').length;
  return built ? { 'production.all': built * data.events.kinds.mountain_city.productionBonus } : {};
}

// A mountain city can rise on `cell`: a mountain a road could be cut into
// (terrain.json roadMoveCost), with open land beside it to come from.
export function mountainCitySpot(data: GameData, terrain: ReadonlyMap<string, TerrainId>, cell: Hex): boolean {
  const type = terrain.get(hexKey(cell));
  if (!type || data.terrain.terrain[type].roadMoveCost === undefined || data.terrain.terrain[type].moveCost !== null) return false;
  return neighbors(cell).some((n) => {
    const next = terrain.get(hexKey(n));
    return !!next && data.terrain.terrain[next].moveCost !== null && !data.terrain.terrain[next].edge;
  });
}

// The event of `day` (1: the first, a game day into the run), or null when
// there is nowhere to put it.
export function planMapEvent(
  data: GameData,
  input: {
    terrain: ReadonlyMap<string, TerrainId>;
    radius: number;
    // The players' villages (by id), the hexes taken and the sites standing.
    villages: readonly Hex[];
    taken: ReadonlySet<string>;
    sites: readonly Hex[];
    // River edges, and the shipyards there already are (with the river
    // edge each stands on).
    rivers: readonly { a: Hex; b: Hex }[];
    shipyards: readonly { cell: Hex; edge: { a: Hex; b: Hex } }[];
    activeFronts: readonly Front[];
    seed: number;
    day: number;
    players: number;
    // Events of events.json oncePerRun that have already risen this run.
    risen?: readonly string[];
  },
): MapEventPlan | null {
  const rules = data.events;
  const rng = createRng((input.seed ^ Math.imul(input.day + 1, 0x632be5ab)) >>> 0);
  if (input.villages.length === 0) return null;
  const { captives, ritual, shipyard, ruin } = rules.kinds;
  // By weight, but not one that rises once a run and has risen.
  const gone = new Set((input.risen ?? []).filter((k) => rules.oncePerRun.includes(k)));
  const kinds = (['captives', 'ruin', 'shipyard', 'ritual', ...TRADING_PLACES] as const).filter((k) => !gone.has(k));
  const weights = kinds.map((k) => rules.kinds[k].weight);
  let pick = rng() * weights.reduce((a, b) => a + b, 0);
  let kind: MapEventPlan['kind'] = kinds[kinds.length - 1]!;
  for (const [i, k] of kinds.entries()) {
    if (pick < weights[i]!) {
      kind = k;
      break;
    }
    pick -= weights[i]!;
  }
  // Each bank hex's river edges, in edge-key order.
  const banks = new Map<string, { a: Hex; b: Hex }[]>();
  for (const e of [...input.rivers].sort((x, y) => (edgeKey(x.a, x.b) < edgeKey(y.a, y.b) ? -1 : 1))) {
    for (const end of [e.a, e.b]) banks.set(hexKey(end), [...(banks.get(hexKey(end)) ?? []), e]);
  }
  // A river (and the lakes it reaches) holds one shipyard, building or done.
  const sailed = new Set<string>();
  if (kind === 'shipyard') {
    for (const s of input.shipyards) for (const k of riverWater(input.rivers, s.edge, input.terrain).keys()) sailed.add(k);
  }
  const center = input.villages[Math.floor(rng() * input.villages.length)]!;
  const usable: { cell: Hex; type: TerrainId }[] = [];
  for (let d = rules.range.min; d <= rules.range.max; d++) {
    for (const cell of ring(center, d)) {
      const type = input.terrain.get(hexKey(cell));
      if (!type || input.taken.has(hexKey(cell))) continue;
      // A mountain city or mine rises in a mountain beside open land, a
      // forest fortress in a forest; apart from other projects.
      if (kind === 'mountain_city' || kind === 'mountain_mine' || kind === 'forest_fortress') {
        const fits = kind === 'forest_fortress' ? rules.kinds.forest_fortress.terrain.includes(type) : mountainCitySpot(data, input.terrain, cell);
        if (!fits || input.shipyards.some((s) => hexDistance(s.cell, cell) < 2)) continue;
        usable.push({ cell, type });
        continue;
      }
      if (type === 'holy_city' || data.terrain.terrain[type].moveCost === null) continue;
      if (kind === 'ruin' && !Object.values(data.sites.kinds).some((k) => k.terrain.includes(type))) continue;
      if (kind === 'ruin' && input.sites.some((s) => hexDistance(s, cell) < 2)) continue;
      if (kind === 'shipyard' && (!banks.has(hexKey(cell)) || sailed.has(hexKey(cell)) || input.shipyards.some((s) => hexDistance(s.cell, cell) < 2))) continue;
      usable.push({ cell, type });
    }
  }
  if (usable.length === 0) return null;
  const { cell, type } = usable[Math.floor(rng() * usable.length)]!;
  const grown = 1 + captives.growthPerDay * (input.day - 1);
  const front = eventFront(cell, input.activeFronts);
  if (kind === 'shipyard') {
    const raiders = composeWave(data, front, input.day, Math.round(shipyard.raiders * grown), (input.seed ^ input.day ^ 0x5a17) >>> 0, input.players);
    return { kind, cell, edge: banks.get(hexKey(cell))![0]!, front, raiders };
  }
  if (kind === 'mountain_city' || kind === 'forest_fortress' || kind === 'mountain_mine') {
    const place = rules.kinds[kind];
    const raiderFront = (input.activeFronts as readonly string[]).includes(place.raiderFront) ? (place.raiderFront as Front) : front;
    const raiders = composeWave(data, raiderFront, input.day, Math.round(place.raiders * grown), (input.seed ^ input.day ^ 0x3c17) >>> 0, input.players);
    return { kind, cell, front: raiderFront, raiders };
  }
  if (kind === 'ritual') {
    const guards = composeWave(data, front, input.day, Math.round(ritual.guards * grown), (input.seed ^ input.day ^ 0xc017) >>> 0, input.players);
    return { kind, cell, front, guards };
  }
  if (kind === 'captives') {
    const guards = composeWave(data, front, input.day, Math.round(captives.guards * grown), (input.seed ^ input.day) >>> 0, input.players);
    const reward: CampReward =
      rng() < captives.unitsChance
        ? { units: { [captives.units[Math.floor(rng() * captives.units.length)]!]: captives.count + Math.floor(captives.countPerDay * (input.day - 1)) } }
        : { resources: mapResources((k) => Math.round(captives.resources[k] * grown)) };
    return { kind, cell, front, guards, reward };
  }
  const fitting = Object.entries(data.sites.kinds)
    .filter(([, k]) => k.terrain.includes(type))
    .map(([id]) => id);
  const siteKind = fitting[Math.floor(rng() * fitting.length)]!;
  const guardians: Composition = {};
  for (const [unit, n] of Object.entries(guardiansFor(data, cell, input.radius, (input.seed ^ Math.imul(input.day, 0x9e37)) >>> 0))) {
    guardians[unit] = Math.round(n * ruin.guardianFactor);
  }
  return { kind, cell, site: { kind: siteKind, q: cell.q, r: cell.r, guardians } };
}
