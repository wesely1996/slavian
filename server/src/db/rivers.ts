import { listForts, manned } from './forts.js';
import { listEdgeWalls } from './edgeWalls.js';
import { listTerraforms } from './terraforms.js';
import type { RiverEdge } from '../sim/mapgen.js';
import { damagedRoads, standingRoads } from './roads.js';
import { type LandWall, blessLand, edgeKey, landOf, riverBanks, riverLanes, withWalls, type Land } from '../sim/land.js';
import { listShipyards } from './shipyards.js';
import { hex, hexKey, type Hex } from '../sim/hex.js';
import type { DbClient } from './pool.js';
import { loadHexes } from './worlds.js';

export type Crossing = 'none' | 'building' | 'standing';

export interface StoredRiverEdge {
  a: Hex;
  b: Hex;
  crossing: Crossing;
  builtBy: number | null;
  completesAt: Date | null;
  size: number;
  // Dug by the players (field.json terraform river).
  dug: boolean;
}

interface Row {
  aq: number;
  ar: number;
  bq: number;
  br: number;
  crossing: Crossing;
  built_by: string | null;
  completes_at: Date | null;
  size: number;
  dug: boolean;
}

// Stored with a before b (edgeKey order), so each edge has one row.
function ordered(a: Hex, b: Hex): [Hex, Hex] {
  return edgeKey(a, b).startsWith(`${a.q},${a.r}|`) ? [a, b] : [b, a];
}

export async function insertRivers(client: DbClient, worldId: number, rivers: readonly RiverEdge[], dug = false): Promise<void> {
  for (const edge of rivers) {
    const [a, b] = ordered(edge.a, edge.b);
    await client.query(
      'INSERT INTO river_edges (world_id, aq, ar, bq, br, crossing, size, dug) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING',
      [worldId, a.q, a.r, b.q, b.r, edge.bridge ? 'standing' : 'none', edge.size, dug],
    );
  }
}

export async function listRiverEdges(client: DbClient, worldId: number): Promise<StoredRiverEdge[]> {
  const { rows } = await client.query<Row>('SELECT * FROM river_edges WHERE world_id = $1 ORDER BY aq, ar, bq, br', [worldId]);
  return rows.map((r) => ({
    a: hex(r.aq, r.ar),
    b: hex(r.bq, r.br),
    crossing: r.crossing,
    builtBy: r.built_by === null ? null : Number(r.built_by),
    completesAt: r.completes_at,
    size: r.size,
    dug: r.dug,
  }));
}

// The river edges that touch one hex.
export async function riverEdgesAt(client: DbClient, worldId: number, cell: Hex): Promise<{ a: Hex; b: Hex }[]> {
  const { rows } = await client.query<{ aq: number; ar: number; bq: number; br: number }>(
    'SELECT aq, ar, bq, br FROM river_edges WHERE world_id = $1 AND ((aq = $2 AND ar = $3) OR (bq = $2 AND br = $3))',
    [worldId, cell.q, cell.r],
  );
  return rows.map((r) => ({ a: hex(r.aq, r.ar), b: hex(r.bq, r.br) }));
}

// Every river edge (edgeKey), bridged or not.
export async function riverKeys(client: DbClient, worldId: number): Promise<Set<string>> {
  return new Set((await listRiverEdges(client, worldId)).map((e) => edgeKey(e.a, e.b)));
}

export async function riverEdge(client: DbClient, worldId: number, a: Hex, b: Hex): Promise<StoredRiverEdge | null> {
  const key = edgeKey(a, b);
  return (await listRiverEdges(client, worldId)).find((e) => edgeKey(e.a, e.b) === key) ?? null;
}

export async function setCrossing(
  client: DbClient,
  worldId: number,
  a: Hex,
  b: Hex,
  crossing: Crossing,
  builtBy: number | null = null,
  completesAt: Date | null = null,
): Promise<void> {
  const [p, q] = ordered(a, b);
  await client.query(
    'UPDATE river_edges SET crossing = $6, built_by = COALESCE($7, built_by), completes_at = $8 WHERE world_id = $1 AND aq = $2 AND ar = $3 AND bq = $4 AND br = $5',
    [worldId, p.q, p.r, q.q, q.r, crossing, builtBy, completesAt],
  );
}

// The world's terrain, its rivers without a standing bridge, its roads, and
// the rivers finished boats sail.
export async function loadLand(client: DbClient, worldId: number): Promise<Land> {
  const terrain = new Map((await loadHexes(client, worldId)).map(([q, r, t]) => [`${q},${r}`, t] as const));
  const rivers = await listRiverEdges(client, worldId);
  const blocked = rivers.filter((e) => e.crossing !== 'standing').map((e) => edgeKey(e.a, e.b));
  const roads = await standingRoads(client, worldId);
  const damaged = await damagedRoads(client, worldId);
  const boats = (await listShipyards(client, worldId)).filter((s) => s.kind === 'boat' && s.status === 'done');
  const lanes = boats.flatMap((s) => riverLanes(rivers, s.edge, terrain));
  const burning = (await listTerraforms(client, worldId)).filter((t) => t.action === 'burn').map((t) => hexKey(t.cell));
  // Forts an army holds (stationed there), or their defenders: their zone of control.
  const held = new Set(
    (await client.query<{ q: number; r: number }>("SELECT DISTINCT target_q AS q, target_r AS r FROM armies WHERE world_id = $1 AND status = 'stationed' AND target_village_id IS NULL", [worldId])).rows.map(
      (r) => `${r.q},${r.r}`,
    ),
  );
  // Or its own defenders hold.
  const forts = (await listForts(client, worldId)).filter((f) => f.kind === 'fort' && f.status === 'standing' && (held.has(`${f.q},${f.r}`) || manned(f))).map((f) => `${f.q},${f.r}`);
  // Walls standing along edges (being raised to the next tier still stand).
  const walls = new Map<string, LandWall[]>();
  for (const w of await listEdgeWalls(client, worldId)) {
    if (w.status === 'building') continue;
    const key = edgeKey(w.a, w.b);
    walls.set(key, [...(walls.get(key) ?? []), { gate: w.kind === 'gate', tier: w.tier, enemy: w.front !== null }]);
  }
  const land = withWalls(Object.assign(landOf(terrain, blocked, roads, lanes, burning, damaged, forts), {
    // Frozen lakes: each boat on its own river alone.
    iceLanes: new Set(boats.flatMap((s) => riverLanes(rivers, s.edge))),
  }), walls);
  // Blessed by the water god: every river's banks are travelled the faster.
  const { rows } = await client.query<{ water: string | null }>("SELECT blessings->>'water' AS water FROM worlds WHERE id = $1", [worldId]);
  return rows[0]?.water ? blessLand(land, riverBanks(rivers)) : land;
}

// A hex under water (a lake made): the rivers along its edges run into the
// lake now, and their bridges (standing or being built) go with them.
// Returns how many river edges were drowned.
export async function drownRiversAt(client: DbClient, worldId: number, cell: Hex): Promise<number> {
  const { rowCount } = await client.query('DELETE FROM river_edges WHERE world_id = $1 AND ((aq = $2 AND ar = $3) OR (bq = $2 AND br = $3))', [worldId, cell.q, cell.r]);
  return rowCount ?? 0;
}
