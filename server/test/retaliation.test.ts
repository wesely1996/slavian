// Retaliation hordes (raids.json retaliation): a raid that won a battle
// draws a horde of the raided front, setting out with the next horde due at
// least leadHours ahead, against the village the raid came from, sized
// from the raiding army's power by the front's hatred. In a field battle it
// fights as one with another horde on the hex, and after it each goes its
// own way with its share of the survivors.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import type { Army, ArmyRaid } from '../src/db/armies.js';
import { insertBattle, loadBattle } from '../src/db/battles.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { listActiveWaves, loadWave, markBattling, markMarching, type Wave } from '../src/db/waves.js';
import { getWorld } from '../src/db/worlds.js';
import { releaseJoined } from '../src/scheduler/field.js';
import { handlers } from '../src/scheduler/handlers.js';
import { joinHordeBattle } from '../src/scheduler/horde.js';
import { provokeRetaliation } from '../src/scheduler/retaliation.js';
import { tick } from '../src/scheduler/worker.js';
import { hordePower } from '../src/sim/difficulty.js';
import { hex } from '../src/sim/hex.js';
import { armyPower, hitsPower, hordeOfPower, retaliationHits, retaliationShare } from '../src/sim/retaliation.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const rules = data.raids.retaliation;

describe('retaliation hordes', () => {
  it('come 50% to 150% as strong as the raid, by the front hatred up to 200%', () => {
    expect(retaliationShare(data, 0)).toBeCloseTo(rules.minShare);
    expect(retaliationShare(data, 1)).toBeCloseTo(1);
    expect(retaliationShare(data, 2)).toBeCloseTo(rules.maxShare);
    expect(retaliationShare(data, 5)).toBeCloseTo(rules.maxShare);
  });

  it('are called down more surely the more battles a raid wins, and always at the deepest stronghold', () => {
    // The chance per battle won climbs to 1 by the deepest raid's last battle.
    expect(rules.chanceStep * (data.raids.maxDepth + 1)).toBeCloseTo(1);
    const field = { won: true, stronghold: false };
    const stronghold = { won: true, stronghold: true };
    const never = () => 0.999;
    const always = () => 0;
    // Unlucky rolls: only the deepest stronghold hits.
    expect(retaliationHits(data, [field, field, field, stronghold], true, never)).toBe(1);
    expect(retaliationHits(data, [field, stronghold], false, never)).toBe(0);
    // A 4th battle won anywhere is a sure hit (4 x 25%).
    expect(retaliationHits(data, [field, field, field, field], false, never)).toBe(1);
    // Lucky ones: every battle won hits; battles lost roll nothing.
    expect(retaliationHits(data, [field, { won: false, stronghold: false }, field], false, always)).toBe(2);
    // The k-th battle won hits with k x chanceStep: the 2nd at 50%.
    expect(retaliationHits(data, [field, field], false, (() => { const rolls = [0.9, 0.49]; return () => rolls.shift()!; })())).toBe(1);
    expect(retaliationHits(data, [field, field], false, (() => { const rolls = [0.9, 0.51]; return () => rolls.shift()!; })())).toBe(0);
    // Each hit after the first: powerStep stronger.
    expect(hitsPower(data, 100, 0)).toBe(0);
    expect(hitsPower(data, 100, 1)).toBeCloseTo(100);
    expect(hitsPower(data, 100, 3)).toBeCloseTo(100 * (1 + 2 * rules.powerStep));
  });

  it('are made of the front troops, about as strong as asked', () => {
    const power = armyPower(data, { spearman: 40 });
    const horde = hordeOfPower(data, 'south', 3, 7, 1, power);
    expect(Object.keys(horde).length).toBeGreaterThan(0);
    expect(hordePower(data, 'south', horde) / power).toBeGreaterThan(0.85);
    expect(hordePower(data, 'south', horde) / power).toBeLessThan(1.15);
    expect(hordeOfPower(data, 'south', 3, 7, 1, 0)).toEqual({});
  });
});

