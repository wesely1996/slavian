// Raids beyond the map's edge (data/raids.json): an army marches to the
// edge on a front's side, fights `depth` field battles in the enemy's lands
// and then besieges the front's stronghold, carrying home what it takes.
import { gateRingLevel } from './edgeWalls.js';
import { armyEnginesNeeded, fieldEngineCount, setAside } from './walls.js';
import type { GameData, Stance, TerrainId } from '../data/index.js';
import { linesFor, linesLog, type LineSetup, type LineState, type Move, type SideId } from './lines.js';
import { battleOutcome, battleRng, broken, forcePower, routLosses, enemyStats, NO_AFFLICTIONS, resolveRound, subtractUnits, total, type Champion, type UnitStats } from './battle.js';
import { findPath, hex, hexDistance, hexKey, ring, type Hex } from './hex.js';
import { bandOf as enemyBand, enemyLands } from './enemyLands.js';
import { fastestStep, moveCostOn, openLand, type Land } from './land.js';
import { crossingCost } from './crossing.js';
import { frontOf, type Front } from './mapgen.js';
import { mapResources, type Resources } from './resources.js';
import { createRng } from './rng.js';
import { composeWave, type PathStep } from './waves.js';
import type { Units } from './training.js';
import { fullSupply, supplyRoom, type Supplied } from './supply.js';

const MS_PER_HOUR = 3_600_000;

export interface RaidField {
  name: string;
  army: { attack: number; defense: number };
  enemy: { attack: number; defense: number };
}

// One stage of a raid: a field battle, or (the last) the stronghold's siege.
export interface RaidStage {
  stage: number;
  name: string;
  stronghold: boolean;
  field: RaidField | null;
  enemy: Units;
  // On a front map: a patrol on the path, or a sally from the place named.
  kind?: 'patrol' | 'sally';
}

export type RaidFind = { type: 'gear' } | { type: 'scroll' } | { type: 'ember' };

// The hex on the map's last ring, on the front's side, nearest `from` that
// an army can stand on (null: none).
export function raidEdge(data: GameData, terrain: ReadonlyMap<string, TerrainId>, radius: number, front: Front, from: Hex): Hex | null {
  const cells = ring(hex(0, 0), radius).filter((cell) => {
    const type = terrain.get(hexKey(cell));
    return type !== undefined && type !== 'holy_city' && data.terrain.terrain[type].moveCost !== null && frontOf(cell) === front;
  });
  cells.sort((a, b) => hexDistance(a, from) - hexDistance(b, from) || a.q - b.q || a.r - b.r);
  return cells[0] ?? null;
}

// The fields a raid fights through, in a seeded order, then its stronghold.
export function raidStage(data: GameData, input: { front: Front; depth: number; stage: number; waves: number; seed: number; id: number; players: number }): RaidStage {
  const rules = data.raids;
  const front = rules.fronts[input.front]!;
  const order = front.fields.map((_, i) => i);
  const rng = createRng((input.seed ^ Math.imul(input.id + 1, 0x5bd1e995) ^ 0x4a1d) >>> 0);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const stronghold = input.stage > input.depth;
  const size =
    rules.enemy.baseUnits * rules.enemy.growthPerStage ** (input.stage - 1) * rules.enemy.growthPerWave ** input.waves * (stronghold ? rules.stronghold.sizeFactor : 1);
  const enemy = composeWave(data, input.front, input.waves + input.stage, Math.max(1, Math.round(size)), (input.seed ^ Math.imul(input.id + 7, 0x27d4eb2f) ^ input.stage) >>> 0, input.players);
  const field = stronghold ? null : front.fields[order[(input.stage - 1) % order.length]!]!;
  return { stage: input.stage, name: stronghold ? front.stronghold : field!.name, stronghold, field, enemy };
}

// The share of a scheduled horde gathered at its encampment `hoursEarly`
// game hours before it sets out (raids.json strike).
export function strikeShare(data: GameData, hoursEarly: number): number {
  const rules = data.raids.strike;
  return 1 - (1 - rules.minShare) * Math.min(1, Math.max(0, hoursEarly) / rules.gatherHours);
}

