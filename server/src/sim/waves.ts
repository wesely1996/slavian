// Enemy waves (PLAN.md §7.2–7.3). Everything is derived from the world seed
// and the wave index, so a wave is the same whenever it is (re)computed.
//
// A wave is planned ahead (front, spawn time, composition, threat level).
// When it spawns it picks a hex in its front's spawn zone and marches to its
// target: the cheapest by road, fear and faction (routeFrom; the Holy City
// is always one). What it does there is the horde AI (horde.ts).
import { edgeKey, fastestRoad, hordeCanCross, roadFactor, roadLevel, type Land } from './land.js';
import { wallBreakHours } from './edgeWalls.js';
import { crossedInTime, hordeIceRisk, hordeParties, iceSteps } from './ice.js';
import { frontWeight, seasonAt } from './seasons.js';
import type { GameData, Season, Stance, TerrainId } from '../data/index.js';
import { enemyUnitDef, waveStance } from './battle.js';
import { findPath, hex, hexDistance, hexKey, neighbors, type Hex } from './hex.js';
import { frontOf, type Front } from './mapgen.js';
import { createRng } from './rng.js';

const MS_PER_HOUR = 3_600_000;
// Spawn hexes tried, in seeded random order, before giving up.
const MAX_SPAWN_CANDIDATES = 12;

export type Composition = Record<string, number>;

export interface PlannedWave {
  readonly index: number;
  readonly front: Front;
  readonly spawnAt: Date;
  readonly composition: Composition;
  readonly threat: string;
  readonly stance: Stance;
  // The dark gods' blessings it carries (difficulty.json hordeBlessings).
  readonly blessings?: readonly string[];
}

export interface PathStep {
  readonly q: number;
  readonly r: number;
  // Milliseconds after departure at which the wave enters this hex.
  readonly atMs: number;
}

export interface March {
  readonly spawn: Hex;
  readonly targetVillageId: number | null;
  readonly path: readonly PathStep[];
  readonly arrivesAt: Date;
}

export interface WaveContext {
  readonly seed: number;
  readonly activeFronts: readonly Front[];
  readonly playerCount: number;
  readonly startedAt: Date;
  readonly worldSpeed: number;
  // The world's clock (sim/seasons.ts Calendar).
  readonly clockUtcOffset?: number | null;
  // Difficulty and group power (difficulty.ts): base size × this.
  readonly sizeFactor?: number;
  // Stages of the Kalinov Bridge standing: each turns the pressure clock back.
  readonly bridgeStages?: number;
  // The fronts of the hordes already setting out at the previous wave's
  // hour (it among them): a volley not yet full takes one more.
  readonly alongside?: readonly Front[];
  // The title's share of the usual gap between volleys (difficulty.json spawnGap).
  readonly spawnGap?: number;
}

export function rngFor(seed: number, index: number, salt: number): () => number {
  return createRng((seed ^ Math.imul(index + 1, 0x9e3779b1) ^ salt) >>> 0);
}

// Fronts that send waves in this world, in rotation order.
export function waveFronts(data: GameData, activeFronts: readonly Front[]): Front[] {
  const fronts = data.waves.enabledFronts.filter((front) => activeFronts.includes(front));
  if (fronts.length === 0) throw new Error('No enabled front is active in this world');
  return fronts;
}

// Horde pressure (waves.json pressure): game days since the first horde
// was due at `at`, less pushDaysPerStage for every bridge stage standing.
export function pressureDays(data: GameData, ctx: WaveContext, at: Date): number {
  const hours = ((at.getTime() - ctx.startedAt.getTime()) * ctx.worldSpeed) / MS_PER_HOUR - data.waves.graceHours;
  return Math.max(0, hours / 24 - data.waves.pressure.pushDaysPerStage * (ctx.bridgeStages ?? 0));
}

