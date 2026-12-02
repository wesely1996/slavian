// Ritual Night in three watches (bridge.json ritualNight.watches): the
// group chooses its hour; at dusk a horde from every front, at midnight
// each front's leader with its great host (the Avatar too, if it ever
// rose), at dawn a horde only from the fronts whose great host still
// stands; won only after the dawn.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { callRitualNight } from '../src/scheduler/ritual.js';
import { tick } from '../src/scheduler/worker.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const HOUR = 3_600_000;
const SPEED = 10;

describe.skipIf(!TEST_DATABASE_URL)('Ritual Night in three watches (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  let now = new Date('2026-05-01T10:00:00Z');

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
    app = await buildApp({ db, scheduler, clock: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await cleanup?.();
  });

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: res.statusCode, body: res.json() };
  }
  const ritualWaves = async (worldId: number, watch: string) =>
    (await db.query<{ id: number; front: string; leader_id: number | null; composition: Record<string, number> }>(
      'SELECT id, front, leader_id, composition FROM waves WHERE world_id = $1 AND ritual AND watch = $2 ORDER BY id', [worldId, watch])).rows;

  it('lets the group set its hour, then comes in three watches', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Dobrava' })).body;
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const created = (await call('POST', '/v1/worlds', token, { name: 'Night', solo: true, speed: SPEED, clan, hero: 'vasilisa' })).body;
    const id = created.id as number;
    await db.query("DELETE FROM scheduled_events WHERE world_id = $1 AND status = 'pending'", [id]);
    await db.query("UPDATE waves SET status = 'dispersed' WHERE world_id = $1", [id]);
    // The Avatar rose once in this run, on the first front.
    const world = await inTransaction(db, (c) => getWorld(c, id));
    const front = world.activeFronts[0]!;
    await db.query(
      `INSERT INTO waves (world_id, index, front, threat, stance, composition, spawn_at, initial, status, errand, band_of)
       VALUES ($1, 0, $2, 'Severe', 'offensive', '{}', $3, '{}', 'defeated', '{"kind":"avatar","target":null}',
               (SELECT id FROM waves WHERE world_id = $1 ORDER BY id LIMIT 1))`,
      [id, front, now],
    );

    await inTransaction(db, async (c) => callRitualNight(c, scheduler.data, await getWorld(c, id), now));
    let view = (await call('GET', `/v1/worlds/${id}`, token)).body;
    expect(view.ritualWatch).toBe('called');
    expect(view.ritualCalledAt).toBe(now.toISOString());

    // Too soon, too late, then a fine hour: 10 game hours on.
    const at = (hours: number) => new Date(now.getTime() + (hours * HOUR) / SPEED).toISOString();
    expect((await call('POST', `/v1/worlds/${id}/ritual/hour`, token, { at: at(0.5) })).body.message).toMatch(/Too soon/);
    expect((await call('POST', `/v1/worlds/${id}/ritual/hour`, token, { at: at(30) })).body.message).toMatch(/Too late/);
    view = (await call('POST', `/v1/worlds/${id}/ritual/hour`, token, { at: at(10) })).body;
    expect(view.ritualAt).toBe(at(10));
    const start = new Date(at(10)).getTime();

    // The old hour (6 h) passes: nothing yet.
    now = new Date(now.getTime() + (7 * HOUR) / SPEED);
    await tick(db, now, scheduler);
    expect(await ritualWaves(id, 'dusk')).toHaveLength(0);

    const watches = scheduler.data.bridge.ritualNight.watches;
    const reach = async (watch: 'dusk' | 'midnight' | 'dawn') => {
      now = new Date(start + (watches[watch].atHours * HOUR) / SPEED + 1000);
      await tick(db, now, scheduler);
    };
    // Dusk: a horde from every front.
    await reach('dusk');
    expect(await ritualWaves(id, 'dusk')).toHaveLength(world.activeFronts.length);
    await db.query("UPDATE waves SET status = 'defeated' WHERE world_id = $1 AND watch = 'dusk'", [id]);

    // Midnight: every front's leader at the head of its great host, the
    // Avatar with the first front's.
    await reach('midnight');
    const great = await ritualWaves(id, 'midnight');
    expect(great).toHaveLength(world.activeFronts.length);
    for (const host of great) expect(host.leader_id).not.toBeNull();
    const avatar = scheduler.data.events.kinds.ritual.avatar;
    expect(great.find((h) => h.front === front)!.composition[avatar]).toBe(1);
    expect(great.filter((h) => h.front !== front).every((h) => !h.composition[avatar])).toBe(true);
    // Not won before the dawn, even with nothing left on the board.
    await db.query("UPDATE waves SET status = 'defeated' WHERE world_id = $1 AND watch = 'midnight' AND front = $2", [id, front]);
    await db.query("UPDATE waves SET status = 'settled' WHERE world_id = $1 AND watch = 'midnight' AND front <> $2", [id, front]);

    // Dawn: only the fronts whose great host was not beaten.
    await reach('dawn');
    const dawn = await ritualWaves(id, 'dawn');
    expect(dawn.map((h) => h.front).sort()).toEqual(world.activeFronts.filter((f) => f !== front).sort());
    expect((await db.query("SELECT 1 FROM notifications WHERE world_id = $1 AND title = 'Broken before dawn'", [id])).rows).toHaveLength(1);
    expect((await inTransaction(db, (c) => getWorld(c, id))).status).toBe('running');

    // All beaten: won.
    await db.query("UPDATE waves SET status = 'defeated' WHERE world_id = $1 AND ritual", [id]);
    now = new Date(now.getTime() + (2 * HOUR) / SPEED);
    await tick(db, now, scheduler);
    expect((await inTransaction(db, (c) => getWorld(c, id))).status).toBe('won');
  });
});
