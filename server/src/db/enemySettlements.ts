// The enemy's settlements (migration 092; scheduler/enemySettlements.ts).
import { hex, type Hex } from '../sim/hex.js';
import type { DbClient } from './pool.js';

export type EnemySettlementStatus = 'standing';

export interface EnemySettlement {
  id: number;
  front: string;
  kind: string;
  band: number;
  cell: Hex;
  status: EnemySettlementStatus;
  garrison: Record<string, number>;
  foundedAt: Date;
  // When it may sally again (null: now).
  sallyReadyAt: Date | null;
  // Sacked by a raid: no garrison or sallies until then (null: never).
  sackedUntil: Date | null;
  // When a raid slew its champion (null: alive, or none).
  championSlainAt: Date | null;
}

interface Row {
  id: string | number;
  front: string;
  kind: string;
  band: number;
  q: number;
  r: number;
  status: EnemySettlementStatus;
  garrison: Record<string, number>;
  founded_at: Date;
  sally_ready_at: Date | null;
  sacked_until: Date | null;
  champion_slain_at: Date | null;
}

export async function listEnemySettlements(client: DbClient, worldId: number): Promise<EnemySettlement[]> {
  const { rows } = await client.query<Row>('SELECT * FROM enemy_settlements WHERE world_id = $1 ORDER BY id', [worldId]);
  return rows.map((r) => ({ id: Number(r.id), front: r.front, kind: r.kind, band: r.band, cell: hex(r.q, r.r), status: r.status, garrison: r.garrison, foundedAt: r.founded_at, sallyReadyAt: r.sally_ready_at, sackedUntil: r.sacked_until ?? null, championSlainAt: r.champion_slain_at ?? null }));
}

export async function insertEnemySettlement(client: DbClient, worldId: number, s: { front: string; kind: string; band: number; cell: Hex; foundedAt: Date }): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    'INSERT INTO enemy_settlements (world_id, front, kind, band, q, r, founded_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [worldId, s.front, s.kind, s.band, s.cell.q, s.cell.r, s.foundedAt],
  );
  return Number(rows[0]!.id);
}

export async function setSallyReady(client: DbClient, id: number, at: Date): Promise<void> {
  await client.query('UPDATE enemy_settlements SET sally_ready_at = $2 WHERE id = $1', [id, at]);
}

export async function setSacked(client: DbClient, id: number, until: Date): Promise<void> {
  await client.query('UPDATE enemy_settlements SET sacked_until = $2 WHERE id = $1', [id, until]);
}

// Whether a raid's sack has left it without a garrison at `at`.
export function sacked(s: EnemySettlement, at: Date): boolean {
  return s.sackedUntil !== null && s.sackedUntil.getTime() > at.getTime();
}

export async function setChampionSlain(client: DbClient, id: number, at: Date): Promise<void> {
  await client.query('UPDATE enemy_settlements SET champion_slain_at = $2 WHERE id = $1 AND champion_slain_at IS NULL', [id, at]);
}