// How many hordes set out together `days` into the pressure, and the share
// of the usual gap between volleys: it shrinks through each phase, from
// whole to hordes / the next phase's hordes, so when the next phase comes
// as many set out in a day as just before it. The last phase keeps the
// whole gap.
export function pressureAt(data: GameData, days: number): { hordes: number; gap: number } {
  const phases = data.waves.pressure.phases;
  let i = 0;
  while (i + 1 < phases.length && days >= phases[i + 1]!.fromDay) i++;
  const phase = phases[i]!;
  const next = phases[i + 1];
  if (!next) return { hordes: phase.hordes, gap: 1 };
  const progress = Math.min(1, Math.max(0, (days - phase.fromDay) / (next.fromDay - phase.fromDay)));
  return { hordes: phase.hordes, gap: 1 - (1 - phase.hordes / next.hordes) * progress };
}

// When wave `index` sets out: the first after the grace; then with the
// previous one while its volley is not full, else the usual gap after it,
// shrunk by the pressure.
export function spawnTime(
  data: GameData,
  ctx: WaveContext,
  index: number,
  previousSpawnAt: Date | null,
): Date {
  const { graceHours, intervalHours } = data.waves;
  if (index === 0 || !previousSpawnAt) return new Date(ctx.startedAt.getTime() + (graceHours * MS_PER_HOUR) / ctx.worldSpeed);
  const { hordes, gap } = pressureAt(data, pressureDays(data, ctx, previousSpawnAt));
  if ((ctx.alongside?.length ?? 1) < hordes) return previousSpawnAt;
  const [min, max] = intervalHours;
  const hours = (min + (max - min) * rngFor(ctx.seed, index, 0x51)()) * gap * (ctx.spawnGap ?? 1);
  return new Date(previousSpawnAt.getTime() + (hours * MS_PER_HOUR) / ctx.worldSpeed);
}

// How far on the hordes setting out at `at` are, for their size and the
// troops they bring: one level for every usual gap since the first was
// due, as many as a horde would have had when one set out a day (not
// raised by more hordes setting out together).
export function waveLevel(data: GameData, ctx: Pick<WaveContext, 'startedAt' | 'worldSpeed'>, at: Date): number {
  const [min, max] = data.waves.intervalHours;
  const hours = ((at.getTime() - ctx.startedAt.getTime()) * ctx.worldSpeed) / MS_PER_HOUR - data.waves.graceHours;
  return Math.max(0, Math.round(hours / ((min + max) / 2)));
}

export function waveSize(data: GameData, index: number, playerCount: number): number {
  const { baseUnits, growthPerWave, perExtraPlayer } = data.waves;
  const players = 1 + perExtraPlayer * Math.max(0, playerCount - 1);
  return Math.max(1, Math.round(baseUnits * growthPerWave ** index * players));
}

// Splits the wave size between the front's units by weight. Whole units by
// weight first; the remainder is drawn at random, weighted.
// The units a wave of `index` draws from, with their weights: a tier joins
// from tiers.minWave, and each tier unlocked after a unit's own halves (by
// tiers.fade) how common it is.
export function waveUnits(data: GameData, front: Front, index: number, playerCount = 1): [string, number][] {
  const tiers = data.enemies.tiers;
  const unlocked = tiers.minWave.filter((wave) => wave <= index).length;
  const out: [string, number][] = [];
  for (const [id, def] of Object.entries(data.enemies.fronts[front]!.units)) {
    const from = def.tier ? tiers.minWave[def.tier - 1]! : def.minWave;
    // Engines built on site (weight 0) never set out with a wave.
    if (def.weight <= 0 || from > index || (def.minPlayers ?? 1) > playerCount) continue;
    out.push([id, def.tier ? def.weight * tiers.fade ** (unlocked - def.tier) : def.weight]);
  }
  return out;
}

// `level`: the troops it draws from (waveUnits), when not its index.
export function composeWave(data: GameData, front: Front, index: number, size: number, seed: number, playerCount = 1, level = index): Composition {
  const units = waveUnits(data, front, level, playerCount);
  const totalWeight = units.reduce((sum, [, weight]) => sum + weight, 0);
  const composition: Composition = {};
  let assigned = 0;
  for (const [id, weight] of units) {
    const count = Math.floor((size * weight) / totalWeight);
    if (count > 0) composition[id] = count;
    assigned += count;
  }
  const rng = rngFor(seed, index, 0xc0);
  for (; assigned < size; assigned++) {
    let roll = rng() * totalWeight;
    const [id] = units.find(([, weight]) => (roll -= weight) < 0) ?? units.at(-1)!;
    composition[id] = (composition[id] ?? 0) + 1;
  }
  return composition;
}

