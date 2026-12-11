import { NotFoundError } from '../errors.js';
import type { Resources } from '../sim/resources.js';
import type { PathStep } from '../sim/waves.js';
import type { DbClient } from './pool.js';

export type CaravanKind = 'deliver' | 'fetch' | 'merchant';
export type CaravanStatus = 'outbound' | 'returning' | 'done';

export interface Caravan {
  id: number;
  worldId: number;
  villageId: number;
  // null: the Holy City vault, unless it goes to a fort.
  destinationVillageId: number | null;
  // A fort whose store it fills (a supply route).
  destinationFortId: number | null;
  // A shipyard it brings resources to (a daily event's boat).
  destinationShipyardId: number | null;
  kind: CaravanKind;
  caravans: number;
  cargo: Resources;
  carriedBack: Resources | null;
  status: CaravanStatus;
  path: PathStep[];
  departsAt: Date;
  arrivesAt: Date;
  returnsAt: Date;
  // Troops guarding it (away from their village until it is home).
  escort: Record<string, number>;
  // Set when a camp ambushed it.
  ambush: CaravanAmbush | null;
  // What it brings back from one of its owner's settlements or
  // forts (taken there on arrival, as far as there are).
  retrieve: Resources | null;
  // Hero gear it carries: out (to another player's hero or the Holy City's
  // armory), or home (gear fetched from the armory, or gear that found no
  // taker), into its owner's hero's pack.
  gear: string[];
}

export interface CaravanAmbush {
  campId: number;
  q: number;
  r: number;
  at: string;
  beatenOff: boolean;
  lost: Resources;
  escortLosses: Record<string, number>;
}

interface CaravanRow {
  id: number;
  world_id: number;
  village_id: number;
  destination_village_id: number | null;
  destination_fort_id: number | null;
  destination_shipyard_id: number | null;
  kind: CaravanKind;
  caravans: number;
  cargo: Resources;
  carried_back: Resources | null;
  status: CaravanStatus;
  path: PathStep[];
  departs_at: Date;
  arrives_at: Date;
  returns_at: Date;
  escort: Record<string, number>;
  ambush: CaravanAmbush | null;
  retrieve: Resources | null;
  gear: string[] | null;
}

function fromRow(row: CaravanRow): Caravan {
  return {
    id: row.id,
    worldId: row.world_id,
    villageId: row.village_id,
    destinationVillageId: row.destination_village_id,
    destinationFortId: row.destination_fort_id === null ? null : Number(row.destination_fort_id),
    destinationShipyardId: row.destination_shipyard_id == null ? null : Number(row.destination_shipyard_id),
    kind: row.kind,
    caravans: row.caravans,
    cargo: row.cargo,
    carriedBack: row.carried_back,
    status: row.status,
    path: row.path,
    departsAt: row.departs_at,
    arrivesAt: row.arrives_at,
    returnsAt: row.returns_at,
    escort: row.escort,
    ambush: row.ambush,
    retrieve: row.retrieve ?? null,
    gear: row.gear ?? [],
  };
}

