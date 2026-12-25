// A support army told to come home once done that reaches the village
// before the horde does: it stands with the garrison, fights the battle
// when it comes, then marches home. If the horde turns away instead, it
// comes home once the horde would have arrived.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };

describe.skipIf(!TEST_DATABASE_URL)('support that comes home when done (postgres)', () => {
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
  const guest = async (displayName: string) => (await call('POST', '/v1/auth/guest', undefined, { displayName })).body as { token: string; account: { id: number } };

  // Two players; a horde out on the road, made to march on Ola's village
  // (or the Holy City) and to arrive in 6 game hours; `send` sends Vid's
  // spearmen to help there, coming home when done.
  async function world(name: string, holy: boolean) {
    now = new Date('2026-05-01T10:00:00Z');
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = (await call('POST', '/v1/worlds', vid.token, { name, maxPlayers: 2, speed: 10 })).body;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.inviteCode });
    // A fixed map (seed set before the run starts), so the roads and the
    // hordes are the same every time.
    await db.query('UPDATE worlds SET seed = $2 WHERE id = $1', [created.id, 7]);
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, vid.token)).body;
    const a = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.account.id);
    const b = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.account.id);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 40}', amounts = jsonb_set(amounts, '{grain}', '1000') WHERE id = $1`, [a.id]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 10, "archer": 10}' WHERE id = $1`, [b.id]);
    const wave = started.waves[0];
    now = new Date(wave.spawnAt);
    await tick(db, now, scheduler);
    const arrives = new Date(now.getTime() + (6 * 3_600_000) / 10);
    await db.query('UPDATE waves SET target_village_id = $2, arrives_at = $3 WHERE id = $1', [wave.id, holy ? null : b.id, arrives]);
    await db.query(`UPDATE scheduled_events SET due_at = $3 WHERE world_id = $1 AND type = 'wave_arrive' AND (payload->>'waveId')::bigint = $2 AND status = 'pending'`, [created.id, wave.id, arrives]);
    const worldId = created.id as number;
    const send = async () => (await call('POST', `/v1/villages/${a.id}/armies`, vid.token, holy
      ? { target: { q: 0, r: 0 }, units: { spearman: 20 }, orders: 'hold', returnHome: true }
      : { targetVillageId: b.id, units: { spearman: 20 }, orders: 'support', returnHome: true })).body.army as { id: number; arrivesAt: string };
    const armyOf = async (id: number) => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body.armies.find((x: { id: number }) => x.id === id);
    return { worldId, a, b, wave, arrives, send, armyOf };
  }

  // Support for Ola's village sent at once, there before the horde.
  async function setUp(name: string) {
    const w = await world(name, false);
    const sent = await w.send();
    expect(new Date(sent.arrivesAt).getTime()).toBeLessThan(w.arrives.getTime());
    return { ...w, sent, army: () => w.armyOf(sent.id) };
  }

  it('waits for the horde, fights beside the garrison, then comes home', async () => {
    const { worldId, b, arrives, sent, army } = await setUp('Help');
    // There before the horde: it stays (it used to turn straight back).
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    expect(await army()).toMatchObject({ status: 'stationed', orders: 'support', returnHome: true });
    // The horde comes: it fights.
    now = arrives;
    await tick(db, now, scheduler);
    const battle = (await db.query('SELECT id, defender_initial FROM battles WHERE world_id = $1 AND village_id = $2', [worldId, b.id])).rows[0];
    expect(battle.defender_initial).toMatchObject({ spearman: 30, archer: 10 });
    expect((await army()).status).toBe('engaged');
    // The battle over, it marches home (or none are left).
    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    for (let i = 0; i < 20 && (await db.query("SELECT 1 FROM battles WHERE id = $1 AND status = 'ongoing'", [battle.id])).rows.length; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
    }
    expect(['returning', 'done']).toContain((await army()).status);
  });

  it('comes home if the horde turns away', async () => {
    const { a, wave, arrives, sent, army } = await setUp('Spared');
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    expect((await army()).status).toBe('stationed');
    // The horde goes for Vid's own village instead.
    await db.query('UPDATE waves SET target_village_id = $2 WHERE id = $1', [wave.id, a.id]);
    now = new Date(arrives.getTime() + 2000);
    await tick(db, now, scheduler);
    expect((await army()).status).toBe('returning');
  });

  const holyBattle = async (worldId: number) =>
    (await db.query("SELECT id, status FROM battles WHERE world_id = $1 AND village_id IS NULL AND q = 0 AND r = 0 ORDER BY id DESC LIMIT 1", [worldId])).rows[0];

  it('joins a battle under way at the Holy City, then comes home', async () => {
    const { worldId, arrives, send, armyOf } = await world('Holy fight', true);
    // The horde is at the Holy City first, its battle on.
    now = arrives;
    await tick(db, now, scheduler);
    expect((await holyBattle(worldId))?.status).toBe('ongoing');
    const sent = await send();
    // Keep the battle going until the army gets there.
    await db.query("UPDATE battles SET status = 'ongoing' WHERE world_id = $1 AND village_id IS NULL", [worldId]);
    now = new Date(sent.arrivesAt);
    await db.query("UPDATE scheduled_events SET due_at = $2 WHERE world_id = $1 AND type = 'battle_round' AND status = 'pending'", [worldId, new Date(now.getTime() + 60_000)]);
    await tick(db, now, scheduler);
    // It joins (it used to turn straight back).
    expect((await armyOf(sent.id)).status).toBe('engaged');
  });

  it('waits at the Holy City for a horde on its way', async () => {
    const { worldId, arrives, send, armyOf } = await world('Holy wait', true);
    const sent = await send();
    expect(new Date(sent.arrivesAt).getTime()).toBeLessThan(arrives.getTime());
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    expect((await armyOf(sent.id)).status).toBe('stationed');
    now = arrives;
    await tick(db, now, scheduler);
    expect((await armyOf(sent.id)).status).toBe('engaged');
  });

  it('with no horde coming, turns straight back as before', async () => {
    const { wave, sent, army } = await setUp('Quiet');
    await db.query("UPDATE waves SET status = 'dispersed' WHERE id = $1", [wave.id]);
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    expect((await army()).status).toBe('returning');
  });
});