// The band a hating horde sends out: `share` of each of its units (rounded
// down), or one of its most numerous if that is none; and what is left.
export function splitBand(composition: Composition, share: number): { band: Composition; rest: Composition } {
  const band: Composition = {};
  for (const [unit, n] of Object.entries(composition)) {
    const taken = Math.floor(n * share);
    if (taken > 0) band[unit] = taken;
  }
  const total = Object.values(composition).reduce((sum, n) => sum + n, 0);
  if (Object.keys(band).length === 0 && total >= 2) {
    const [most] = Object.entries(composition).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!;
    band[most] = 1;
  }
  const rest: Composition = {};
  for (const [unit, n] of Object.entries(composition)) if (n - (band[unit] ?? 0) > 0) rest[unit] = n - (band[unit] ?? 0);
  return { band, rest };
}

// How many whole hundreds of hatred a rise from `before` to `after` passes.
export function hatredCrossings(before: number, after: number): number {
  const whole = (x: number) => Math.floor(x + 1e-9);
  return Math.max(0, whole(after) - whole(before));
}

// The hex a horde on the march is in at `at` (the last it entered).
export function waveHexAt(wave: { spawnAt: Date; path: readonly PathStep[] | null }, at: Date): Hex | null {
  if (!wave.path?.length) return null;
  const elapsed = at.getTime() - wave.spawnAt.getTime();
  let step = wave.path[0]!;
  for (const s of wave.path) if (s.atMs <= elapsed) step = s;
  return hex(step.q, step.r);
}

export function threatOf(data: GameData, composition: Composition): string {
  const count = Object.values(composition).reduce((sum, n) => sum + n, 0);
  const level = data.waves.threatLevels.find((t) => t.maxUnits === null || count <= t.maxUnits);
  return (level ?? data.waves.threatLevels.at(-1)!).name;
}

// The front a horde setting out in `season` comes from: drawn by the
// season's weights (data/seasons.json fronts); were they all nothing, the
// fronts in turn.
export function pickFront(data: GameData, fronts: readonly Front[], season: Season, rng: () => number, index: number): Front {
  const weights = fronts.map((front) => frontWeight(data, season, front));
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return fronts[index % fronts.length]!;
  let roll = rng() * sum;
  for (const [i, front] of fronts.entries()) {
    roll -= weights[i]!;
    if (roll < 0 && weights[i]! > 0) return front;
  }
  return fronts[weights.findLastIndex((w) => w > 0)]!;
}

// `front`: from that front, whatever the season (Ritual Night's hordes);
// `at`: setting out then (Ritual Night). A horde joining a volley comes
// from a front not already in it, while there is one.
export function planWave(data: GameData, ctx: WaveContext, index: number, previousSpawnAt: Date | null, front?: Front, at?: Date): PlannedWave {
  const fronts = waveFronts(data, ctx.activeFronts);
  const spawnAt = at ?? spawnTime(data, ctx, index, previousSpawnAt);
  const { season } = seasonAt(data, { startedAt: ctx.startedAt, speed: ctx.worldSpeed, clockUtcOffset: ctx.clockUtcOffset ?? null }, spawnAt);
  const joining = previousSpawnAt !== null && spawnAt.getTime() === previousSpawnAt.getTime() ? (ctx.alongside ?? []) : [];
  const free = fronts.filter((f) => !joining.includes(f));
  front ??= pickFront(data, free.length > 0 ? free : fronts, season, rngFor(ctx.seed, index, 0x5e), index);
  const level = waveLevel(data, ctx, spawnAt);
  const size = Math.max(1, Math.round(waveSize(data, level, ctx.playerCount) * (ctx.sizeFactor ?? 1)));
  const composition = composeWave(data, front, index, size, ctx.seed, ctx.playerCount, level);
  return {
    index,
    front,
    spawnAt,
    composition,
    threat: threatOf(data, composition),
    stance: waveStance(data, front, ctx.seed, index),
  };
}

