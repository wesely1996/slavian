// The runs an account took part in that are over (won or lost): its
// chronicle across runs, each with its badge (sim/grades.ts).
import type { DbClient } from './pool.js';

export interface PastRun {
  worldId: number;
  name: string;
  difficulty: string;
  status: 'won' | 'lost';
  victory: 'full' | 'lesser' | null;
  grade: number | null;
  oaths: string[];
  oathsKept: string[];
  solo: boolean;
  startedAt: Date | null;
  endedAt: Date | null;
  speed: number;
}

export async function pastRuns(client: DbClient, accountId: number, limit = 50): Promise<PastRun[]> {
  const { rows } = await client.query<PastRun>(
    `SELECT w.id AS "worldId", w.name, w.difficulty, w.status, w.victory, w.grade, w.oaths, COALESCE(w.oaths_kept, '{}') AS "oathsKept",
            w.solo, w.started_at AS "startedAt", w.ended_at AS "endedAt", w.speed
     FROM worlds w JOIN world_members m ON m.world_id = w.id
     WHERE m.account_id = $1 AND w.status IN ('won', 'lost')
     ORDER BY w.ended_at DESC NULLS LAST, w.id DESC
     LIMIT $2`,
    [accountId, limit],
  );
  return rows;
}
