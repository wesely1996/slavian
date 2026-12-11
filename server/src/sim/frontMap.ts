// Front maps (data/enemy-lands.json frontMap, docs/mechanics/19-front-maps.md):
// in a world made with them, a front's enemy lands are a small map of
// places, lanes across and rows in depth, joined by paths. It is not kept:
// it is made afresh for each expedition, from the world's seed, the front,
// the expedition's number, the run's day, the title and the front's state,
// the same each time from the same inputs, and dropped when the expedition
// comes home. Pure: no I/O, no clock.
import type { GameData } from '../data/index.js';
import { settlementChampion, type EnemyChampion } from './enemyChampions.js';
import { forceSeed } from './enemyForces.js';
import type { Front } from './mapgen.js';
import { createRng } from './rng.js';
import type { Units } from './training.js';
import { composeWave } from './waves.js';

export const PLACE_KINDS = ['camp', 'watch', 'fort', 'town', 'muster', 'seat', 'lair'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

const FRONTS: readonly Front[] = ['north', 'east', 'south', 'west'];
const MS_PER_HOUR = 3_600_000;

// What a world remembers of a front between expeditions.
export interface FrontState {
  // Expeditions this front has seen (the next one's number).
  expeditions: number;
  // Until when each town an expedition sacked lies in ruins (ISO).
  ruinedTowns: string[];
  // When its seat was last sacked (ISO; null: never).
  seatSackedAt: string | null;
  // The hatred its every horde takes for good, from its seat sacked.
  lastingHatred: number;
}

export const NEW_FRONT_STATE: FrontState = { expeditions: 0, ruinedTowns: [], seatSackedAt: null, lastingHatred: 0 };

export function frontStateOf(states: Partial<Record<string, Partial<FrontState>>> | undefined, front: string): FrontState {
  return { ...NEW_FRONT_STATE, ...(states?.[front] ?? {}) };
}

// The towns of a front still in ruins at `at`.
export function townsInRuins(state: FrontState, at: Date): number {
  return state.ruinedTowns.filter((until) => new Date(until).getTime() > at.getTime()).length;
}

// What a map is made from: enough to make it again.
export interface FrontMapInput {
  seed: number;
  front: Front;
  // The expedition's number on this front (0 first).
  number: number;
  // The run's day when it was made.
  day: number;
  // The title's enemy lands' troops (difficulty.json landsScale).
  landsScale: number;
  // The front's hatred then (what waits for its next horde, and what it keeps for good).
  hatred: number;
  // Its towns in ruins then.
  ruins: number;
  // Players in the world (the troops they face, as a horde's).
  players: number;
}

export interface FrontCell {
  id: number;
  lane: number;
  // 0 nearest the edge.
  row: number;
  // 1 the March, 2 the Forts, 3 the Heartland, 4 the Seat.
  band: number;
  // Null: open land.
  kind: PlaceKind | null;
  name: string;
  level: number;
  garrison: Units;
  scouts: number;
  // Its walls' tier (0: none).
  wallTier: number;
  champion: EnemyChampion | null;
  // The seat's: a shrine or a forge.
  feature?: 'shrine' | 'forge';
  // A town an earlier expedition sacked: still in ruins, nobody in it.
  ruin?: boolean;
  // No road passes it: not on the map.
  off?: boolean;
}

export interface FrontPath {
  a: number;
  b: number;
  // Game hours at frontMap.paths.pace.
  hours: number;
  ford: boolean;
}

export interface FrontPatrol {
  id: number;
  // Index into paths.
  path: number;
  units: Units;
  scouts: number;
}

export interface FrontMap {
  front: Front;
  number: number;
  day: number;
  lanes: number;
  rows: number;
  cells: FrontCell[];
  paths: FrontPath[];
  patrols: FrontPatrol[];
}

// How deep a front's map is: deeper as the run goes on and the front hates.
export function frontRows(data: GameData, day: number, hatred: number): number {
  const r = data.enemyLands.frontMap.rows;
  return Math.min(r.max, r.base + Math.floor(day / r.perDays) + Math.floor(Math.max(0, hatred) * r.perHatred));
}

// The bands of `rows` rows: the March, the Forts and the Heartland share
// the rows before the last (frontMap.bands, at least one each), the last
// is the Seat. Returns each row's band.
export function rowBands(data: GameData, rows: number): number[] {
  const shares = data.enemyLands.frontMap.bands;
  const sum = shares[0] + shares[1] + shares[2];
  const n = rows - 1;
  const march = Math.max(1, Math.round((n * shares[0]) / sum));
  const forts = Math.max(1, Math.min(n - march - 1, Math.round((n * shares[1]) / sum)));
  const out: number[] = [];
  for (let row = 0; row < rows; row++) out.push(row === rows - 1 ? 4 : row < march ? 1 : row < march + forts ? 2 : 3);
  return out;
}

export function placeLevel(data: GameData, day: number, row: number): number {
  const l = data.enemyLands.frontMap.level;
  return Math.min(l.max, l.base + Math.floor(day / l.perDays) + Math.floor(l.perRow * row));
}

export function placeName(data: GameData, front: string, kind: PlaceKind): string {
  return data.enemyLands.frontMap.names[front]?.[kind] ?? data.enemyLands.settlements.names[front]?.[kind] ?? kind;
}

function garrisonFactor(data: GameData, kind: PlaceKind): number {
  return data.enemyLands.frontMap.kinds[kind]?.garrison ?? data.enemyLands.forces.garrison.kinds[kind] ?? 1;
}

function kindWallTier(data: GameData, kind: PlaceKind): number {
  return data.enemyLands.frontMap.kinds[kind]?.wallTier ?? data.enemyLands.settlements.kinds[kind]?.wallTier ?? 0;
}

// Troops of a garrison of `factor` at `level` (enemy-lands.json forces.garrison).
function troops(data: GameData, level: number, factor: number, landsScale: number): number {
  const g = data.enemyLands.forces.garrison;
  return Math.round(g.baseUnits * (1 + g.perLevel * (level - 1)) * factor * landsScale);
}

const cache = new Map<string, FrontMap>();

// The map of a front for one expedition.
export function frontMap(data: GameData, input: FrontMapInput): FrontMap {
  const key = `${input.seed}:${input.front}:${input.number}:${input.day}:${input.landsScale}:${input.hatred}:${input.ruins}:${input.players}`;
  const known = cache.get(key);
  if (known) return known;
  const rules = data.enemyLands.frontMap;
  const frontIndex = Math.max(0, FRONTS.indexOf(input.front));
  const rng = createRng((input.seed ^ Math.imul(frontIndex + 1, 0x2545f491) ^ Math.imul(input.number + 1, 0x9e3779b1) ^ 0xf40e) >>> 0);
  const pick = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));
  const lanes = pick(rules.lanes.min, Math.max(rules.lanes.min, rules.lanes.max));
  const rows = frontRows(data, input.day, input.hatred);
  const bands = rowBands(data, rows);
  const north = input.front === 'north';
  const id = (lane: number, row: number) => row * lanes + lane;

  // The roads first (as a roguelike's map): frontMap.paths.walks walks from
  // the first row toward the seat, each step straight on or one lane aside,
  // never across a road already walked; the row before the last all leads
  // to the seat. Cells no walk passes are off the map.
  const seatId = id(Math.floor(lanes / 2), rows - 1);
  const joined = new Set<string>();
  const edgeKey = (a: number, b: number) => `${a}:${b}`;
  const starts = Array.from({ length: lanes }, (_, i) => i);
  for (let i = starts.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [starts[i], starts[j]] = [starts[j]!, starts[i]!];
  }
  for (let walk = 0; walk < rules.paths.walks; walk++) {
    let lane = starts[walk % lanes]!;
    for (let row = 0; row < rows - 2; row++) {
      // A step aside crosses the road from the lane it steps to into the lane it leaves.
      const ways = [lane - 1, lane, lane + 1].filter((to) => to >= 0 && to < lanes && (to === lane || !joined.has(edgeKey(id(to, row), id(lane, row + 1)))));
      const to = ways[Math.floor(rng() * ways.length)]!;
      joined.add(edgeKey(id(lane, row), id(to, row + 1)));
      lane = to;
    }
    joined.add(edgeKey(id(lane, rows - 2), seatId));
  }
  const links = [...joined].map((k) => k.split(':').map(Number) as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const onRoad = new Set(links.flat());

  // What stands where: places by band on the cells the roads pass, one
  // muster ground in the Heartland, the seat alone at the back.
  const kinds: (PlaceKind | null)[] = [];
  for (let i = 0; i < lanes * rows; i++) {
    const band = bands[Math.floor(i / lanes)]!;
    let kind: PlaceKind | null = null;
    if (i === seatId) kind = 'seat';
    else if (onRoad.has(i) && band < 4 && rng() < rules.placeChance) kind = north ? 'lair' : band === 1 ? (rng() < rules.watchShare ? 'watch' : 'camp') : band === 2 ? 'fort' : 'town';
    kinds.push(kind);
  }
  const heart = kinds.map((_, i) => i).filter((i) => onRoad.has(i) && bands[Math.floor(i / lanes)] === 3);
  const muster = heart[Math.floor(rng() * heart.length)]!;
  kinds[muster] = 'muster';
  // Some open land in a row of places (never the muster ground).
  for (let row = 0; row < rows - 1; row++) {
    const open = [];
    for (let lane = 0; lane < lanes; lane++) if (onRoad.has(id(lane, row)) && id(lane, row) !== muster) open.push(id(lane, row));
    const inRow = [...Array(lanes).keys()].map((lane) => id(lane, row)).filter((c) => onRoad.has(c));
    if (inRow.length < 2 || !inRow.every((c) => kinds[c] !== null) || !open.length) continue;
    kinds[open[Math.floor(rng() * open.length)]!] = null;
  }
  const feature = rules.seatFeatures[Math.floor(rng() * rules.seatFeatures.length)]!;

  let ruins = input.ruins;
  const cells: FrontCell[] = kinds.map((kind, i) => {
    const lane = i % lanes;
    const row = Math.floor(i / lanes);
    const level = placeLevel(data, input.day, row);
    const cell: FrontCell = { id: i, lane, row, band: bands[row]!, kind, name: '', level, garrison: {}, scouts: 0, wallTier: 0, champion: null };
    if (!onRoad.has(i)) cell.off = true;
    if (!kind) return cell;
    cell.name = placeName(data, input.front, kind);
    cell.scouts = (rules.kinds[kind]?.scouts ?? 1) + Math.floor((level - 1) / data.enemyLands.forces.scouts.perLevels);
    cell.wallTier = Math.min(kindWallTier(data, kind), 1 + Math.floor((level - 1) / data.enemyLands.settlements.levelsPerWallTier));
    if (kind === 'seat') cell.feature = feature;
    if (kind === 'town' && ruins > 0) {
      ruins--;
      cell.ruin = true;
      cell.scouts = 0;
      return cell;
    }
    const size = troops(data, level, garrisonFactor(data, kind), input.landsScale);
    if (size > 0) cell.garrison = composeWave(data, input.front, level, Math.max(1, size), forceSeed(input.seed, frontIndex, input.number, i, level), input.players);
    // A champion, drawn as for a settlement of the old lands.
    cell.champion = settlementChampion(data, input.seed, { id: (frontIndex + 1) * 1_000_000 + input.number * 256 + i, front: input.front, kind }, input.day);
    return cell;
  });

  // Each road's hours and ford.
  const hoursOf = () => {
    const p = rules.paths;
    return Math.round((p.minHours + rng() * (p.maxHours - p.minHours)) * 2) / 2;
  };
  const paths: FrontPath[] = links.map(([a, b]) => ({ a, b, hours: hoursOf(), ford: rng() < rules.paths.fordChance }));

  // Patrols waiting on paths (never two on one).
  const patrols: FrontPatrol[] = [];
  const count = pick(rules.patrols.min, Math.max(rules.patrols.min, rules.patrols.max));
  const used = new Set<number>();
  for (let i = 0; i < count && used.size < paths.length; i++) {
    let path = Math.floor(rng() * paths.length);
    while (used.has(path)) path = (path + 1) % paths.length;
    used.add(path);
    const row = Math.max(cells[paths[path]!.a]!.row, cells[paths[path]!.b]!.row);
    const level = placeLevel(data, input.day, row);
    const size = Math.max(1, troops(data, level, rules.patrols.share, input.landsScale));
    patrols.push({ id: i, path, units: composeWave(data, input.front, level, size, forceSeed(input.seed, frontIndex, input.number, 0x7a7, i), input.players), scouts: rules.patrols.scouts });
  }

  const map: FrontMap = { front: input.front, number: input.number, day: input.day, lanes, rows, cells, paths, patrols };
  if (cache.size > 256) cache.clear();
  cache.set(key, map);
  return map;
}