// The slowest unit sets the pace, in hexes per hour on plains.
export function marchSpeed(data: GameData, front: Front, composition: Composition): number {
  return Math.min(...Object.keys(composition).map((id) => enemyUnitDef(data, front, id)!.speed));
}

export interface Target {
  readonly id: number | null;
  readonly cell: Hex;
}

// How much cheaper (road cost) a horde counts a village, by id: its owner's
// notoriety (PvP worlds, sim/notoriety.ts).
export type Lure = ReadonlyMap<number, number>;

// A standing outpost a horde may go out of its way to plunder (horde.json
// outposts), at its level.
export interface OutpostSite {
  readonly cell: Hex;
  readonly level: number;
}

// The cheapest target from `from` for this horde: road cost (terrain plus
// fear along the way) plus fear at the target, plus extra for the Holy City
// (always a target, taken when it is cheaper than every village). Erratic
// factions jitter the costs of villages against each other. Steps are timed
// by terrain alone, from `startMs` (ms after spawn).
// With `outposts`, the horde then weighs going out of its way through them
// for their supplies (horde.json outposts): an outpost within `searchReach`
// hexes of its road is worth its level x `valuePerLevel` x the faction's
// greed (lootFactor), in road cost; it takes the one worth most above what
// the detour adds, if any is, and again from there, at most `maxDetours`
// times. Outposts on its road it takes anyway.
function routeOnce(
  data: GameData,
  input: RouteInput,
  ice: boolean,
): { targetVillageId: number | null; path: PathStep[]; arrivesMs: number } | null {
  const { terrain, fear } = input;
  const rules = data.horde;
  // Over a frozen lake (seasons.json ice): in parties, at a risk.
  const units = Object.values(input.composition).reduce((sum, n) => sum + n, 0);
  const iceRisk = ice ? hordeIceRisk(data, units) : 0;
  // Its pace: the slowest unit's, hexes an hour on plains.
  const pace = marchSpeed(data, input.front, input.composition);
  const moveCost = (to: Hex): number | null => {
    const type = terrain.get(hexKey(to));
    if (ice && type === 'lake') return data.seasons.ice.moveCost;
    // A lake not frozen it swims, slowly (field.json swim: hours a hex).
    if (type === 'lake') return data.field.swim.hours * pace;
    // (Never into a mountain city: hordes keep out of the mountains.)
    return type === undefined || data.terrain.terrain[type].hordesPass === false ? null : data.terrain.terrain[type].moveCost;
  };
  // Human hordes take the roads; the Monsters of the North keep off them.
  const roads = input.front !== 'north';
  // A wall in the way (data/field.json edgeWalls) is torn down: the hours
  // that takes, in road cost at the horde's pace.
  const wallCost = (from: Hex, to: Hex): number => {
    // (A wall on each bank: both torn down.)
    return wallBreakHours(data, terrain.walls?.get(edgeKey(from, to)) ?? []) * pace;
  };
  // A river with no bridge: it throws a temporary one across
  // (field.json bridge.temporary), the hours that takes in road cost too.
  const bridgeCost = (from: Hex, to: Hex): number => (terrain.blocked?.has(edgeKey(from, to)) ? data.field.bridge.temporary.hours * pace : 0);
  const stepCost = (from: Hex, to: Hex): number | null => {
    const cost = hordeCanCross(terrain, from, to) ? moveCost(to) : null;
    const walked = cost !== null && roads ? cost * roadFactor(data, roadLevel(terrain, from, to), !!terrain.damaged?.has(edgeKey(from, to))) : cost;
    return walked === null ? null : walked + wallCost(from, to) + bridgeCost(from, to);
  };
  const searchCost = (from: Hex, to: Hex): number | null => {
    const cost = stepCost(from, to);
    if (cost === null) return null;
    return cost + rules.fear.pathWeight * (fear?.get(hexKey(to)) ?? 0) + (ice && terrain.get(hexKey(to)) === 'lake' ? iceRisk : 0);
  };
  const erratic = data.enemies.fronts[input.front]!.personality.erratic;
  let best: { id: number | null; path: Hex[]; score: number } | null = null;
  let holy: { path: Hex[]; cost: number } | null = null;
  let cheapestVillage = Infinity;
  const minStep = roads ? fastestRoad(data) : 1;
  const costOf = (path: readonly Hex[]) => path.slice(1).reduce((sum, cell, i) => sum + searchCost(path[i]!, cell)!, 0);
  // The Holy City's road counts at its land's full cost: a good road to it
  // saves nothing, so a village as far away, roads or not, comes first.
  const bareCost = (from: Hex, to: Hex): number => {
    const step = searchCost(from, to)!;
    if (!roads) return step;
    const level = roadLevel(terrain, from, to);
    const factor = roadFactor(data, level, !!terrain.damaged?.has(edgeKey(from, to)));
    const walked = hordeCanCross(terrain, from, to) ? moveCost(to) : null;
    return walked === null || factor >= 1 ? step : step + walked * (1 - factor);
  };
  // Forts an army holds keep hordes out of the hexes beside them (field.json
  // fort.zoneDetour); one the horde already stands beside or on is no bar.
  const forts = [...(terrain.forts ?? [])]
    .map((key) => {
      const [q, r] = key.split(',').map(Number);
      return hex(q!, r!);
    })
    .filter((f) => hexDistance(f, input.from) > 1);
  const zone = new Map<string, Hex>();
  for (const f of forts) for (const n of neighbors(f)) if (!zone.has(hexKey(n))) zone.set(hexKey(n), f);
  // The way to `goal`: straight, round the forts' zones, or (when that is
  // too far) on to the first fort in the way and from it to the goal.
  const wayTo = (goal: Hex): Hex[] | null => {
    const straight = findPath(input.from, goal, searchCost, minStep);
    if (!straight || zone.size === 0) return straight;
    const goalKey = hexKey(goal);
    const barred = straight.slice(1).find((cell) => hexKey(cell) !== goalKey && zone.has(hexKey(cell)));
    if (!barred) return straight;
    const around = findPath(input.from, goal, (from, to) => (hexKey(to) !== goalKey && zone.has(hexKey(to)) ? null : searchCost(from, to)), minStep);
    if (around && costOf(around) <= costOf(straight) * (1 + data.field.fort.zoneDetour)) return around;
    const fort = zone.get(hexKey(barred))!;
    const toFort = findPath(input.from, fort, searchCost, minStep);
    const onward = toFort ? findPath(fort, goal, searchCost, minStep) : null;
    return toFort && onward ? [...toFort, ...onward.slice(1)] : (around ?? straight);
  };
  for (const target of input.targets) {
    const path = wayTo(target.cell);
    if (!path) continue;
    const road = costOf(path);
    const cost = road + rules.fear.targetWeight * (fear?.get(hexKey(target.cell)) ?? 0) - (target.id !== null ? (input.lure?.get(target.id) ?? 0) : 0);
    if (target.id === null) {
      const bare = path.slice(1).reduce((sum, cell, i) => sum + bareCost(path[i]!, cell), 0);
      holy = { path, cost: cost - road + bare + rules.holyCityExtraCost };
      continue;
    }
    cheapestVillage = Math.min(cheapestVillage, cost);
    const score = cost * (1 + erratic * input.rng());
    if (!best || score < best.score || (score === best.score && (target.id ?? 0) < (best.id ?? 0))) {
      best = { id: target.id, path, score };
    }
  }
  if (holy && holy.cost < cheapestVillage) best = { id: null, path: holy.path, score: holy.cost };
  if (!best) return null;
  // A village its road passes near (horde.json passBy): it strikes that one
  // first, the first it comes near, and moves on from there after.
  const reach = data.horde.passBy.reach;
  if (reach > 0) {
    const chosen = best.id;
    const others = input.targets.filter((t) => t.id !== null && t.id !== chosen);
    for (const cell of best.path.slice(1)) {
      const near = others
        .filter((t) => hexDistance(cell, t.cell) <= reach)
        .sort((a, b) => hexDistance(cell, a.cell) - hexDistance(cell, b.cell) || (a.id ?? 0) - (b.id ?? 0))[0];
      if (!near) continue;
      const path = wayTo(near.cell);
      if (path) best = { id: near.id, path, score: costOf(path) };
      break;
    }
  }
  if (input.outposts?.length) {
    const rules = data.horde.outposts;
    const worth = rules.valuePerLevel * data.enemies.fronts[input.front]!.personality.lootFactor;
    // The legs of a detour keep out of the forts' zones, as its road does.
    const goal = best.path.at(-1)!;
    const legCost = (from: Hex, to: Hex): number | null => (zone.has(hexKey(to)) && hexKey(to) !== hexKey(goal) ? null : searchCost(from, to));
    const taken = new Set<string>();
    let head: Hex[] = [best.path[0]!];
    let rest = best.path;
    for (let n = 0; n < rules.maxDetours; n++) {
      const onRoad = new Set(rest.map(hexKey));
      const restCost = costOf(rest);
      let pick: { gain: number; key: string; toIt: Hex[]; onward: Hex[] } | null = null;
      for (const site of input.outposts) {
        const key = hexKey(site.cell);
        if (site.level <= 0 || taken.has(key) || onRoad.has(key)) continue;
        if (!rest.some((cell) => hexDistance(cell, site.cell) <= rules.searchReach)) continue;
        const toIt = findPath(rest[0]!, site.cell, legCost, minStep);
        const onward = toIt ? findPath(site.cell, goal, legCost, minStep) : null;
        if (!toIt || !onward) continue;
        const gain = site.level * worth - (costOf(toIt) + costOf(onward) - restCost);
        if (gain > 0 && (!pick || gain > pick.gain || (gain === pick.gain && key < pick.key))) pick = { gain, key, toIt, onward };
      }
      if (!pick) break;
      taken.add(pick.key);
      head = [...head, ...pick.toIt.slice(1)];
      rest = pick.onward;
    }
    best = { ...best, path: [...head, ...rest.slice(1)] };
  }
  const hoursPerCost = 1 / pace;
  let atMs = input.startMs;
  let path = best.path.map((cell, i) => {
    if (i > 0) atMs += (stepCost(best!.path[i - 1]!, cell)! * hoursPerCost * MS_PER_HOUR) / input.worldSpeed;
    return { q: cell.q, r: cell.r, atMs: Math.round(atMs) };
  });
  // Over the ice the parties go one after another: the horde goes on once
  // the last is across.
  const onIce = ice ? iceSteps(terrain, path) : [];
  if (onIce.length > 0) {
    const lag = iceLag(data, path, onIce, units);
    path = path.map((s, i) => (i > onIce.at(-1)! ? { ...s, atMs: s.atMs + lag } : s));
    if (!crossedInTime(terrain, path, onIce, input.baseAt!, lag)) return null;
  }
  return { targetVillageId: best.id, path, arrivesMs: path.at(-1)!.atMs };
}