// The encampment's battle: `share` of the horde's troops (at least one),
// behind its walls like a stronghold.
export function strikeStage(data: GameData, composition: Units, share: number): RaidStage {
  const enemy: Record<string, number> = {};
  for (const unit of Object.keys(composition).sort()) {
    const n = Math.round((composition[unit] ?? 0) * share);
    if (n > 0) enemy[unit] = n;
  }
  if (total(enemy) === 0) {
    const first = Object.keys(composition).sort().find((u) => (composition[u] ?? 0) > 0);
    if (first) enemy[first] = 1;
  }
  return { stage: 1, name: data.raids.strike.name, stronghold: true, field: null, enemy };
}

// A round of a raid battle, for the report. `wallsFell`: the siege's last
// round, after which the walls opened and a field battle began.
export interface RaidRound {
  round: number;
  maneuver?: { by: SideId; kind: Move };
  breakthrough?: { by: SideId; kind: Move };
  attackerLosses: Units;
  defenderLosses: Units;
  attackerLeft: number;
  defenderLeft: number;
  wallsFell?: boolean;
  // Field engines built (round 1) or crewed (after) at the walls, and how
  // many of the army stood aside for them (walls.json fieldEngines).
  engines?: { built: number; aside: number };
  // The side that broke in a field battle, and what it lost as it fled
  // (battle.json rout), on top of the round's losses.
  rout?: { side: SideId; lost: Units };
}

// The enemy's stance in a raid battle: behind a stronghold's walls, behind
// other walls (a siege), or in the field.
export function raidStance(data: GameData, stage: { stronghold: boolean }, wallDefense = 0): Stance {
  return stage.stronghold ? data.raids.stronghold.stance : wallDefense > 0 ? data.raids.siege.stance : data.raids.fieldStance;
}

