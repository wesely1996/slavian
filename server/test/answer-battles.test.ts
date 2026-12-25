// A village's garrison set to answer battles nearby (armies.json
// respond.range): when a battle with a horde starts within range, all its
// fighters march out to it (scouts stay home); once it is over they rejoin
// the garrison, unless another battle is on near home: then they go there.
// They don't leave while a horde is coming at their own village.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { loadArmy } from '../src/db/armies.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { loadLand } from '../src/db/rivers.js';
import { getWorld } from '../src/db/worlds.js';
import { afterBattle, callGarrisonHome } from '../src/scheduler/armies.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { hex, hexDistance } from '../src/sim/hex.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const RANGE = data.armies.respond.range;

describe.skipIf(!TEST_DATABASE_URL)('garrisons that answer battles nearby (postgres)', () => {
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

  // Two players on a fixed map; Vid's village moved to within range of
  // Ola's; the first horde on the road, made to march on Ola's village and
  // arrive in 6 game hours.
  async function setUp(name: string) {
    now = new Date('2026-05-01T10:00:00Z');
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = (await call('POST', '/v1/worlds', vid.token, { name, maxPlayers: 2, speed: 10 })).body;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.inviteCode });
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, vid.token)).body;
    const worldId = created.id as number;
    const a = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.account.id);
    const b = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.account.id);
    // Vid's village stands within range of Ola's, on open land.
    const land = await inTransaction(db, (c) => loadLand(c, worldId));
    const taken = new Set(started.villages.map((v: { q: number; r: number }) => `${v.q},${v.r}`));
    const near = [...land.entries()]
      .map(([key, t]) => ({ q: Number(key.split(',')[0]), r: Number(key.split(',')[1]), t }))
      .filter((c) => data.terrain.terrain[c.t]?.moveCost !== null && !taken.has(`${c.q},${c.r}`) && (c.q !== 0 || c.r !== 0))
      .find((c) => hexDistance(hex(c.q, c.r), hex(b.q, b.r)) === 2)!;
    await db.query('UPDATE villages SET q = $2, r = $3 WHERE id = $1', [a.id, near.q, near.r]);
    a.q = near.q;
    a.r = near.r;
    await db.query(`UPDATE villages SET garrison = '{"spearman": 30, "scout": 2}', amounts = jsonb_set(amounts, '{grain}', '1000') WHERE id = $1`, [a.id]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 10, "archer": 10}' WHERE id = $1`, [b.id]);
    const wave = started.waves[0];
    now = new Date(wave.spawnAt);
    await tick(db, now, scheduler);
    const arrives = new Date(now.getTime() + (6 * 3_600_000) / 10);
    await db.query('UPDATE waves SET target_village_id = $2, arrives_at = $3 WHERE id = $1', [wave.id, b.id, arrives]);
    await db.query(`UPDATE scheduled_events SET due_at = $3 WHERE world_id = $1 AND type = 'wave_arrive' AND (payload->>'waveId')::bigint = $2 AND status = 'pending'`, [worldId, wave.id, arrives]);
    const view = async () => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body;
    const fromA = async () => (await view()).armies.filter((x: { homeVillageId: number; status: string }) => x.homeVillageId === a.id && x.status !== 'done');
    return { worldId, vid, ola, a, b, wave, arrives, view, fromA };
  }

  it('is set by the village owner, off by default', async () => {
    const { vid, ola, a, view } = await setUp('Setting');
    expect((await view()).villages.find((v: { id: number }) => v.id === a.id).answerBattles).toBe(false);
    expect((await call('PUT', `/v1/villages/${a.id}/answer`, ola.token, { answer: true })).status).toBe(403);
    expect((await call('PUT', `/v1/villages/${a.id}/answer`, vid.token, { answer: true })).body.answerBattles).toBe(true);
    expect((await view()).villages.find((v: { id: number }) => v.id === a.id).answerBattles).toBe(true);
  });

  it('marches all its fighters to a battle nearby, then back into the garrison', async () => {
    const { worldId, vid, a, b, arrives, view, fromA } = await setUp('Answer');
    // Off: nothing leaves.
    await call('PUT', `/v1/villages/${a.id}/answer`, vid.token, { answer: true });
    now = arrives;
    await tick(db, now, scheduler);
    const battle = (await db.query("SELECT id FROM battles WHERE world_id = $1 AND village_id = $2 AND status = 'ongoing'", [worldId, b.id])).rows[0];
    expect(battle).toBeDefined();
    // Every fighter went (the scouts stayed), to reinforce and come back.
    const [army] = await fromA();
    expect(army).toMatchObject({ orders: 'reinforce', units: { spearman: 30 }, targetVillageId: b.id });
    const home = (await view()).villages.find((v: { id: number }) => v.id === a.id);
    expect(home.garrison.spearman ?? 0).toBe(0);
    expect(home.garrison.scout).toBe(2);
    // There, it fights; after the battle it marches home and rejoins.
    const stored = await inTransaction(db, (c) => loadArmy(c, army.id));
    expect(stored.post).toMatchObject({ villageId: a.id, join: true });
    now = new Date(army.arrivesAt);
    await tick(db, now, scheduler);
    const roundMs = data.battle.roundMinutes * 60_000;
    for (let i = 0; i < 20 && (await db.query("SELECT 1 FROM battles WHERE id = $1 AND status = 'ongoing'", [battle.id])).rows.length; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
    }
    const back = await inTransaction(db, (c) => loadArmy(c, army.id));
    if (back.status !== 'done') {
      expect(back).toMatchObject({ status: 'marching', orders: 'garrison', targetVillageId: a.id });
      now = new Date(back.arrivesAt);
      await tick(db, now, scheduler);
    }
    const after = (await view()).villages.find((v: { id: number }) => v.id === a.id);
    expect((await inTransaction(db, (c) => loadArmy(c, army.id))).status).toBe('done');
    expect(after.garrison.spearman).toBe(back.units.spearman ?? 0);
  });

  it('goes on to another battle near home instead of coming back', async () => {
    const { worldId, vid, a, b, arrives, fromA } = await setUp('Onward');
    await call('PUT', `/v1/villages/${a.id}/answer`, vid.token, { answer: true });
    now = arrives;
    await tick(db, now, scheduler);
    const [army] = await fromA();
    now = new Date(army.arrivesAt);
    await tick(db, now, scheduler);
    // Another battle under way on a hex near home (a horde caught on open ground).
    const land = await inTransaction(db, (c) => loadLand(c, worldId));
    const spot = [...land.entries()]
      .map(([key, t]) => ({ q: Number(key.split(',')[0]), r: Number(key.split(',')[1]), t }))
      .filter((c) => data.terrain.terrain[c.t]?.moveCost !== null && (c.q !== a.q || c.r !== a.r) && (c.q !== b.q || c.r !== b.r) && (c.q !== 0 || c.r !== 0))
      .find((c) => hexDistance(hex(c.q, c.r), hex(a.q, a.r)) === 1)!;
    const second = (await db.query('SELECT id FROM waves WHERE world_id = $1 AND status = $2 ORDER BY id LIMIT 1', [worldId, 'scheduled'])).rows[0];
    await db.query(
      `INSERT INTO battles (world_id, wave_id, village_id, q, r, setup, attacker_stance, attacker_initial, defender_initial, started_at)
       VALUES ($1, $2, NULL, $3, $4, '{}', 'balanced', '{"warrior": 10}', '{}', $5)`,
      [worldId, second.id, spot.q, spot.r, now],
    );
    // Its battle over, it goes there, still bound for home after.
    const fighting = await inTransaction(db, (c) => loadArmy(c, army.id));
    const moved = await inTransaction(db, async (c) => afterBattle(c, data, await getWorld(c, worldId), fighting, now));
    expect(moved).toMatchObject({ status: 'marching', orders: 'hold', targetQ: spot.q, targetR: spot.r });
    expect((await inTransaction(db, (c) => loadArmy(c, army.id))).post).toMatchObject({ villageId: a.id, join: true });
  });

  it('is called home on the road when a horde turns on its village', async () => {
    const { worldId, vid, a, arrives, fromA } = await setUp('Called back');
    await call('PUT', `/v1/villages/${a.id}/answer`, vid.token, { answer: true });
    now = arrives;
    await tick(db, now, scheduler);
    const [army] = await fromA();
    expect(army.status).toBe('marching');
    // On its way, a horde sets out against home.
    now = new Date(now.getTime() + 60_000);
    await inTransaction(db, async (c) => callGarrisonHome(c, data, await getWorld(c, worldId), a.id, now));
    expect(await inTransaction(db, (c) => loadArmy(c, army.id))).toMatchObject({ status: 'marching', orders: 'garrison', targetVillageId: a.id });
  });

  it('stays home while a horde is coming at its own village', async () => {
    const { worldId, vid, a, arrives, fromA } = await setUp('Own');
    await call('PUT', `/v1/villages/${a.id}/answer`, vid.token, { answer: true });
    // A second horde on the road against Vid's own village.
    const second = (await db.query('SELECT id FROM waves WHERE world_id = $1 AND status = $2 ORDER BY id LIMIT 1', [worldId, 'scheduled'])).rows[0];
    await db.query("UPDATE waves SET status = 'marching', target_village_id = $2, arrives_at = $3 WHERE id = $1", [second.id, a.id, new Date(arrives.getTime() + 3_600_000)]);
    now = arrives;
    await tick(db, now, scheduler);
    expect(await fromA()).toEqual([]);
  });
});