export async function insertCaravan(
  client: DbClient,
  caravan: Omit<Caravan, 'id' | 'carriedBack' | 'status' | 'ambush' | 'retrieve' | 'gear'> & { retrieve?: Resources | null; gear?: string[] },
): Promise<Caravan> {
  const { rows } = await client.query<CaravanRow>(
    `INSERT INTO caravans
       (world_id, village_id, destination_village_id, destination_fort_id, kind, caravans, cargo, path, departs_at, arrives_at, returns_at, escort, destination_shipyard_id, retrieve, gear)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
    [
      caravan.worldId,
      caravan.villageId,
      caravan.destinationVillageId,
      caravan.destinationFortId,
      caravan.kind,
      caravan.caravans,
      JSON.stringify(caravan.cargo),
      JSON.stringify(caravan.path),
      caravan.departsAt,
      caravan.arrivesAt,
      caravan.returnsAt,
      JSON.stringify(caravan.escort),
      caravan.destinationShipyardId,
      caravan.retrieve ? JSON.stringify(caravan.retrieve) : null,
      JSON.stringify(caravan.gear ?? []),
    ],
  );
  return fromRow(rows[0]!);
}

export async function loadCaravan(client: DbClient, id: number): Promise<Caravan> {
  const { rows } = await client.query<CaravanRow>('SELECT * FROM caravans WHERE id = $1', [id]);
  if (!rows[0]) throw new NotFoundError(`Caravan ${id} not found`);
  return fromRow(rows[0]);
}

// On its way home with `carriedBack`, and `gear` for its owner's hero.
export async function markReturning(client: DbClient, id: number, carriedBack: Resources, gear: readonly string[]): Promise<void> {
  await client.query(`UPDATE caravans SET status = 'returning', carried_back = $2, gear = $3 WHERE id = $1`, [
    id,
    JSON.stringify(carriedBack),
    JSON.stringify(gear),
  ]);
}

// A caravan turned on the road: its new road, times and destination, and
// (turned back home) its status and what it carries back.
export async function saveCaravanRoute(client: DbClient, caravan: Caravan): Promise<void> {
  await client.query(
    `UPDATE caravans SET path = $2, arrives_at = $3, returns_at = $4, destination_village_id = $5, status = $6, carried_back = $7, retrieve = $8, gear = $9 WHERE id = $1`,
    [
      caravan.id,
      JSON.stringify(caravan.path),
      caravan.arrivesAt,
      caravan.returnsAt,
      caravan.destinationVillageId,
      caravan.status,
      caravan.carriedBack ? JSON.stringify(caravan.carriedBack) : null,
      caravan.retrieve ? JSON.stringify(caravan.retrieve) : null,
      JSON.stringify(caravan.gear),
    ],
  );
}

export async function markCaravanDone(client: DbClient, id: number): Promise<void> {
  await client.query(`UPDATE caravans SET status = 'done' WHERE id = $1`, [id]);
}

// Caravans of a village still on the road.
export async function caravansOut(client: DbClient, villageId: number): Promise<number> {
  const { rows } = await client.query<{ n: string | null }>(
    `SELECT sum(caravans) AS n FROM caravans WHERE village_id = $1 AND status <> 'done'`,
    [villageId],
  );
  return Number(rows[0]?.n ?? 0);
}

// Trips on the road, plus the most recent finished ones.
export async function listCaravans(client: DbClient, worldId: number, recentDone = 5): Promise<Caravan[]> {
  const { rows } = await client.query<CaravanRow>(
    `(SELECT * FROM caravans WHERE world_id = $1 AND status <> 'done')
     UNION ALL
     (SELECT * FROM caravans WHERE world_id = $1 AND status = 'done' ORDER BY returns_at DESC LIMIT $2)
     ORDER BY departs_at DESC, id DESC`,
    [worldId, recentDone],
  );
  return rows.map(fromRow);
}

// A camp ambushed it: the cargo (or what it carries back) and its escort
// shrink accordingly.
export async function recordAmbush(
  client: DbClient,
  id: number,
  ambush: CaravanAmbush,
  cargo: Resources,
  carriedBack: Resources | null,
  escort: Record<string, number>,
): Promise<void> {
  await client.query('UPDATE caravans SET ambush = $2, cargo = $3, carried_back = $4, escort = $5 WHERE id = $1', [
    id,
    JSON.stringify(ambush),
    JSON.stringify(cargo),
    carriedBack ? JSON.stringify(carriedBack) : null,
    JSON.stringify(escort),
  ]);
}

// Grain on its way into a fort.
export async function grainOnTheWay(client: DbClient, fortId: number): Promise<number> {
  const { rows } = await client.query<{ n: number | null }>(
    `SELECT sum((cargo->>'grain')::double precision) AS n FROM caravans WHERE destination_fort_id = $1 AND status = 'outbound'`,
    [fortId],
  );
  return Number(rows[0]?.n ?? 0);
}