// A raid battle: the army attacks, round by round, until one side breaks or
// the last round passes (the army falls back). On a field the terrain
// scales both sides; behind walls (a stronghold, a siege, an encampment)
// the defenders fight sheltered, and if the last round passes with both
// sides standing the walls fall: a field battle follows with those left,
// as many rounds again, and only if that one too runs out does the army
// fall back.
export function raidBattle(
  data: GameData,
  input: {
    army: Units;
    armyStats: (unit: string) => UnitStats;
    armyStance: Stance;
    // The army fights to the last man.
    armyLastStand?: boolean;
    stage: RaidStage;
    front: Front;
    seed: number;
    id: number;
    // Its hero and general fighting in its ranks, and its stats once the
    // hero has fallen (the general in command).
    champions?: readonly Champion[];
    statsWithoutHero?: (unit: string) => UnitStats;
    // Fought in lines (battle.json lines); nobody maneuvers at a stronghold's walls.
    lines?: LineSetup;
    // The season's toughness for everyone (sim/seasons.ts seasonDefense).
    season?: number;
    // A siege at the enemy's walls (siegeWallDefense): the defense they
    // give the enemy, and its stance behind them.
    wallDefense?: number | undefined;
    // A hero or general fighting with the enemy (sim/enemyChampions.ts).
    enemyFactors?: { attack: number; defense: number } | undefined;
  },
): { won: boolean; rounds: RaidRound[]; armyNow: Units; enemyNow: Units; fallen: string[]; routed: SideId | null } {
  const rules = data.raids;
  const field = input.stage.field;
  // Battering rams take the stronghold's walls off its defenders, a share each.
  let breach = 0;
  for (const [unit, n] of Object.entries(input.army)) breach += (data.units.units[unit]?.breach ?? 0) * n;
  const sheltered = input.stage.stronghold || (input.wallDefense ?? 0) > 0;
  const wallDefense = input.stage.stronghold ? rules.stronghold.walls : (input.wallDefense ?? 0);
  // Short of the rams to break in, the army builds rough engines in its
  // first round at the walls; their crews stand aside after (walls.json
  // fieldEngines). Recruited engines need none.
  const isEngine = (unit: string) => data.units.units[unit]?.engine === true;
  const fighters = Object.entries(input.army).reduce((n, [unit, count]) => n + ((data.units.units[unit]?.attack ?? 0) > 0 && !isEngine(unit) ? count : 0), 0);
  const engines = sheltered ? fieldEngineCount(data, fighters, armyEnginesNeeded(data, breach)) : 0;
  const wallsUp = 1 + wallDefense * Math.max(0, 1 - breach);
  const wallsEngined = 1 + wallDefense * Math.max(0, 1 - breach - engines * data.walls.fieldEngines.breach);
  const led = input.enemyFactors ?? { attack: 1, defense: 1 };
  const base = enemyStats(data, input.front);
  // The deeper, the tougher.
  const tough = 1 + rules.enemy.toughnessPerStage * Math.max(0, input.stage.stage - 1);
  let champions = [...(input.champions ?? [])];
  const fallen: string[] = [];
  const armyStatsAt = (unit: string): UnitStats => {
    const s = (fallen.includes('hero') && input.statsWithoutHero ? input.statsWithoutHero : input.armyStats)(unit);
    return { ...s, attack: s.attack * (field?.army.attack ?? 1), defense: s.defense * (field?.army.defense ?? 1) };
  };
  let armyNow = { ...input.army };
  let enemyNow = { ...input.stage.enemy };
  const rounds: RaidRound[] = [];
  // Burning and poison carry from round to round, and on past the walls.
  let afflictions = NO_AFFLICTIONS;
  // One battle: behind the walls (a siege) or in the open. A siege whose
  // rounds run out ends with the walls falling (sheltered: false next).
  // Who broke ('army', 'enemy'), who was wiped out, or the rounds ran out.
  type End = 'won' | 'lost' | 'rounds' | 'enemyBroke' | 'armyBroke';
  let enemyStatsNow: (unit: string) => UnitStats = base;
  const fight = (sheltered: boolean, first: number): End => {
    let walls = sheltered ? wallsUp : 1;
    const enemyStatsAt = (unit: string): UnitStats => {
      const s = base(unit);
      return { ...s, attack: s.attack * (field?.enemy.attack ?? 1) * tough * led.attack, defense: s.defense * (field?.enemy.defense ?? 1) * walls * tough * led.defense };
    };
    enemyStatsNow = enemyStatsAt;
    const enemyStance = sheltered ? raidStance(data, input.stage, input.wallDefense) : data.raids.fieldStance;
    const armyInitial = armyNow;
    const enemyInitial = enemyNow;
    let lineState: LineState | undefined;
    // Behind standing walls nobody maneuvers; out of them, the lines meet at once.
    const lines = input.lines ? { ...input.lines, still: sheltered, ...(first > 1 ? { noOpening: true } : {}) } : undefined;
    for (let n = 1; n <= data.battle.maxRounds; n++) {
      const round = first + n - 1;
      // Building the engines the first round, crewing them after, while
      // the walls stand: those men don't fight (and aren't struck).
      const building = sheltered && engines > 0 && round === 1;
      const aside = sheltered && engines > 0 ? engines * (building ? data.walls.fieldEngines.builders : data.walls.fieldEngines.crew) : 0;
      const { fighting } = setAside(armyNow, aside, isEngine);
      if (sheltered && engines > 0 && !building) walls = wallsEngined;
      const result = resolveRound(
        data,
        { units: fighting, stance: input.armyStance, stats: armyStatsAt, home: false, champions },
        { units: enemyNow, stance: enemyStance, stats: enemyStatsAt, home: sheltered },
        battleRng(input.seed, input.id + 0x30000, round),
        afflictions,
        undefined,
        lines ? linesFor(lines, n, lineState) : undefined,
        input.season ?? 1,
      );
      afflictions = result.afflictions;
      lineState = result.lines?.state;
      for (const id of result.attackerFallen[0] ?? []) fallen.push(id);
      champions = champions.filter((c) => !fallen.includes(c.id));
      armyNow = subtractUnits(armyNow, result.attackerLosses);
      enemyNow = subtractUnits(enemyNow, result.defenderLosses);
      rounds.push({
        ...linesLog(result.lines),
        round,
        attackerLosses: result.attackerLosses,
        defenderLosses: result.defenderLosses,
        attackerLeft: total(armyNow),
        defenderLeft: total(enemyNow),
        ...(aside > 0 ? { engines: { built: building ? engines : 0, aside } } : {}),
      });
      const outcome = battleOutcome(data, {
        round: n,
        attackerStance: input.armyStance,
        attackerInitial: armyInitial,
        attackerNow: armyNow,
        defenderStance: enemyStance,
        defenderInitial: enemyInitial,
        defenderNow: enemyNow,
        attackerLastStand: input.armyLastStand ?? false,
      });
      if (outcome === 'raided') return total(enemyNow) > 0 ? 'enemyBroke' : 'won';
      // Out of rounds: the last round's outcome reads 'defended' though
      // nobody broke.
      if (outcome === 'defended') {
        if (total(armyNow) === 0) return 'lost';
        return broken(data, input.armyStance, armyInitial, armyNow, 1, input.armyLastStand ?? false) ? 'armyBroke' : 'rounds';
      }
    }
    return 'rounds';
  };
  let end = fight(sheltered, 1);
  // The siege's rounds ran out with both sides standing: the defenders,
  // their stores spent, open their walls to fight or die, and a field
  // battle begins with those left.
  if (end === 'rounds' && sheltered) {
    rounds.at(-1)!.wallsFell = true;
    end = fight(false, rounds.length + 1);
  }
  // Broken in the field (or once the walls are down), a side is run down
  // as it flees.
  let routed: SideId | null = null;
  if (!sheltered || rounds.some((x) => x.wallsFell)) {
    const armyPower = () => forcePower(armyNow, armyStatsAt);
    const enemyPower = () => forcePower(enemyNow, enemyStatsNow);
    if (end === 'enemyBroke') {
      const lost = routLosses(data, enemyNow, enemyPower(), armyPower());
      enemyNow = subtractUnits(enemyNow, lost);
      routed = 'defender';
      rounds.at(-1)!.rout = { side: 'defender', lost };
      rounds.at(-1)!.defenderLeft = total(enemyNow);
    } else if (end === 'armyBroke') {
      const lost = routLosses(data, armyNow, armyPower(), enemyPower());
      armyNow = subtractUnits(armyNow, lost);
      routed = 'attacker';
      rounds.at(-1)!.rout = { side: 'attacker', lost };
      rounds.at(-1)!.attackerLeft = total(armyNow);
    }
  }
  return { won: end === 'won' || end === 'enemyBroke', rounds, armyNow, enemyNow, fallen, routed };
}

