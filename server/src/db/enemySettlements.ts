// The enemy's settlements (migration 092; scheduler/enemySettlements.ts).
import { hex, hexDistance, type Hex } from '../sim/hex.js';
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

// Sacked, it loses the troops that had fled into it (its garrison) too.
export async function setSacked(client: DbClient, id: number, until: Date): Promise<void> {
  await client.query("UPDATE enemy_settlements SET sacked_until = $2, garrison = '{}'::jsonb WHERE id = $1", [id, until]);
}

// Troops fleeing a battle lost (battle.json rout) join a settlement's
// garrison, on top of its own (sim/enemyForces.ts garrisonOf).
export async function addToGarrison(client: DbClient, id: number, units: Readonly<Record<string, number>>): Promise<void> {
  const { rows } = await client.query<{ garrison: Record<string, number> }>('SELECT garrison FROM enemy_settlements WHERE id = $1 FOR UPDATE', [id]);
  const garrison = { ...(rows[0]?.garrison ?? {}) };
  for (const [unit, n] of Object.entries(units)) if (n > 0) garrison[unit] = (garrison[unit] ?? 0) + n;
  await client.query('UPDATE enemy_settlements SET garrison = $2 WHERE id = $1', [id, JSON.stringify(garrison)]);
}

// Where the enemy's troops flee to from `from`: their front's nearest
// standing settlement, else another front's (ties to the lowest id); null
// when none stands.
export function refugeOf(settlements: readonly EnemySettlement[], front: string, from: Hex, at: Date, except: number | null = null): EnemySettlement | null {
  const open = settlements.filter((s) => s.id !== except && !sacked(s, at));
  const nearest = (list: EnemySettlement[]) => [...list].sort((a, b) => hexDistance(from, a.cell) - hexDistance(from, b.cell) || a.id - b.id)[0];
  return nearest(open.filter((s) => s.front === front)) ?? nearest(open) ?? null;
}

// Whether a raid's sack has left it without a garrison at `at`.
export function sacked(s: EnemySettlement, at: Date): boolean {
  return s.sackedUntil !== null && s.sackedUntil.getTime() > at.getTime();
}

export async function setChampionSlain(client: DbClient, id: number, at: Date): Promise<void> {
  await client.query('UPDATE enemy_settlements SET champion_slain_at = $2 WHERE id = $1 AND champion_slain_at IS NULL', [id, at]);
}