// The path between two cells (either way round), or -1.
export function pathIndex(map: FrontMap, a: number, b: number): number {
  return map.paths.findIndex((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
}

// A map's roads, as much as finding a way needs (a fogged view will do).
type Roads = { cells: readonly { id: number; row: number }[]; paths: readonly { a: number; b: number }[] };

// The cells a road leads on to from `cell`, deeper in.
export function aheadOf(map: Roads, cell: number): number[] {
  const row = map.cells[cell]?.row ?? -1;
  return map.paths.filter((p) => p.a === cell && map.cells[p.b]!.row > row).map((p) => p.b);
}

// A way in: from the first row's first cell on a road, always the first
// road on, `steps` cells long (or to the seat).
export function firstRoad(map: Roads, steps: number): number[] {
  const start = map.cells.find((c) => c.row === 0 && aheadOf(map, c.id).length)!.id;
  const route = [start];
  while (route.length < steps && aheadOf(map, route.at(-1)!).length) route.push(aheadOf(map, route.at(-1)!)[0]!);
  return route;
}

// Whether `route` (cell ids) is a way in: from the first row, cell to
// cell along roads, each a row deeper.
export function routeProblem(map: FrontMap, route: readonly number[]): string | null {
  if (!route.length) return 'Pick a place to march on';
  const first = map.cells[route[0]!];
  if (!first || first.row !== 0) return 'An expedition starts in the first row';
  const seen = new Set<number>();
  for (let i = 0; i < route.length; i++) {
    if (!map.cells[route[i]!]) return 'That place is not on the map';
    if (seen.has(route[i]!)) return 'The road crosses itself';
    seen.add(route[i]!);
    if (i > 0 && pathIndex(map, route[i - 1]!, route[i]!) < 0) return 'No path joins those places';
    if (i > 0 && map.cells[route[i]!]!.row <= map.cells[route[i - 1]!]!.row) return 'An expedition only goes on deeper';
  }
  return null;
}

// Grid distance between two cells: lanes and rows alike.
export function cellDistance(a: FrontCell, b: FrontCell): number {
  return Math.max(Math.abs(a.lane - b.lane), Math.abs(a.row - b.row));
}

// Rows an army sees: the first, one past the deepest it reached, and one
// more for every fog.scoutsPerRow of its scouts, and `extra` (war camps
// sacked). -1 reached: it hasn't entered.
export function seenRows(data: GameData, deepest: number, scouts: number, extra = 0): number {
  return Math.max(0, deepest + 1) + Math.floor(scouts / data.enemyLands.frontMap.fog.scoutsPerRow) + extra;
}

// The map as the players may see it: places deeper than `rows` (unless
// beside where the army stood, `visited`) are fog, and so are the hours
// and fords of paths into fog and the patrols on them.
export function redactMap(map: FrontMap, rows: number, visited: readonly number[] = []) {
  const near = new Set<number>();
  for (const v of visited) {
    const at = map.cells[v];
    if (!at) continue;
    for (const c of map.cells) if (cellDistance(at, c) <= 1) near.add(c.id);
  }
  const seen = (c: FrontCell) => c.row <= rows || near.has(c.id);
  const known = new Set(map.cells.filter(seen).map((c) => c.id));
  return {
    front: map.front,
    number: map.number,
    day: map.day,
    lanes: map.lanes,
    rows: map.rows,
    cells: map.cells.map((c) => (known.has(c.id) ? { ...c, known: true } : { id: c.id, lane: c.lane, row: c.row, band: c.band, known: false, ...(c.off ? { off: true } : {}) })),
    paths: map.paths.map((p) => (known.has(p.a) && known.has(p.b) ? p : { a: p.a, b: p.b, hours: null, ford: null })),
    patrols: map.patrols.filter((p) => known.has(map.paths[p.path]!.a) && known.has(map.paths[p.path]!.b)),
  };
}

// The hours a wall of `tier` takes to break (field.json edgeWalls, as a gatehouse).
export function gateHours(data: GameData, tier: number): number {
  if (tier <= 0) return 0;
  const walls = data.field.edgeWalls;
  return walls.tiers[Math.min(walls.tiers.length, tier) - 1]!.breakHours * walls.gatehouse.breakFactor;
}

// One leg of a route, in game hours: from the edge into the first row, or
// along a path (at the army's pace), its ford, and the gate of a walled
// place at its end unless `open`.
export function legHours(data: GameData, map: FrontMap, from: number | null, to: number, pace: number, open = false): number {
  const rules = data.enemyLands.frontMap.paths;
  const cell = map.cells[to]!;
  const gate = open || cell.ruin || !cell.kind ? 0 : gateHours(data, cell.wallTier);
  if (from === null) return rules.entryHours * (rules.pace / pace) + gate;
  const path = map.paths[pathIndex(map, from, to)]!;
  return path.hours * (rules.pace / pace) + (path.ford ? rules.fordHours : 0) + gate;
}

// The game hours of a whole route in, and back out the way it came (no
// gates on the way back: they are broken).
export function routeHours(data: GameData, map: FrontMap, route: readonly number[], pace: number): { in: number; out: number } {
  let inHours = 0;
  let outHours = 0;
  for (let i = 0; i < route.length; i++) {
    inHours += legHours(data, map, i === 0 ? null : route[i - 1]!, route[i]!, pace);
    outHours += legHours(data, map, i === 0 ? null : route[i - 1]!, route[i]!, pace, true);
  }
  return { in: inHours, out: outHours };
}

export function hoursToMs(hours: number, worldSpeed: number): number {
  return Math.round((hours * MS_PER_HOUR) / worldSpeed);
}

// The places within `range` of a cell that watch with scouts (not sacked).
export function watchersNear(map: FrontMap, cell: number, range: number, gone: ReadonlySet<number>): FrontCell[] {
  const at = map.cells[cell]!;
  return map.cells.filter((c) => c.kind && c.scouts > 0 && !c.ruin && !gone.has(c.id) && cellDistance(at, c) <= range);
}

// The nearest place within `range` that can still sally (a garrison, not
// sacked, not sallied): the lowest id on a tie.
export function sallySource(map: FrontMap, cell: number, range: number, exclude: ReadonlySet<number>): FrontCell | null {
  const at = map.cells[cell]!;
  let best: FrontCell | null = null;
  for (const c of map.cells) {
    if (!c.kind || c.ruin || exclude.has(c.id) || !Object.keys(c.garrison).length || cellDistance(at, c) > range) continue;
    if (!best || cellDistance(at, c) < cellDistance(at, best)) best = c;
  }
  return best;
}
