import type { DbClient } from './pool.js';
import type { Donors, Resources } from '../sim/resources.js';

export interface ResearchEntry {
  worldId: number;
  // Who started it (the group's research: everyone gets it).
  accountId: number;
  tech: string;
  // funding: its resources are being gathered (completesAt not yet known).
  status: 'funding' | 'researching' | 'done';
  villageId: number | null;
  startedAt: Date;
  completesAt: Date;
  // What it costs and what the members have sent (null: research from
  // before it was shared, paid when it began).
  cost: Resources | null;
  paid: Resources | null;
  // What each member sent toward it.
  donors: Donors;
}

interface ResearchRow {
  world_id: number;
  account_id: number;
  tech: string;
  status: 'funding' | 'researching' | 'done';
  village_id: number | null;
  started_at: Date;
  completes_at: Date;
  cost: Resources | null;
  paid: Resources | null;
  donors: Donors | null;
}

function fromRow(row: ResearchRow): ResearchEntry {
  return {
    worldId: row.world_id,
    accountId: row.account_id,
    tech: row.tech,
    status: row.status,
    villageId: row.village_id,
    startedAt: row.started_at,
    completesAt: row.completes_at,
    cost: row.cost ?? null,
    paid: row.paid ?? null,
    donors: row.donors ?? {},
  };
}

export async function listResearch(client: DbClient, worldId: number, accountId?: number): Promise<ResearchEntry[]> {
  const { rows } = await client.query<ResearchRow>(
    `SELECT * FROM research WHERE world_id = $1 AND ($2::bigint IS NULL OR account_id = $2)
     ORDER BY account_id, completes_at, tech`,
    [worldId, accountId ?? null],
  );
  return rows.map(fromRow);
}

// A tech the group starts: its resources are gathered first.
export async function insertProject(client: DbClient, entry: Pick<ResearchEntry, 'worldId' | 'accountId' | 'tech' | 'villageId' | 'startedAt' | 'cost'>): Promise<ResearchEntry> {
  const { rows } = await client.query<ResearchRow>(
    `INSERT INTO research (world_id, account_id, tech, status, village_id, started_at, completes_at, cost, paid)
     VALUES ($1, $2, $3, 'funding', $4, $5, $5, $6, $7) RETURNING *`,
    [entry.worldId, entry.accountId, entry.tech, entry.villageId, entry.startedAt, JSON.stringify(entry.cost), JSON.stringify({ wood: 0, stone: 0, grain: 0, iron: 0 })],
  );
  return fromRow(rows[0]!);
}

// What a project has been sent, and (once paid) that it is being researched.
export async function saveProject(client: DbClient, entry: ResearchEntry): Promise<void> {
  await client.query(
    'UPDATE research SET paid = $4, status = $5, completes_at = $6, donors = $7 WHERE world_id = $1 AND account_id = $2 AND tech = $3',
    [entry.worldId, entry.accountId, entry.tech, JSON.stringify(entry.paid), entry.status, entry.completesAt, JSON.stringify(entry.donors)],
  );
}

export async function finishResearch(client: DbClient, worldId: number, accountId: number, tech: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE research SET status = 'done' WHERE world_id = $1 AND account_id = $2 AND tech = $3 AND status = 'researching'`,
    [worldId, accountId, tech],
  );
  return (rowCount ?? 0) > 0;
}

// Research a player's Academies brought in, as of `settledAt` (null: never
// settled yet).
export interface ResearchPoints {
  amount: number;
  settledAt: Date | null;
}

export async function loadResearchPoints(client: DbClient, worldId: number, accountId: number): Promise<ResearchPoints> {
  const { rows } = await client.query<{ research_points: number; research_settled_at: Date | null }>(
    'SELECT research_points, research_settled_at FROM world_members WHERE world_id = $1 AND account_id = $2',
    [worldId, accountId],
  );
  return { amount: rows[0]?.research_points ?? 0, settledAt: rows[0]?.research_settled_at ?? null };
}

export async function saveResearchPoints(client: DbClient, worldId: number, accountId: number, points: ResearchPoints): Promise<void> {
  await client.query('UPDATE world_members SET research_points = $3, research_settled_at = $4 WHERE world_id = $1 AND account_id = $2', [
    worldId,
    accountId,
    points.amount,
    points.settledAt,
  ]);
}

// A tech waiting behind the one under way (research.json queueMax), paid
// in full when queued: resources from `villageId`, embers from `accountId`.
export interface QueuedTech {
  id: number;
  worldId: number;
  accountId: number;
  villageId: number | null;
  tech: string;
  cost: Resources;
  embers: number;
  queuedAt: Date;
}

export async function listResearchQueue(client: DbClient, worldId: number): Promise<QueuedTech[]> {
  const { rows } = await client.query<QueuedTech>(
    `SELECT id::int AS id, world_id::int AS "worldId", account_id::int AS "accountId", village_id::int AS "villageId", tech, cost, embers, queued_at AS "queuedAt"
     FROM research_queue WHERE world_id = $1 ORDER BY id`,
    [worldId],
  );
  return rows;
}

export async function insertQueuedTech(client: DbClient, entry: Omit<QueuedTech, 'id'>): Promise<QueuedTech> {
  const { rows } = await client.query<{ id: number }>(
    'INSERT INTO research_queue (world_id, account_id, village_id, tech, cost, embers, queued_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id::int AS id',
    [entry.worldId, entry.accountId, entry.villageId, entry.tech, JSON.stringify(entry.cost), entry.embers, entry.queuedAt],
  );
  return { ...entry, id: rows[0]!.id };
}

export async function deleteQueuedTech(client: DbClient, id: number): Promise<void> {
  await client.query('DELETE FROM research_queue WHERE id = $1', [id]);
}