describe.skipIf(!TEST_DATABASE_URL)('retaliation hordes (postgres)', () => {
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

  async function startWorld(name: string) {
    now = new Date('2026-05-01T10:00:00Z');
    const { token, account } = (await call('POST', '/v1/auth/guest', undefined, { displayName: name })).body;
    const created = (await call('POST', '/v1/worlds', token, { name, maxPlayers: 1, speed: 10 })).body;
    // A fixed map (seed set before the run starts): on some maps the first
    // horde takes the undefended Holy City and the run is lost, which stops
    // the world.
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body;
    const world = await inTransaction(db, (c) => getWorld(c, created.id));
    return { world, village: started.villages[0] as { id: number }, accountId: (account?.id ?? started.villages[0].ownerAccountId) as number };
  }

  // A raid turning for home (only what provokeRetaliation reads).
  function raider(world: { id: number }, villageId: number, accountId: number, raid: Partial<ArmyRaid>): Army {
    // It won the stronghold of a raid of the full depth: sure to call one down.
    const won = { stage: data.raids.maxDepth + 1, name: 'Stronghold', stronghold: true, won: true, battleId: 0, kills: 5, lost: 1 };
    return {
      id: 1,
      worldId: world.id,
      ownerAccountId: accountId,
      homeVillageId: villageId,
      units: { spearman: 30 },
      raid: { front: 'south', depth: data.raids.maxDepth, stage: data.raids.maxDepth + 1, battles: [won], finds: [], power: armyPower(data, { spearman: 40 }), ...raid },
    } as unknown as Army;
  }

  const retaliations = async (worldId: number): Promise<Wave[]> =>
    (await inTransaction(db, (c) => listActiveWaves(c, worldId))).filter((w) => w.errand?.kind === 'retaliation');
  const hordes = async (worldId: number): Promise<Wave[]> =>
    (await inTransaction(db, (c) => listActiveWaves(c, worldId))).filter((w) => w.bandOf === null && w.errand === null && !w.ritual).sort((a, b) => a.spawnAt.getTime() - b.spawnAt.getTime() || a.id - b.id);

  it('sets out with the next horde far enough ahead, against the raid village, once per raid', async () => {
    const { world, village, accountId } = await startWorld('Avenged');
    const [first, second] = await hordes(world.id);
    // The first horde sets out within the lead: the retaliation goes with the second.
    const leadMs = (rules.leadHours * 3_600_000) / world.speed;
    now = new Date(first!.spawnAt.getTime() - leadMs / 2);
    // No battle won, a strike, or a raid that has drawn one already: none.
    const lost = raider(world, village.id, accountId, {});
    lost.raid!.battles = [{ ...lost.raid!.battles[0]!, won: false }];
    await inTransaction(db, (c) => provokeRetaliation(c, data, world, lost, now));
    await inTransaction(db, (c) => provokeRetaliation(c, data, world, raider(world, village.id, accountId, { waveId: first!.id }), now));
    await inTransaction(db, (c) => provokeRetaliation(c, data, world, raider(world, village.id, accountId, { retaliated: true }), now));
    expect(await retaliations(world.id)).toEqual([]);

    await inTransaction(db, (c) => provokeRetaliation(c, data, world, raider(world, village.id, accountId, {}), now));
    const [one] = await retaliations(world.id);
    expect(one!.bandOf).toBe(second!.id);
    expect(one!.spawnAt.getTime()).toBe(second!.spawnAt.getTime());
    expect(one!.front).toBe('south');
    expect(one!.errand).toMatchObject({ kind: 'retaliation', target: village.id, raider: accountId });
    const power = armyPower(data, { spearman: 40 });
    expect(hordePower(data, 'south', one!.composition) / (power * rules.minShare)).toBeCloseTo(1, 0);

    // A second raid from the same village joins it: one horde, twice the power.
    await inTransaction(db, (c) => provokeRetaliation(c, data, world, raider(world, village.id, accountId, {}), now));
    const merged = await retaliations(world.id);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.errand!.power).toBeCloseTo(2 * power);

    // As it sets out the front's hatred makes it stronger; it marches on the village.
    // (The first horde sets out before it, and would take the hatred if it were the South's.)
    now = new Date(second!.spawnAt.getTime() - 1000);
    for (let i = 0; i < 5; i++) await tick(db, now, scheduler);
    await db.query(`UPDATE worlds SET hatred = jsonb_build_object('south', 2) WHERE id = $1`, [world.id]);
    // (Its horde may have been put off meanwhile: it waits for it.)
    let out = await inTransaction(db, (c) => loadWave(c, one!.id));
    for (let i = 0; i < 4 && out.status === 'scheduled'; i++) {
      now = new Date(Math.max(now.getTime(), out.spawnAt.getTime()) + 1000);
      for (let j = 0; j < 5; j++) await tick(db, now, scheduler);
      out = await inTransaction(db, (c) => loadWave(c, one!.id));
    }
    expect(out.spawnAt.getTime()).toBe((await inTransaction(db, (c) => loadWave(c, second!.id))).spawnAt.getTime());
    expect(out.status).toBe('marching');
    // The raid's village, or (razed meanwhile by the first horde) the raider's other one.
    const aimed = (await db.query('SELECT owner_account_id, ruin FROM villages WHERE id = $1', [out.targetVillageId])).rows[0];
    expect(Number(aimed.owner_account_id)).toBe(accountId);
    expect(aimed.ruin).toBeNull();
    expect(out.errand!.target).toBe(out.targetVillageId);
    expect(hordePower(data, 'south', out.composition) / (2 * power * rules.maxShare)).toBeCloseTo(1, 0);
  });

  it('carries the dark blessings of its own front, not of the horde it sets out with', async () => {
    const { world, village, accountId } = await startWorld('Own gods');
    await db.query("UPDATE worlds SET difficulty = 'duke' WHERE id = $1", [world.id]);
    const [first, second] = await hordes(world.id);
    // The horde it goes with is the North's, blessed by the North's demons.
    await db.query(`UPDATE waves SET front = 'north', blessings = '{viy,likho}' WHERE id = ANY($1)`, [[first!.id, second!.id]]);
    now = new Date(first!.spawnAt.getTime() - (rules.leadHours * 3_600_000) / world.speed / 2);
    const duke = await inTransaction(db, (c) => getWorld(c, world.id));
    await inTransaction(db, (c) => provokeRetaliation(c, data, duke, raider(duke, village.id, accountId, {}), now));
    const [one] = await retaliations(world.id);
    expect(one!.front).toBe('south');
    expect(one!.blessings).toHaveLength(data.difficulty.presets.duke.blessings);
    for (const id of one!.blessings) expect(data.difficulty.hordeBlessings[id]!.fronts).toContain('south');
  });

  it('fights as one with a horde on the hex, then takes its share and goes its own way', async () => {
    const { world, village } = await startWorld('Side by side');
    const [host, other] = await hordes(world.id);
    const cell = hex(3, 0);
    const path = (id: number) => [{ q: 5, r: 0, atMs: 0 }, { q: 4, r: 0, atMs: 60_000 }, { q: 3, r: 0, atMs: 120_000 }, { q: 2, r: 0, atMs: 180_000 }, { q: 1, r: id % 2, atMs: 240_000 }];
    const spawnAt = host!.spawnAt;
    for (const w of [host!, other!]) {
      await db.query('UPDATE waves SET spawn_at = $2 WHERE id = $1', [w.id, spawnAt]);
      await inTransaction(db, (c) => markMarching(c, w.id, { spawn: hex(5, 0), targetVillageId: village.id, path: path(w.id), arrivesAt: new Date(spawnAt.getTime() + 240_000) }));
    }
    // The second is a retaliation.
    await db.query(`UPDATE waves SET errand = $2, band_of = $3, composition = '{"raider": 10}' WHERE id = $1`, [other!.id, JSON.stringify({ kind: 'retaliation', target: village.id, raider: 1, power: 100 }), host!.id]);
    await db.query(`UPDATE waves SET composition = '{"raider": 30}' WHERE id = $1`, [host!.id]);
    const at = new Date(spawnAt.getTime() + 120_000);
    const battle = await inTransaction(db, async (c) => {
      await markBattling(c, host!.id);
      return insertBattle(c, { worldId: world.id, waveId: host!.id, villageId: null, q: cell.q, r: cell.r, attackerStance: 'balanced', attackerInitial: { raider: 30 }, defenderInitial: { spearman: 10 }, startedAt: at });
    });
    const fresh = world;
    expect(await inTransaction(db, async (c) => joinHordeBattle(c, data, fresh, await loadWave(c, other!.id), cell, at, true))).toBe(true);
    const joined = await inTransaction(db, (c) => loadBattle(c, battle.id));
    expect(joined.attackerInitial).toEqual({ raider: 40 });
    expect(joined.setup.joined).toEqual([{ waveId: other!.id, units: { raider: 10 } }]);
    expect((await inTransaction(db, (c) => loadWave(c, host!.id))).composition).toEqual({ raider: 40 });
    expect((await inTransaction(db, (c) => loadWave(c, other!.id))).status).toBe('battling');

    // The horde broke through with 20 left: a quarter of them go on with the retaliation.
    const rest = await inTransaction(db, (c) => releaseJoined(c, data, fresh, joined.setup.joined!, joined.attackerInitial, { raider: 20 }, false, cell, new Date(at.getTime() + 600_000)));
    expect(rest).toEqual({ raider: 15 });
    const after = await inTransaction(db, (c) => loadWave(c, other!.id));
    expect(after.status).toBe('marching');
    expect(after.composition).toEqual({ raider: 5 });
    expect(after.path!.at(-1)).toMatchObject({ q: 1, r: other!.id % 2 });
  });
});