// The defense the enemy's walls on an edge give it in a siege: each as a
// village's walls (walls.json defensePerLevel) at its fort ring level.
export function siegeWallDefense(data: GameData, walls: readonly { tier: number }[]): number {
  return walls.reduce((sum, w) => sum + data.walls.defensePerLevel * gateRingLevel(data, w.tier), 0);
}

// How much an army can carry home: each unit's own carry (units.json),
// wagons the most.
export function raidCapacity(data: GameData, units: Units): number {
  let carry = 0;
  for (const [unit, n] of Object.entries(units)) {
    const def = data.units.units[unit];
    if (def && n > 0) carry += def.carry * n;
  }
  return carry;
}

// What a battle won yields: per enemy killed, and the stronghold's stores
// when it is sacked (the North gives little of it); more the deeper the
// battle (`stage`) and the more the front hates (`hatred`).
export function raidLoot(data: GameData, front: Front, kills: number, stronghold: boolean, stage = 1, hatred = 0): Resources {
  const rules = data.raids;
  const factor =
    data.enemies.fronts[front]!.personality.lootFactor *
    (front === 'north' ? rules.north.resourceShare : 1) *
    (1 + rules.loot.perStage * Math.max(0, stage - 1)) *
    (1 + rules.loot.perHatred * Math.max(0, hatred));
  return mapResources((kind) => Math.round((rules.loot.perKill[kind] * kills + (stronghold ? rules.loot.stronghold[kind] : 0)) * factor));
}

// The grain a battle won adds to the army's supply (raids.json supplies):
// a share of what it carries when full, never past full.
export function raidSupplies(data: GameData, army: Supplied, stronghold: boolean, at: Date, worldSpeed: number): number {
  const share = stronghold ? data.raids.supplies.stronghold : data.raids.supplies.field;
  return Math.floor(Math.min(Math.round(fullSupply(data, army.units) * share), supplyRoom(data, army, at, worldSpeed)));
}

