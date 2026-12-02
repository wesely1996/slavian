// Unlocks on a world (sim/unlocks.ts): an army home from an enemy
// stronghold unlocks the group's elite troops, once; a run from before the
// unlocks has everything unlocked.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import type { Army } from '../src/db/armies.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { bringStrongholdHome } from '../src/scheduler/armies.js';
import { handlers } from '../src/scheduler/handlers.js';
import { refreshBonuses } from '../src/scheduler/research.js';
import { ELITE_KEY } from '../src/sim/unlocks.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };

describe.skipIf(!TEST_DATABASE_URL)('unlocks (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  const now = new Date('2026-05-01T10:00:00Z');

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
    app = await buildApp({ db, scheduler, clock: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await cleanup?.();
  });

  it('unlocks the elite for an army home from a stronghold, and everything in a run from before', async () => {
    const call = async (method: string, url: string, token?: string, body?: unknown) => {
      const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
      return res.json();
    };
    const { token, account } = await call('POST', '/v1/auth/guest', undefined, { displayName: 'Mila' });
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const world = await call('POST', '/v1/worlds', token, { name: 'Alone', solo: true, speed: 10, clan, hero: 'vasilisa' });
    const bonuses = async () => (await call('GET', `/v1/worlds/${world.id}`, token)).villages[0].bonuses as Record<string, number>;
    expect((await bonuses())[ELITE_KEY]).toBeUndefined();
    expect((await bonuses()).buildLevelCap).toBeUndefined();

    await inTransaction(db, async (client) => {
      const w = await getWorld(client, world.id);
      await bringStrongholdHome(client, scheduler.data, w, { ownerAccountId: account.id } as Army, now);
      // Only once.
      await bringStrongholdHome(client, scheduler.data, await getWorld(client, world.id), { ownerAccountId: account.id } as Army, now);
    });
    expect((await bonuses())[ELITE_KEY]).toBe(1);
    const inbox = (await call('GET', `/v1/worlds/${world.id}/notifications`, token)).notifications as { title: string }[];
    expect(inbox.filter((n) => n.title === "The stronghold's secrets")).toHaveLength(1);

    // A run from before the unlocks: everything.
    await db.query('UPDATE worlds SET legacy_unlocks = true WHERE id = $1', [world.id]);
    await inTransaction(db, async (client) => refreshBonuses(client, scheduler.data, await getWorld(client, world.id), [account.id], now));
    const all = await bonuses();
    expect(all.buildLevelCap).toBe(4);
    expect(all['unlock.barracks']).toBe(1);
  });
});