export interface RouteInput {
  terrain: Land;
  from: Hex;
  targets: readonly Target[];
  front: Front;
  composition: Composition;
  fear?: ReadonlyMap<string, number>;
  rng: () => number;
  startMs: number;
  worldSpeed: number;
  outposts?: readonly OutpostSite[];
  // When its path's times count from (ms): with the lakes frozen
  // (terrain.iceUntil), it may go over the ice (sim/ice.ts).
  baseAt?: number;
  // Villages it counts cheaper (notoriety).
  lure?: Lure;
}

// How long the parties after the first wait to cross the ice: one crossing
// of it (from the step before the first lake hex to the last) for each.
export function iceLag(data: GameData, path: readonly PathStep[], onIce: readonly number[], units: number): number {
  const { count } = hordeParties(data, units);
  const crossing = path[onIce.at(-1)!]!.atMs - path[onIce[0]! - 1]!.atMs;
  return (count - 1) * crossing;
}

// The cheapest target from `from` (routeOnce): with the lakes frozen and a
// time to count from, over the ice where that is cheaper, risk and all, and
// the last party is across before the thaw; otherwise round.
export function routeFrom(data: GameData, input: RouteInput): { targetVillageId: number | null; path: PathStep[]; arrivesMs: number } | null {
  if (input.terrain.iceUntil !== undefined && input.baseAt !== undefined) {
    const over = routeOnce(data, input, true);
    if (over) return over;
  }
  return routeOnce(data, input, false);
}


