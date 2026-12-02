// The run's chronicle (sim/grades.ts Moment) and each member's tally of
// what they did, for the epilogue and the run's grade.
import type { Moment } from '../sim/grades.js';
import type { DbClient } from './pool.js';

type MomentInput = Moment extends infer M ? (M extends { at: string } ? Omit<M, 'at'> : never) : never;

export async function addMoment(client: DbClient, worldId: number, moment: MomentInput, at: Date): Promise<void> {
  await client.query('UPDATE worlds SET chronicle = chronicle || $2::jsonb WHERE id = $1', [worldId, JSON.stringify([{ ...moment, at: at.toISOString() }])]);
}

export async function addTally(client: DbClient, worldId: number, accountId: number, key: string, n = 1): Promise<void> {
  await client.query(
    `UPDATE world_members SET tally = tally || jsonb_build_object($3::text, COALESCE((tally->>$3)::numeric, 0) + $4)
     WHERE world_id = $1 AND account_id = $2`,
    [worldId, accountId, key, n],
  );
}