// Adds `gain` to `carried`, as far as `capacity` allows (each kind in turn).
export function carryHome(carried: Resources, gain: Resources, capacity: number): Resources {
  let room = Math.max(0, capacity - total(carried));
  return mapResources((kind) => {
    const take = Math.min(room, gain[kind]);
    room -= take;
    return carried[kind] + take;
  });
}

// What the North yields besides, after a battle won: each kind of find by
// its chance (the stronghold's the higher), seeded by the raid and stage.
export function northFinds(data: GameData, input: { stronghold: boolean; seed: number; id: number; stage: number }): RaidFind[] {
  const rules = data.raids.north;
  const rng = createRng((input.seed ^ Math.imul(input.id + 3, 0x1b873593) ^ Math.imul(input.stage + 1, 0x85ebca6b)) >>> 0);
  const factor = input.stronghold ? rules.strongholdFactor : 1;
  const out: RaidFind[] = [];
  for (const type of ['gear', 'scroll', 'ember'] as const) if (rng() < Math.min(1, rules.finds[type] * factor)) out.push({ type });
  return out;
}

// How much longer a step into fog takes for an army with `scouts`: up to
// road.fogFactor, each scout cutting scoutCut of the extra.
export function fogFactor(data: GameData, scouts: number): number {
  const road = data.raids.road;
  return 1 + (road.fogFactor - 1) * Math.max(0, 1 - road.scoutCut * scouts);
}

// The road a raid marches into the front's lands from the edge hex
// `from`: straight deeper (to the nearest hex of band `toBand` it can
// reach), on `land` at `hexesPerHour`, steps into bands beyond `sight`
// taking fogFactor as long. Null when none leads there.
export function raidRoad(
  data: GameData,
  input: {
    land: Land;
    world: { seed: number; radius: number | null; activeFronts: readonly string[] };
    from: Hex;
    front: string;
    toBand: number;
    sight: number;
    scouts: number;
    hexesPerHour: number;
    worldSpeed: number;
  },
): PathStep[] | null {
  const { world } = input;
  if (world.radius === null) return null;
  const lands = enemyLands(data, world.seed, world.radius, world.activeFronts as Front[]);
  const bandAt = new Map(lands.map((e) => [hexKey(e.cell), e.band]));
  // The enemy's walls it breaks through, the rivers it bridges and the lakes
  // it swims (sim/crossing.ts), weighed against going round.
  const opened = openLand(input.land, true);
  const moveCost = crossingCost(data, input.land, moveCostOn(data, input.land), opened, moveCostOn(data, opened), input.hexesPerHour, { walls: true, swim: true });
  const fog = fogFactor(data, input.scouts);
  const cost = (p: Hex, q: Hex): number | null => {
    const c = moveCost(p, q);
    if (c === null) return null;
    return (bandAt.get(hexKey(q)) ?? 0) > input.sight ? c * fog : c;
  };
  const goals = lands
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.front === input.front && e.band === input.toBand && data.terrain.terrain[e.terrain].moveCost !== null)
    .sort((x, y) => hexDistance(x.e.cell, input.from) - hexDistance(y.e.cell, input.from) || x.i - y.i)
    .slice(0, 8);
  for (const { e } of goals) {
    const path = findPath(input.from, e.cell, cost, fastestStep(data, input.land));
    if (!path) continue;
    const msPerCost = MS_PER_HOUR / input.hexesPerHour / input.worldSpeed;
    let atMs = 0;
    return path.map((cell, i) => {
      if (i > 0) atMs += cost(path[i - 1]!, cell)! * msPerCost;
      return { q: cell.q, r: cell.r, atMs: Math.max(i, Math.round(atMs)) };
    });
  }
  return null;
}

// When each stage comes along the road (ms after it set out from the edge):
// field battle i as it enters band i, the stronghold at the road's end.
export function raidStageTimes(data: GameData, world: { seed: number; radius: number | null; activeFronts: readonly string[] }, road: readonly PathStep[], depth: number): number[] {
  const bandOf = (s: PathStep) => (world.radius === null ? 0 : (enemyBand(data, hex(s.q, s.r), world.radius) ?? 0));
  const times: number[] = [];
  for (let stage = 1; stage <= depth; stage++) {
    const step = road.find((s) => bandOf(s) >= stage) ?? road.at(-1)!;
    times.push(step.atMs);
  }
  times.push(road.at(-1)!.atMs);
  return times;
}
