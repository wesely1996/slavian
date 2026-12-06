// Armies at the enemy's walls: an army whose road breaks through them
// (sim/crossing.ts) comes up to each as it reaches the hex before it
// (army_wall, scheduler/raids.ts): a siege with a garrison or a war band
// behind it, else it breaks the wall down and marches on.
import { z } from 'zod';
import type { Army } from '../db/armies.js';
import type { DbClient } from '../db/pool.js';
import type { World } from '../db/worlds.js';
import { reversedRoute } from '../sim/logistics.js';
import { hex } from '../sim/hex.js';
import { edgeKey, type Land } from '../sim/land.js';
import { scheduleEvent } from './events.js';

export const armyWallPayload = z.object({ armyId: z.number().int(), q: z.number().int(), r: z.number().int(), atMs: z.number() });
export type ArmyWallPayload = z.infer<typeof armyWallPayload>;

// The road an army on the march (or coming home) walks, and when it set out on it.
export function roadOf(army: Army): { road: Army['path']; base: Date } {
  const returning = army.status === 'returning';
  return { road: returning ? reversedRoute(army.path) : army.path, base: returning ? army.leavesAt! : army.departsAt };
}

// Plans the army's sieges at every enemy wall still ahead on its road
// (`land`, the land it was routed over), once each.
export async function planArmyWalls(client: DbClient, world: World, army: Army, land: Land, at: Date): Promise<void> {
  if (!land.walls?.size) return;
  const { road, base } = roadOf(army);
  for (let i = 1; i < road.length; i++) {
    const prev = road[i - 1]!;
    const step = road[i]!;
    const due = new Date(base.getTime() + prev.atMs + 1);
    if (due.getTime() < at.getTime()) continue;
    if (!land.walls.get(edgeKey(hex(prev.q, prev.r), hex(step.q, step.r)))?.some((w) => w.enemy)) continue;
    const payload: ArmyWallPayload = { armyId: army.id, q: step.q, r: step.r, atMs: step.atMs };
    const { rows } = await client.query(
      `SELECT 1 FROM scheduled_events
       WHERE world_id = $1 AND type = 'army_wall' AND status = 'pending' AND due_at = $2 AND payload @> $3::jsonb`,
      [world.id, due, JSON.stringify(payload)],
    );
    if (rows.length) continue;
    await scheduleEvent(client, world.id, due, 'army_wall', payload);
  }
}