// Every village it may strike, and the Holy City.
export function targetsOf(villages: readonly { id: number; q: number; r: number }[]): Target[] {
  return [...villages.map((v) => ({ id: v.id as number | null, cell: hex(v.q, v.r) })), { id: null, cell: hex(0, 0) }];
}

export function planMarch(
  data: GameData,
  input: {
    terrain: Land;
    radius: number;
    wave: PlannedWave;
    villages: readonly { id: number; q: number; r: number }[];
    seed: number;
    departAt: Date;
    worldSpeed: number;
    fear?: ReadonlyMap<string, number>;
    // Where it may go (default: the villages and the Holy City).
    targets?: readonly Target[];
    // Outposts it may go out of its way to plunder (routeFrom).
    outposts?: readonly OutpostSite[];
    // Villages it counts cheaper (notoriety).
    lure?: Lure;
  },
): March {
  const { terrain, wave } = input;
  const spawnTerrain = data.enemies.fronts[wave.front]!.spawnTerrain;

  // Spawn hexes: the front's spawn terrain on its side of the map.
  const candidates = [...terrain.entries()]
    .filter(([, type]) => spawnTerrain.includes(type))
    .map(([key]) => {
      const [q, r] = key.split(',').map(Number);
      return hex(q!, r!);
    })
    .filter((cell) => frontOf(cell) === wave.front)
    .sort((a, b) => a.q - b.q || a.r - b.r);
  const rng = rngFor(input.seed, wave.index, 0x5a);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!];
  }

  const targets = input.targets ?? targetsOf(input.villages);
  for (const spawn of candidates.slice(0, MAX_SPAWN_CANDIDATES)) {
    const route = routeFrom(data, {
      terrain,
      from: spawn,
      targets,
      front: wave.front,
      composition: wave.composition,
      ...(input.fear ? { fear: input.fear } : {}),
      rng: rngFor(input.seed, wave.index, 0x7a),
      startMs: 0,
      baseAt: input.departAt.getTime(),
      worldSpeed: input.worldSpeed,
      ...(input.outposts ? { outposts: input.outposts } : {}),
      ...(input.lure ? { lure: input.lure } : {}),
    });
    if (!route) continue;
    return {
      spawn,
      targetVillageId: route.targetVillageId,
      path: route.path,
      arrivesAt: new Date(input.departAt.getTime() + route.arrivesMs),
    };
  }
  throw new Error(`Wave ${wave.index} found no path from the ${wave.front} front`);
}

export interface OutpostTarget {
  readonly villageId: number;
  readonly plot: string;
  readonly cell: Hex;
}

// Outposts within `reach` hexes of a route, each with
// the time (ms after departure) the horde first comes that close. Steps
// before `fromMs` are already behind it.
export function raidsAlong<T extends { readonly cell: Hex }>(
  path: readonly PathStep[],
  outposts: readonly T[],
  reach: number,
  fromMs = 0,
): (T & { atMs: number })[] {
  const raids: (T & { atMs: number })[] = [];
  for (const outpost of outposts) {
    const step = path.find((s) => s.atMs >= fromMs && hexDistance(hex(s.q, s.r), outpost.cell) <= reach);
    if (step) raids.push({ ...outpost, atMs: step.atMs });
  }
  return raids;
}
