import { hordePower, unitPower } from '../src/sim/difficulty.js';
import { searchMs } from '../src/sim/sites.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/api/app.js';
import { LiveHub } from '../src/api/live.js';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { pushPending } from '../src/push/worker.js';
import { total } from '../src/sim/battle.js';
import { hex, hexDistance, neighbors } from '../src/sim/hex.js';
import { gainXp, newHero, rosterBonuses } from '../src/sim/heroes.js';
import { dangerBoost, questXp } from '../src/sim/quests.js';
import { roadRoute } from '../src/sim/logistics.js';
import { activeFrontsFor, radiusFor, startSitesFor } from '../src/sim/mapgen.js';
import { loadLand } from '../src/db/rivers.js';
import { encodeTerrain, loadHexes } from '../src/db/worlds.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
// These worlds run on random seeds for days: the rare cultists' ritual
// (events.json ritual) would now and then loose the Avatar of Černobog on
// them. cultists-scenario plays it out.
scheduler.data.events.kinds.ritual.weight = 0;

// The Holy City counts as the nearest settlement, so in these small worlds a
// horde may go for it first; tests of fights at a village put it further off.
const villagesFirst = (body: () => Promise<void>) => async () => {
  const was = scheduler.data.horde.holyCityExtraCost;
  scheduler.data.horde.holyCityExtraCost = 100;
  try {
    await body();
  } finally {
    scheduler.data.horde.holyCityExtraCost = was;
  }
};

// A spearman's grain an hour under Dobrynya, the hero of anyone who doesn't pick.
// A spearman at home, on garrison rations, at world speed 10.
const DOBRYNYA_UPKEEP = 10 * (1 + rosterBonuses(loadGameData(), 'dobrynya').upkeep!) * loadGameData().armies.supply.garrisonUpkeep;

describe.skipIf(!TEST_DATABASE_URL)('api (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  let live: LiveHub;
  let baseUrl: string;
  let now = new Date('2026-05-01T10:00:00Z');
  const clock = () => now;
  // Changes one hex of a world's stored map.
  const setTerrain = async (worldId: number, cell: { q: number; r: number }, terrain: string) => {
    const client = await db.connect();
    try {
      const cells = (await loadHexes(client, worldId)).map(([q, r, t]): [number, number, string] => [q, r, q === cell.q && r === cell.r ? terrain : t]);
      await client.query('UPDATE world_terrain SET cells = $2 WHERE world_id = $1', [worldId, encodeTerrain(cells)]);
    } finally {
      client.release();
    }
  };

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
    live = new LiveHub(db, scheduler.data, clock);
    await live.start();
    app = await buildApp({ db, scheduler, clock, live });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    baseUrl = `127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });
  // Each test plays its own world; once it is done, end it so later ticks
  // don't keep playing it out.
  afterEach(async () => {
    await db.query("UPDATE worlds SET status = 'won' WHERE status = 'running'");
  });
  afterAll(async () => {
    await app?.close();
    await live?.stop();
    await cleanup?.();
  });

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const response = await app.inject({
      method: method as 'GET',
      url,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: response.statusCode, body: response.json() };
  }

  // Every village starts with a small bandit camp nearby, placed by the
  // world's (random) seed: it may stand on the hex a test wants, or ambush
  // its caravans. Tests of other things take them away.
  async function withoutStarterCamps(worldId: number): Promise<void> {
    await db.query('DELETE FROM camps WHERE world_id = $1', [worldId]);
  }

  async function guest(displayName: string): Promise<{ token: string; accountId: number }> {
    const { status, body } = await call('POST', '/v1/auth/guest', undefined, { displayName });
    expect(status).toBe(200);
    return { token: body.token, accountId: body.account.id };
  }

  it('rejects requests without a valid token', async () => {
    expect((await call('GET', '/health')).body).toEqual({ ok: true });
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', 'nope')).status).toBe(401);
  });

  it('signs in on another device with a code from the first', async () => {
    const ana = await guest('Ana');
    expect((await call('POST', '/v1/me/sign-in-code')).status).toBe(401);
    const made = await call('POST', '/v1/me/sign-in-code', ana.token);
    expect(made.status).toBe(200);
    expect(made.body.code).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    const minutes = (Date.parse(made.body.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9);
    expect(minutes).toBeLessThanOrEqual(10);
    // Typed loosely on the other device: any case, without the dash.
    const typed = made.body.code.replace('-', ' ').toLowerCase();
    const signedIn = await call('POST', '/v1/auth/code', undefined, { code: typed });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.account.id).toBe(ana.accountId);
    expect(signedIn.body.token).not.toBe(ana.token);
    const me = await call('GET', '/v1/me', signedIn.body.token);
    expect(me.body.account.displayName).toBe('Ana');
    // Both devices stay signed in; the code works once.
    expect((await call('GET', '/v1/me', ana.token)).status).toBe(200);
    expect((await call('POST', '/v1/auth/code', undefined, { code: made.body.code })).status).toBe(400);
    // A new code replaces the last one; a code past its time is refused.
    const first = (await call('POST', '/v1/me/sign-in-code', ana.token)).body.code;
    const second = (await call('POST', '/v1/me/sign-in-code', ana.token)).body.code;
    expect((await call('POST', '/v1/auth/code', undefined, { code: first })).status).toBe(400);
    await db.query("UPDATE sign_in_codes SET expires_at = now() - interval '1 second'");
    const late = await call('POST', '/v1/auth/code', undefined, { code: second });
    expect(late.status).toBe(400);
    expect(late.body.message).toMatch(/wrong or has run out/);
    expect((await call('POST', '/v1/auth/code', undefined, {})).status).toBe(400);
    // Deleting the account takes its codes with it.
    await call('POST', '/v1/me/sign-in-code', ana.token);
    await call('DELETE', '/v1/me', ana.token);
    expect((await db.query('SELECT 1 FROM sign_in_codes')).rowCount).toBe(0);
  });

  it('asks for a pause after many wrong sign-in codes', async () => {
    const bea = await guest('Bea');
    const code = (await call('POST', '/v1/me/sign-in-code', bea.token)).body.code;
    let status = 0;
    for (let i = 0; i < 61 && status !== 429; i++) status = (await call('POST', '/v1/auth/code', undefined, { code: 'AAAAA-AAAAA' })).status;
    expect(status).toBe(429);
    // Even the right code waits out the minute.
    expect((await call('POST', '/v1/auth/code', undefined, { code })).status).toBe(429);
  });

  it('serves game data publicly', async () => {
    const { status, body } = await call('GET', '/v1/data');
    expect(status).toBe(200);
    expect(body.buildings.buildings.woodcutter.name).toBe('Woodcutter');
    expect(body.terrain.terrain.plains.settleable).toBe(true);
    // All of it, as the app bundles it for solo play: screens read any part
    // (the Raid tab its raids, the events panel its events).
    expect(Object.keys(body).sort()).toEqual(Object.keys(scheduler.data).sort());
    expect(body.raids.maxDepth).toBe(scheduler.data.raids.maxDepth);
  });

  it('lets a player join a run under way, with a village of their own', async () => {
    const host = await guest('Lada');
    const late = await guest('Dobro');
    const third = await guest('Zvezda');
    const created = await call('POST', '/v1/worlds', host.token, { name: 'Late', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, host.token)).body;
    expect(started.villages).toHaveLength(1);
    now = new Date(now.getTime() + 30 * 60_000);

    const joined = await call('POST', '/v1/worlds/join', late.token, { inviteCode: created.body.inviteCode, clan: Object.keys(scheduler.data.clans.clans)[0], hero: 'vasilisa' });
    expect(joined.status).toBe(200);
    expect(joined.body.status).toBe('running');
    const mine = joined.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === late.accountId);
    const theirs = joined.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === host.accountId);
    expect(mine).toBeDefined();
    expect(hexDistance(hex(mine.q, mine.r), hex(theirs.q, theirs.r))).toBeGreaterThanOrEqual(scheduler.data.expansion.minVillageDistance);
    expect(hexDistance(hex(mine.q, mine.r), hex(0, 0))).toBeGreaterThanOrEqual(2);
    const member = joined.body.members.find((m: { accountId: number }) => m.accountId === late.accountId);
    expect(member).toMatchObject({ heroKind: 'vasilisa', clan: Object.keys(scheduler.data.clans.clans)[0] });
    expect(joined.body.heroes.some((h: { accountId: number }) => h.accountId === late.accountId)).toBe(true);
    // Mokosh watches over the latecomer for a while: their village produces more.
    expect(member.mercyUntil).not.toBeNull();
    expect(member.mercyPower).toBeGreaterThan(0);
    expect(mine.bonuses['production.all']).toBeCloseTo(member.mercyPower * scheduler.data.events.blessings.mercy.effects['production.all']!);
    // The host hears of it; the world is now full; joining again is a no-op.
    const inbox = (await call('GET', `/v1/worlds/${worldId}/notifications`, host.token)).body;
    expect(inbox.notifications.some((n: { title: string }) => n.title.includes('Dobro joined the run'))).toBe(true);
    expect((await call('POST', '/v1/worlds/join', third.token, { inviteCode: created.body.inviteCode })).body.message).toMatch(/full/);
    expect((await call('POST', '/v1/worlds/join', late.token, { inviteCode: created.body.inviteCode })).status).toBe(200);
  });

  it('makes the map for the players the world was made for; latecomers take the free seats', async () => {
    const host = await guest('Rada');
    const second = await guest('Bojan');
    const created = await call('POST', '/v1/worlds', host.token, { name: 'Seats', maxPlayers: 4, speed: 10 });
    const worldId: number = created.body.id;
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, host.token)).body;
    // Made for four, though one started it: a four's map, every front.
    const row = (await db.query('SELECT radius, active_fronts AS "activeFronts" FROM worlds WHERE id = $1', [worldId])).rows[0];
    expect(row.radius).toBe(radiusFor(4));
    expect(row.activeFronts).toEqual(activeFrontsFor(4));
    const seats = startSitesFor(4).map((c) => `${c.q},${c.r}`);
    expect(seats).toContain(`${started.villages[0].q},${started.villages[0].r}`);
    await withoutStarterCamps(worldId);
    now = new Date(now.getTime() + 30 * 60_000);
    const joined = (await call('POST', '/v1/worlds/join', second.token, { inviteCode: created.body.inviteCode })).body;
    const theirs = joined.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === second.accountId);
    expect(seats).toContain(`${theirs.q},${theirs.r}`);
    expect(`${theirs.q},${theirs.r}`).not.toBe(`${started.villages[0].q},${started.villages[0].r}`);
  });

  it('runs the lobby -> start -> build flow for two players', async () => {
    const vesna = await guest('Vesna');
    const bogdan = await guest('Bogdan');
    const stranger = await guest('Stranger');

    const created = await call('POST', '/v1/worlds', vesna.token, { name: 'Pilot', maxPlayers: 2, speed: 10 });
    expect(created.status).toBe(200);
    expect(created.body.status).toBe('lobby');
    expect(created.body.inviteCode).toMatch(/^[A-Z2-9]{6}$/);
    const worldId: number = created.body.id;

    // Only members can see the world; codes are case-insensitive.
    expect((await call('GET', `/v1/worlds/${worldId}`, bogdan.token)).status).toBe(404);
    const joined = await call('POST', '/v1/worlds/join', bogdan.token, {
      inviteCode: created.body.inviteCode.toLowerCase(),
    });
    expect(joined.status).toBe(200);
    expect(joined.body.members.map((m: { displayName: string }) => m.displayName)).toEqual(['Vesna', 'Bogdan']);
    expect((await call('POST', '/v1/worlds/join', stranger.token, { inviteCode: created.body.inviteCode })).body.error).toBe('rule');

    // Each picks a hero from the roster; no two the same.
    expect((await call('PUT', `/v1/worlds/${worldId}/hero`, bogdan.token, { kind: 'vasilisa' })).status).toBe(200);
    expect((await call('PUT', `/v1/worlds/${worldId}/hero`, vesna.token, { kind: 'vasilisa' })).body.message).toMatch(/someone else/);
    expect((await call('PUT', `/v1/worlds/${worldId}/hero`, vesna.token, { kind: 'nobody' })).body.error).toBe('rule');

    // Only the host starts it.
    expect((await call('POST', `/v1/worlds/${worldId}/start`, bogdan.token)).status).toBe(403);
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vesna.token);
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('running');
    expect(started.body.map.activeFronts).toEqual(['north', 'south', 'east']);
    expect(started.body.map.hexes.length).toBeGreaterThan(300);
    expect(started.body.villages).toHaveLength(2);
    for (const v of started.body.villages) expect(hexDistance(hex(v.q, v.r), hex(0, 0))).toBe(2);
    expect((await call('POST', `/v1/worlds/${worldId}/start`, vesna.token)).body.error).toBe('rule');

    // Bogdan rides with Vasilisa; Vesna, who didn't pick, got another hero.
    const kinds = new Map(started.body.members.map((m: { accountId: number; heroKind: string }) => [m.accountId, m.heroKind]));
    expect(kinds.get(bogdan.accountId)).toBe('vasilisa');
    expect(kinds.get(vesna.accountId)).toMatch(/^(?!vasilisa$)\w+$/);
    expect((await call('PUT', `/v1/worlds/${worldId}/hero`, bogdan.token, { kind: 'volkh' })).body.message).toMatch(/chosen for this run/);

    const me = await call('GET', '/v1/me', bogdan.token);
    expect(me.body.worlds.map((w: { id: number }) => w.id)).toContain(worldId);

    const vesnaVillage = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vesna.accountId);
    // Every town has a name of its own, which its owner can change.
    const names = started.body.villages.map((v: { name: string }) => v.name);
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(name).not.toMatch(/'s village/);
    expect((await call('POST', `/v1/villages/${vesnaVillage.id}/rename`, bogdan.token, { name: 'Mine' })).status).toBe(403);
    expect((await call('POST', `/v1/villages/${vesnaVillage.id}/rename`, vesna.token, { name: '  ' })).status).toBe(400);
    const renamed = await call('POST', `/v1/villages/${vesnaVillage.id}/rename`, vesna.token, { name: ' Kitezh ' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.village.name).toBe('Kitezh');
    // Teammates can see but not command each other's villages.
    expect((await call('POST', `/v1/villages/${vesnaVillage.id}/build`, bogdan.token, { building: 'farm' })).status).toBe(403);
    expect((await call('POST', `/v1/villages/${vesnaVillage.id}/build`, vesna.token, { building: 'castle' })).body.error).toBe('rule');

    // Live updates: subscribe, queue a build, then let the scheduler finish it.
    const socket = new WebSocket(`ws://${baseUrl}/v1/live`, { headers: { authorization: `Bearer ${bogdan.token}` } });
    const messages: { type: string; [key: string]: unknown }[] = [];
    const waitFor = (predicate: (m: (typeof messages)[number]) => boolean) =>
      new Promise<(typeof messages)[number]>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out; got ${JSON.stringify(messages)}`)), 5000);
        const check = () => {
          const found = messages.find(predicate);
          if (found) {
            clearTimeout(timer);
            resolve(found);
          } else setTimeout(check, 20);
        };
        check();
      });
    socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ type: 'subscribe', worldId }));
    await waitFor((m) => m.type === 'subscribed');

    const built = await call('POST', `/v1/villages/${vesnaVillage.id}/build`, vesna.token, { building: 'farm' });
    expect(built.status).toBe(200);
    expect(built.body.village.queue).toHaveLength(1);
    const queuedPush = await waitFor((m) => m.type === 'village');
    expect((queuedPush.village as { queue: unknown[] }).queue).toHaveLength(1);

    now = new Date(built.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    const donePush = await waitFor(
      (m) => m.type === 'village' && (m.village as { levels: Record<string, number> }).levels.farm === 1,
    );
    expect((donePush.village as { queue: unknown[] }).queue).toHaveLength(0);
    socket.close();
  });

  it('trains units once a barracks stands and moves them home when done', async () => {
    const mila = await guest('Mila');
    const created = await call('POST', '/v1/worlds', mila.token, { name: 'Solo', maxPlayers: 1, speed: 10 });
    const started = await call('POST', `/v1/worlds/${created.body.id}/start`, mila.token);
    const villageId: number = started.body.villages[0].id;
    expect(started.body.villages[0].garrison).toEqual({});

    const noBarracks = await call('POST', `/v1/villages/${villageId}/train`, mila.token, { unit: 'spearman', count: 2 });
    expect(noBarracks.status).toBe(400);
    expect(noBarracks.body.message).toMatch(/Barracks level 1/);

    const built = await call('POST', `/v1/villages/${villageId}/build`, mila.token, { building: 'barracks' });
    now = new Date(built.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);

    const trained = await call('POST', `/v1/villages/${villageId}/train`, mila.token, { unit: 'spearman', count: 3 });
    expect(trained.status).toBe(200);
    const batch = trained.body.village.training[0];
    expect(batch).toMatchObject({ unit: 'spearman', count: 3, perUnitMs: 6000 });
    // Mila didn't pick, so she rides with the first hero, Dobrynya, whose retinue eats more.
    expect(trained.body.village.resources.ratesPerHour.grain).toBeCloseTo(
      started.body.villages[0].resources.ratesPerHour.grain - 3 * DOBRYNYA_UPKEEP,
    );
    expect((await call('POST', `/v1/villages/${villageId}/train`, mila.token, { unit: 'horseman', count: 1 })).body.message).toMatch(
      /Stables level 1/,
    );
    expect((await call('POST', `/v1/villages/${villageId}/train`, mila.token, { unit: 'spearman', count: 0 })).status).toBe(400);

    now = new Date(batch.completesAt);
    await tick(db, now, scheduler);
    const world = await call('GET', `/v1/worlds/${created.body.id}`, mila.token);
    expect(world.body.villages[0].garrison).toEqual({ spearman: 3 });
    expect(world.body.villages[0].training).toEqual([]);
  });

  it('announces waves when a world starts and runs them through the scheduler', villagesFirst(async () => {
    const ratimir = await guest('Ratimir');
    const created = await call('POST', '/v1/worlds', ratimir.token, { name: 'Waves', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, ratimir.token);
    const village = started.body.villages[0];

    const announced = started.body.waves;
    expect(announced.map((w: { index: number }) => w.index)).toEqual([0, 1, 2, 3]);
    expect(announced[0]).toMatchObject({ status: 'scheduled', path: null, targetVillageId: null });
    // Its front is drawn by the season it sets out in (data/seasons.json).
    expect(['north', 'south']).toContain(announced[0].front);
    expect(['Low', 'Moderate', 'High', 'Severe']).toContain(announced[0].threat);
    // Composition stays secret.
    expect(JSON.stringify(started.body)).not.toMatch(/composition|grey_wolf|leshy/);
    // Grace period: five days of game time, at 10x speed.
    expect(new Date(announced[0].spawnAt).getTime() - new Date(started.body.startedAt).getTime()).toBe((120 * 3_600_000) / 10);

    const getWaves = async () => (await call('GET', `/v1/worlds/${worldId}`, ratimir.token)).body.waves;

    now = new Date(announced[0].spawnAt);
    await tick(db, now, scheduler);
    let waves = await getWaves();
    expect(waves.map((w: { index: number }) => w.index)).toEqual([0, 1, 2, 3, 4]);
    const marching = waves[0];
    expect(marching.status).toBe('marching');
    expect(marching.targetVillageId).toBe(village.id);
    expect(marching.path.at(-1).slice(0, 2)).toEqual([village.q, village.r]);
    expect(new Date(marching.arrivesAt).getTime()).toBe(now.getTime() + marching.path.at(-1)[2]);

    // Arriving opens a battle against the (empty) garrison.
    now = new Date(marching.arrivesAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, ratimir.token)).body;
    expect(world.waves[0]).toMatchObject({ index: 0, status: 'battling' });
    const battle = world.battles[0];
    expect(battle).toMatchObject({ waveId: marching.id, front: marching.front, villageId: village.id, status: 'ongoing', round: 0, defenderInitial: {} });
    expect(battle.attackerStance).toBeTruthy();

    // Work started just before the round; the raid will burn it.
    const roundAt = now.getTime() + scheduler.data.battle.roundMinutes * 60_000;
    now = new Date(roundAt - 10_000);
    const building = (await call('POST', `/v1/villages/${village.id}/build`, ratimir.token, { plot: 'c0' })).body.village.queue[0];
    expect(new Date(building.completesAt).getTime()).toBeGreaterThan(roundAt);

    // No defenders: the first round ends in a raid.
    now = new Date(roundAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, ratimir.token)).body;
    const raided = world.battles[0];
    expect(raided).toMatchObject({ status: 'raided', round: 1 });
    expect(world.villages[0].queue).toEqual([]);
    // It carried off 30% of what was stored, scaled by its faction's greed
    // and by how much of it survived (the hero fights at home, a champion in
    // the ranks).
    const left = world.villages[0].resources;
    expect(left.settledAt).toBe(now.toISOString());
    const startedWith = Object.values(raided.attackerInitial as Record<string, number>).reduce((a, b) => a + b, 0);
    const surviving = raided.rounds[0].attackerLeft / startedWith;
    const share = 0.3 * scheduler.data.enemies.fronts[marching.front as 'north']!.personality.lootFactor * surviving;
    for (const kind of ['wood', 'stone', 'grain', 'iron']) {
      const stored = left.amounts[kind] + raided.loot[kind];
      expect(Math.abs(raided.loot[kind] - Math.floor(stored * share))).toBeLessThanOrEqual(1);
    }
    // Its first raid done, the horde moves on (or makes camp) and remembers
    // where it struck; early hordes only raid.
    const after = world.waves.find((w: { index: number }) => w.index === 0);
    expect(raided.decision).toEqual({ choice: 'raid', reasons: ['an early raiding party'] });
    if (after) {
      expect(after.struck).toEqual([village.id]);
      expect(after.status).toBe('marching');
    }
    // The burned build's completion passes quietly.
    now = new Date(new Date(building.completesAt).getTime() + 1000);
    await tick(db, now, scheduler);
    const failed = await db.query("SELECT 1 FROM scheduled_events WHERE world_id = $1 AND status = 'failed'", [worldId]);
    expect(failed.rowCount).toBe(0);
    expect((await call('GET', `/v1/worlds/${worldId}`, ratimir.token)).body.villages[0].levels.elder_hall).toBe(1);
  }));

  it('sends scouts at a wave and shares their report', async () => {
    const zora = await guest('Zora');
    const created = await call('POST', '/v1/worlds', zora.token, { name: 'Scouts', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, zora.token);
    const villageId: number = started.body.villages[0].id;
    const waveId: number = started.body.waves[0].id;

    expect((await call('POST', `/v1/villages/${villageId}/scout`, zora.token, { waveId, count: 1 })).body.message).toMatch(/Only 0 scout/);

    const lodge = await call('POST', `/v1/villages/${villageId}/build`, zora.token, { building: 'scout_lodge' });
    now = new Date(lodge.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    const trained = await call('POST', `/v1/villages/${villageId}/train`, zora.token, { unit: 'scout', count: 6 });
    now = new Date(trained.body.village.training[0].completesAt);
    await tick(db, now, scheduler);

    expect((await call('POST', `/v1/villages/${villageId}/scout`, zora.token, { waveId, count: 0 })).status).toBe(400);
    expect((await call('POST', `/v1/villages/${villageId}/scout`, zora.token, { waveId: 999999, count: 1 })).status).toBe(404);

    const sent = await call('POST', `/v1/villages/${villageId}/scout`, zora.token, { waveId, count: 6 });
    expect(sent.status).toBe(200);
    expect(sent.body.village.garrison.scout).toBe(0);
    expect(sent.body.village.away.scout).toBe(6);
    const mission = sent.body.mission;
    expect(mission).toMatchObject({ waveId, sent: 6, status: 'outbound', report: null });

    now = new Date(mission.arrivesAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const reported = world.scouting.find((m: { id: number }) => m.id === mission.id);
    expect(reported.status).toBe('returning');
    const report = reported.report;
    expect(report.sent).toBe(6);
    expect(report.survivors).toBeLessThanOrEqual(6);
    if (report.survivors >= 6) expect(report.tier).toBe('exact');
    if (report.survivors > 0) expect(report.size.min).toBeLessThanOrEqual(report.size.max);
    // Dead scouts are gone from the village.
    expect(world.villages[0].away.scout).toBe(report.survivors);
    // The wave itself still doesn't leak its composition.
    expect(JSON.stringify(world.waves)).not.toMatch(/composition|grey_wolf/);

    now = new Date(mission.returnsAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    expect(world.scouting.find((m: { id: number }) => m.id === mission.id).status).toBe('done');
    expect(world.villages[0].garrison.scout).toBe(report.survivors);
    expect(world.villages[0].away.scout).toBe(0);
  });

  it('a garrison fights off a wave, round by round, with its stance', villagesFirst(async () => {
    const dobran = await guest('Dobran');
    const created = await call('POST', '/v1/worlds', dobran.token, { name: 'Battle', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, dobran.token);
    const villageId: number = started.body.villages[0].id;
    const wave = started.body.waves[0];
    expect(started.body.villages[0].stance).toBe('balanced');

    expect((await call('POST', `/v1/villages/${villageId}/stance`, dobran.token, { stance: 'reckless' })).status).toBe(400);
    const stance = await call('POST', `/v1/villages/${villageId}/stance`, dobran.token, { stance: 'defensive' });
    expect(stance.body.village.stance).toBe('defensive');
    // Hold the Line is gone: fighting to the last man is a choice of its own.
    expect((await call('POST', `/v1/villages/${villageId}/stance`, dobran.token, { stance: 'hold_the_line' })).status).toBe(400);
    const lastMan = await call('POST', `/v1/villages/${villageId}/last-stand`, dobran.token, { lastStand: true });
    expect(lastMan.body.village.lastStand).toBe(true);
    expect((await call('POST', `/v1/villages/${villageId}/last-stand`, dobran.token, { lastStand: false })).body.village.lastStand).toBe(false);

    // Fill the stores so we can afford a proper garrison.
    await db.query(`UPDATE villages SET amounts = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}' WHERE id = $1`, [villageId]);
    const barracks = await call('POST', `/v1/villages/${villageId}/build`, dobran.token, { building: 'barracks' });
    now = new Date(barracks.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    await call('POST', `/v1/villages/${villageId}/train`, dobran.token, { unit: 'spearman', count: 20 });

    now = new Date(wave.spawnAt);
    await tick(db, now, scheduler);
    const marching = (await call('GET', `/v1/worlds/${worldId}`, dobran.token)).body.waves[0];
    now = new Date(marching.arrivesAt);
    await tick(db, now, scheduler);

    let world = (await call('GET', `/v1/worlds/${worldId}`, dobran.token)).body;
    // The grain as the battle starts, with all 20 spearmen (in this season).
    const fedAll = world.villages[0].resources.ratesPerHour.grain;
    let battle = world.battles[0];
    expect(battle.defenderInitial).toEqual({ spearman: 20 });
    expect(battle.attackerNow).toEqual(battle.attackerInitial);

    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    for (let round = 1; round <= 12 && battle.status === 'ongoing'; round++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
      world = (await call('GET', `/v1/worlds/${worldId}`, dobran.token)).body;
      battle = world.battles[0];
      expect(battle.round).toBe(round);
    }
    expect(battle.status).toBe('defended');
    expect(battle.loot).toBeNull();
    // Hordes remember where they were beaten.
    expect(world.fear).toEqual([[world.villages[0].q, world.villages[0].r, expect.any(Number)]]);
    const last = battle.rounds.at(-1);
    expect(last.defenderLeft).toBe(world.villages[0].garrison.spearman ?? 0);
    expect(total(battle.attackerNow)).toBe(last.attackerLeft);
    // The beaten wave leaves the board; the next ones remain (a long fight may see wave 1 set out,
    // announcing one more).
    expect(world.waves.map((w: { index: number }) => w.index).slice(0, 4)).toEqual([1, 2, 3, 4]);
    // Fallen spearmen stop eating.
    const fallen = 20 - (world.villages[0].garrison.spearman ?? 0);
    expect(world.villages[0].resources.ratesPerHour.grain).toBeCloseTo(fedAll + fallen * DOBRYNYA_UPKEEP);
  }));

  it('builds on plots: fields, free slots and the Elder\'s Hall', async () => {
    const lada = await guest('Lada');
    const created = await call('POST', '/v1/worlds', lada.token, { name: 'Plots', maxPlayers: 1, speed: 10 });
    const started = await call('POST', `/v1/worlds/${created.body.id}/start`, lada.token);
    const village = started.body.villages[0];
    expect(village.plots.c0).toEqual({ building: 'elder_hall', level: 1 });
    expect(village.plots.f0.level).toBe(0);
    await db.query(`UPDATE villages SET amounts = '{"wood": 3000, "stone": 3000, "grain": 3000, "iron": 3000}', capacity = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}' WHERE id = $1`, [village.id]);
    const build = (body: object) => call('POST', `/v1/villages/${village.id}/build`, lada.token, body);

    expect((await build({})).status).toBe(400);
    expect((await build({ plot: 'zz' })).status).toBe(400);
    expect((await build({ plot: 'c9', building: 'barracks' })).body.message).toMatch(/locked/);
    const field = await build({ plot: 'f4' });
    expect(field.status).toBe(200);
    expect(field.body.village.queue[0]).toMatchObject({ plot: 'f4', building: 'quarry', targetLevel: 1 });
    const slot = await build({ plot: 'c3', building: 'barracks' });
    expect(slot.body.village.queue[1]).toMatchObject({ plot: 'c3', building: 'barracks', targetLevel: 1 });
    // The walls and their tower slots are plots too.
    const wall = await build({ plot: 'w' });
    expect(wall.status).toBe(200);
    expect(wall.body.village.queue[2]).toMatchObject({ plot: 'w', building: 'wall', targetLevel: 1 });
    // A tower in the first slot, which the queued wall opens.
    expect((await build({ plot: 't0', building: 'archer_tower' })).body.village.queue[3]).toMatchObject({ plot: 't0', building: 'archer_tower', targetLevel: 1 });

    now = new Date(slot.body.village.queue[1].completesAt);
    await tick(db, now, scheduler);
    const world = await call('GET', `/v1/worlds/${created.body.id}`, lada.token);
    expect(world.body.villages[0].plots.f4).toEqual({ building: 'quarry', level: 1 });
    expect(world.body.villages[0].plots.c3).toEqual({ building: 'barracks', level: 1 });
  });

  it('claims outposts, which hordes burn as they pass and sieges cut off', villagesFirst(async () => {
    const zora = await guest('Zora');
    const created = await call('POST', '/v1/worlds', zora.token, { name: 'Outposts', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, zora.token);
    await withoutStarterCamps(worldId);
    const village = started.body.villages[0];
    const home = hex(village.q, village.r);
    const yields = scheduler.data.buildings.buildings.outpost!.yields!;
    const sites = (started.body.map.hexes as [number, number, string][]).filter(
      ([q, r, terrain]) => hexDistance(hex(q, r), home) === 1 && terrain in yields,
    );
    expect(sites.length).toBeGreaterThanOrEqual(2);
    const [[q1, r1, t1], [q2, r2]] = sites as [[number, number, string], [number, number, string]];
    const claim = (q: number, r: number) => call('POST', `/v1/villages/${village.id}/outposts`, zora.token, { q, r });
    await db.query(`UPDATE villages SET amounts = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}' WHERE id = $1`, [village.id]);

    expect((await claim(village.q, village.r)).body.message).toMatch(/within 2 hexes/);
    expect((await claim(village.q + 100, village.r)).body.message).toMatch(/within 2 hexes|not on the map/);
    // A bigger Elder's Hall allows a second outpost.
    const hall = await call('POST', `/v1/villages/${village.id}/build`, zora.token, { plot: 'c0' });
    now = new Date(hall.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);

    const first = await claim(q1, r1);
    expect(first.status).toBe(200);
    expect(first.body.village.plots[`o${q1},${r1}`]).toEqual({ building: 'outpost', level: 0, terrain: t1 });
    expect((await claim(q1, r1)).body.message).toMatch(/already taken/);
    now = new Date(first.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    expect(world.villages[0].plots[`o${q1},${r1}`].level).toBe(1);
    expect(world.villages[0].levels.outpost).toBeUndefined();

    // A rich outpost (level 5) is worth a horde's detour (horde.json outposts).
    await db.query(`UPDATE villages SET plots = jsonb_set(plots, ARRAY[$2, 'level'], '5') WHERE id = $1`, [village.id, `o${q1},${r1}`]);
    // The first horde sets out; a second outpost goes up while it marches.
    now = new Date(world.waves[0].spawnAt);
    await tick(db, now, scheduler);
    const { rows: [spawned] } = await db.query<{ initial: Record<string, number>; path: { q: number; r: number }[] }>('SELECT initial, path FROM waves WHERE world_id = $1 ORDER BY index LIMIT 1', [worldId]);
    const onRoad = (q: number, r: number) => spawned!.path.some((step) => step.q === q && step.r === r);
    expect(onRoad(q1, r1)).toBe(true);
    const second = await claim(q2, r2);
    now = new Date(second.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const rates = world.villages[0].resources.ratesPerHour;
    expect(world.villages[0].plots[`o${q2},${r2}`].level).toBe(1);

    // It burns what it marches onto, takes the rich one's supplies, and lays siege.
    now = new Date(world.waves[0].arrivesAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    expect(world.villages[0].plots[`o${q1},${r1}`].level).toBe(4);
    expect(world.villages[0].plots[`o${q2},${r2}`].level).toBe(onRoad(q2, r2) ? 0 : 1);
    const burned = [`${q1},${r1}`, ...(onRoad(q2, r2) ? [`${q2},${r2}`] : [])];
    expect(world.raids.map((r: { q: number; r: number }) => `${r.q},${r.r}`).sort()).toEqual(burned.sort());
    expect(world.raids.find((r: { q: number }) => r.q === q1)).toMatchObject({ villageId: village.id, waveId: world.waves[0].id, levelAfter: 4 });
    const { rows: [fed] } = await db.query<{ composition: Record<string, number> }>('SELECT composition FROM waves WHERE world_id = $1 ORDER BY index LIMIT 1', [worldId]);
    // Each unit of its first strength x 2% x the level it burned.
    const share = scheduler.data.horde.outposts.recruitPerLevel;
    for (const [unit, n] of Object.entries(spawned!.initial)) {
      const extra = Math.floor(n * share * 5) + (onRoad(q2, r2) ? Math.floor(n * share * 1) : 0);
      expect(fed!.composition[unit]).toBe(n + extra);
    }
    expect(world.villages[0].besieged).toBe(true);
    expect(world.villages[0].resources.ratesPerHour.grain).toBeLessThanOrEqual(rates.grain);

    while (world.battles[0]?.status === 'ongoing') {
      now = new Date(now.getTime() + scheduler.data.battle.roundMinutes * 60_000);
      await tick(db, now, scheduler);
      world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    }
    expect(world.villages[0].besieged).toBe(false);

    // Outposts can be abandoned.
    const abandoned = await call('POST', `/v1/villages/${village.id}/outposts/abandon`, zora.token, { q: q1, r: r1 });
    expect(abandoned.body.village.plots[`o${q1},${r1}`]).toBeUndefined();
  }));

  it('gives every village a small bandit camp nearby to clear first', async () => {
    const lada = await guest('Lada');
    const ivo = await guest('Ivo');
    const created = await call('POST', '/v1/worlds', lada.token, { name: 'Starters', maxPlayers: 2, speed: 10 });
    await call('POST', '/v1/worlds/join', ivo.token, { inviteCode: created.body.inviteCode });
    const started = await call('POST', `/v1/worlds/${created.body.id}/start`, lada.token);
    const { units, minDistance, maxDistance } = scheduler.data.camps.starter;
    for (const village of started.body.villages as { q: number; r: number }[]) {
      const near = (started.body.camps as { kind: string; q: number; r: number; size: number }[]).filter((c) => {
        const d = hexDistance(hex(c.q, c.r), hex(village.q, village.r));
        return d >= minDistance && d <= maxDistance;
      });
      expect(near.length).toBeGreaterThanOrEqual(1);
      expect(near[0]!.kind).toBe('bandit');
      expect(near[0]!.size).toBe(units);
    }
  });

  it('keeps starter camps to their player, and offers the hero quests alone and with the army it leads', async () => {
    const lada = await guest('Lada');
    const ivo = await guest('Ivo');
    const created = await call('POST', '/v1/worlds', lada.token, { name: 'Quest board', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ivo.token, { inviteCode: created.body.inviteCode });
    await call('PUT', `/v1/worlds/${worldId}/hero`, lada.token, { kind: 'dobrynya' });
    await call('PUT', `/v1/worlds/${worldId}/hero`, ivo.token, { kind: 'ilya' });
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, lada.token)).body;
    const home = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === lada.accountId);
    const theirs = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ivo.accountId);
    // Each starter camp is its player's own: nobody else may take it.
    const camps = started.camps as { id: number; q: number; r: number; owner: number | null }[];
    const ladas = camps.find((c) => c.owner === lada.accountId)!;
    expect(ladas).toBeDefined();
    expect(camps.some((c) => c.owner === ivo.accountId)).toBe(true);
    await db.query(`UPDATE villages SET garrison = garrison || '{"spearman": 150, "archer": 60}'::jsonb WHERE id = ANY($1)`, [[home.id, theirs.id]]);
    const raid = await call('POST', `/v1/villages/${theirs.id}/armies`, ivo.token, { target: { q: ladas.q, r: ladas.r }, units: { spearman: 10 }, orders: 'clear' });
    expect(raid.body.message).toMatch(/no camp/);

    // Lada's hero leads an army standing in the field.
    const near = neighbors(hex(home.q, home.r)).find((n) => !camps.some((c) => c.q === n.q && c.r === n.r))!;
    const sent = await call('POST', `/v1/villages/${home.id}/armies`, lada.token, { target: { q: near.q, r: near.r }, units: { spearman: 150, archer: 60 }, orders: 'hold' });
    now = new Date(sent.body.army.arrivesAt);
    await tick(db, now, scheduler);
    const armyId: number = sent.body.army.id;
    await db.query(`UPDATE heroes SET status = 'with_army', army_id = $2, village_id = NULL WHERE world_id = $1 AND account_id = $3`, [worldId, armyId, lada.accountId]);
    await db.query(`UPDATE armies SET hero_account_id = $2 WHERE id = $1`, [armyId, lada.accountId]);
    const hero = (await call('POST', `/v1/worlds/${worldId}/hero/rename`, lada.token, { name: 'Lada' })).body.hero;
    // Both parts of the board: alone, and with the army, sized to it.
    const alone = hero.offers.filter((o: { army?: boolean }) => !o.army);
    const armyOffers = hero.offers.filter((o: { army?: boolean }) => o.army);
    expect(alone).toHaveLength(scheduler.data.quests.offers);
    expect(armyOffers).toHaveLength(scheduler.data.quests.army.offers);
    for (const o of armyOffers as { kind: 'warband' | 'warlord' | 'barrow'; units: number; risk: number; boost: number; xp: number }[]) {
      expect(o.units).toBeGreaterThan(0);
      expect(o.risk).toBeGreaterThanOrEqual(0);
      expect(o.risk).toBeLessThanOrEqual(1);
      expect(o.boost).toBeCloseTo(dangerBoost(scheduler.data, o.risk));
      expect(o.xp).toBe(Math.round(scheduler.data.quests.army.kinds[o.kind].xp * o.boost));
    }
    // Alone, the hero leaves the army and comes home to its village.
    const away = (await call('POST', `/v1/worlds/${worldId}/hero/quest`, lada.token, { offer: alone[0].id })).body.hero;
    expect(away).toMatchObject({ status: 'questing', villageId: home.id, armyId: null });
    const { rows } = await db.query<{ hero_account_id: number | null }>('SELECT hero_account_id FROM armies WHERE id = $1', [armyId]);
    expect(rows[0]!.hero_account_id).toBeNull();
  });

  it('sends hero gear by caravan to another player, or to the Holy City armory to be fetched', async () => {
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = await call('POST', '/v1/worlds', vid.token, { name: 'Armory', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.body.inviteCode });
    await call('PUT', `/v1/worlds/${worldId}/hero`, vid.token, { kind: 'dobrynya' });
    await call('PUT', `/v1/worlds/${worldId}/hero`, ola.token, { kind: 'ilya' });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vid.token);
    await withoutStarterCamps(worldId);
    const mine = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.accountId);
    const theirs = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.accountId);
    const yard = `plots = plots || '{"c1": {"building": "caravan_yard", "level": 3}}', levels = levels || '{"caravan_yard": 3}'`;
    await db.query(`UPDATE villages SET ${yard} WHERE id = ANY($1)`, [[mine.id, theirs.id]]);
    await db.query(`UPDATE heroes SET inventory = '["perun_axe", "bear_tooth", "ash_spear"]', gear = '{"armor": "bear_cloak"}' WHERE world_id = $1 AND account_id = $2`, [worldId, vid.accountId]);
    await db.query(`UPDATE heroes SET inventory = '["bear_tooth"]' WHERE world_id = $1 AND account_id = $2`, [worldId, ola.accountId]);
    const load = (wood = 0, stone = 0, grain = 0, iron = 0) => ({ wood, stone, grain, iron });
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body;
    const pack = async (accountId: number) => (await world()).heroes.find((h: { accountId: number }) => h.accountId === accountId).inventory;
    const send = (body: object) => call('POST', `/v1/villages/${mine.id}/caravans`, vid.token, body);
    const arrive = async (caravan: { arrivesAt: string; returnsAt: string }) => {
      now = new Date(caravan.arrivesAt);
      await tick(db, now, scheduler);
    };
    const back = async (caravan: { returnsAt: string }) => {
      now = new Date(caravan.returnsAt);
      await tick(db, now, scheduler);
    };

    // Only from the pack, and only to another player or the Holy City.
    expect((await send({ destinationVillageId: theirs.id, load: load(), gear: ['bear_cloak'] })).body.message).toMatch(/worn gear can't be sent/);
    // Gear alone takes one caravan; it leaves the pack at once. Ola's hero
    // takes the axe, but already has a bear tooth: that comes back.
    const gift = await send({ destinationVillageId: theirs.id, load: load(), gear: ['perun_axe', 'bear_tooth'] });
    expect(gift.body.caravan).toMatchObject({ caravans: 1, gear: ['perun_axe', 'bear_tooth'] });
    expect(await pack(vid.accountId)).toEqual(['ash_spear']);
    await arrive(gift.body.caravan);
    expect(await pack(ola.accountId)).toEqual(['bear_tooth', 'perun_axe']);
    await back(gift.body.caravan);
    expect(await pack(vid.accountId)).toEqual(['ash_spear', 'bear_tooth']);

    // To the Holy City's armory, with resources for the vault.
    const armory = await send({ destinationVillageId: null, load: load(100), gear: ['ash_spear'] });
    await arrive(armory.body.caravan);
    expect((await world()).vault.armory).toEqual(['ash_spear']);
    expect(await pack(vid.accountId)).toEqual(['bear_tooth']);
    await back(armory.body.caravan);

    // Any player fetches it for their hero (not what is not there, or what
    // their hero already has).
    const fetch = (body: object) => call('POST', `/v1/villages/${theirs.id}/caravans/fetch`, ola.token, body);
    expect((await fetch({ load: load(), gear: ['thunder_banner'] })).body.message).toMatch(/armory holds no/);
    const fetched = await fetch({ load: load(), gear: ['ash_spear'] });
    expect(fetched.body.caravan).toMatchObject({ kind: 'fetch', caravans: 1, gear: ['ash_spear'] });
    await arrive(fetched.body.caravan);
    expect((await world()).vault.armory).toEqual([]);
    await back(fetched.body.caravan);
    expect(await pack(ola.accountId)).toEqual(['bear_tooth', 'perun_axe', 'ash_spear']);

    // The God Forge: three pieces of gear and an Ember for a blessed item.
    const forge = (body: object) => call('POST', `/v1/worlds/${worldId}/hero/god-forge`, ola.token, body);
    const offering = { items: ['bear_tooth', 'perun_axe', 'ash_spear'], blessed: 'veles_hide' };
    await db.query('UPDATE world_members SET embers = 0 WHERE world_id = $1 AND account_id = $2', [worldId, ola.accountId]);
    expect((await forge(offering)).body.message).toMatch(/Ember/);
    expect(await pack(ola.accountId)).toEqual(['bear_tooth', 'perun_axe', 'ash_spear']);
    await db.query('UPDATE world_members SET embers = 2 WHERE world_id = $1 AND account_id = $2', [worldId, ola.accountId]);
    expect((await forge({ ...offering, items: ['bear_tooth', 'perun_axe'] })).body.message).toMatch(/takes 3/);
    const forged = await forge(offering);
    expect(forged.body.hero.inventory).toEqual(['veles_hide']);
    const { rows } = await db.query<{ embers: number }>('SELECT embers FROM world_members WHERE world_id = $1 AND account_id = $2', [worldId, ola.accountId]);
    expect(rows[0]!.embers).toBe(1);
  });

  it('posts, calls off and takes bounties on the Market board; caravans bring back from your own settlements', async () => {
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = await call('POST', '/v1/worlds', vid.token, { name: 'Bounties', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.body.inviteCode });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vid.token);
    await withoutStarterCamps(worldId);
    const mine = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.accountId);
    const theirs = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.accountId);
    const load = (wood = 0, stone = 0, grain = 0, iron = 0) => ({ wood, stone, grain, iron });
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body;
    const stores = async (id: number) => (await world()).villages.find((v: { id: number }) => v.id === id).resources.amounts;
    const rich = `amounts = '{"wood": 3000, "stone": 3000, "grain": 3000, "iron": 3000}', capacity = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}'`;
    await db.query(`UPDATE villages SET ${rich} WHERE id = ANY($1)`, [[mine.id, theirs.id]]);
    const post = (body: object) => call('POST', `/v1/villages/${mine.id}/bounties`, vid.token, body);

    expect((await post({ offer: load(1000), want: load(0, 0, 0, 500) })).body.message).toMatch(/Build a Market/);
    await db.query(`UPDATE villages SET plots = plots || '{"c5": {"building": "market", "level": 1}}'::jsonb, levels = levels || '{"market": 1}'::jsonb WHERE id = $1`, [mine.id]);
    // At level 1: one bounty, at most 1000 on each side.
    expect((await post({ offer: load(1200), want: load(0, 0, 0, 500) })).body.message).toMatch(/at most 1000/);
    expect((await post({ offer: load(100), want: load(100) })).body.message).toMatch(/different resources/);
    expect((await post({ offer: load(), want: load(0, 0, 0, 500) })).body.message).toMatch(/Offer something/);
    // 1000 wood for 500 iron: 1100 wood leave Vid's stores now.
    const before = await stores(mine.id);
    const posted = await post({ offer: load(1000), want: load(0, 0, 0, 500) });
    expect(posted.body.bounty).toMatchObject({ offer: load(1000), want: load(0, 0, 0, 500), fee: load(100), status: 'open' });
    expect(Math.round(before.wood - (await stores(mine.id)).wood)).toBeGreaterThanOrEqual(1100 - 5);
    expect((await post({ offer: load(10), want: load(0, 10) })).body.message).toMatch(/keeps 1 open bounty/);
    expect((await world()).bounties).toHaveLength(1);
    // Not his to take, nor Ola's to call off.
    const id = posted.body.bounty.id;
    expect((await call('POST', `/v1/bounties/${id}/take`, vid.token, { villageId: mine.id })).body.message).toMatch(/your own/);
    expect((await call('POST', `/v1/bounties/${id}/cancel`, ola.token)).status).toBe(403);
    // Ola takes it: she pays 500 iron and gets 1000 wood; Vid gets 450 iron.
    const olaBefore = await stores(theirs.id);
    const vidBefore = await stores(mine.id);
    expect((await call('POST', `/v1/bounties/${id}/take`, ola.token, { villageId: theirs.id })).status).toBe(200);
    const olaAfter = await stores(theirs.id);
    const vidAfter = await stores(mine.id);
    expect(Math.round(olaAfter.wood - olaBefore.wood)).toBeGreaterThanOrEqual(1000);
    expect(Math.round(olaBefore.iron - olaAfter.iron)).toBeGreaterThanOrEqual(499);
    expect(Math.round(vidAfter.iron - vidBefore.iron)).toBeGreaterThanOrEqual(450);
    expect(Math.round(vidAfter.iron - vidBefore.iron)).toBeLessThan(460);
    expect((await call('POST', `/v1/bounties/${id}/take`, ola.token, { villageId: theirs.id })).body.message).toMatch(/closed/);
    // Called off: the offer comes back, the fee doesn't.
    const second = await post({ offer: load(0, 500), want: load(0, 0, 200) });
    const kept = (await stores(mine.id)).stone;
    expect((await call('POST', `/v1/bounties/${second.body.bounty.id}/cancel`, vid.token)).status).toBe(200);
    expect(Math.round((await stores(mine.id)).stone - kept)).toBeGreaterThanOrEqual(500);
    expect((await world()).bounties).toHaveLength(0);

    // Gear too, from the hero's pack (not worn), alone or with resources;
    // the taker's hero mustn't have it already.
    const heroOf = async (accountId: number) => (await world()).heroes.find((h: { accountId: number }) => h.accountId === accountId);
    await db.query(`UPDATE heroes SET inventory = '["perun_axe", "bear_tooth"]', gear = '{"armor": "bear_cloak"}' WHERE world_id = $1 AND account_id = $2`, [worldId, vid.accountId]);
    expect((await post({ offer: load(), want: load(0, 0, 100), items: ['bear_cloak'] })).body.message).toMatch(/worn gear can't be offered/);
    const gear = await post({ offer: load(), want: load(0, 0, 100), items: ['perun_axe'] });
    expect(gear.body.bounty).toMatchObject({ items: ['perun_axe'], fee: load() });
    expect((await heroOf(vid.accountId)).inventory).toEqual(['bear_tooth']);
    expect((await call('POST', `/v1/bounties/${gear.body.bounty.id}/cancel`, vid.token)).status).toBe(200);
    expect((await heroOf(vid.accountId)).inventory).toEqual(['bear_tooth', 'perun_axe']);
    const again = await post({ offer: load(0, 100), want: load(0, 0, 100), items: ['perun_axe'] });
    await db.query(`UPDATE heroes SET inventory = '["perun_axe"]' WHERE world_id = $1 AND account_id = $2`, [worldId, ola.accountId]);
    expect((await call('POST', `/v1/bounties/${again.body.bounty.id}/take`, ola.token, { villageId: theirs.id })).body.message).toMatch(/already has/);
    await db.query(`UPDATE heroes SET inventory = '[]' WHERE world_id = $1 AND account_id = $2`, [worldId, ola.accountId]);
    expect((await call('POST', `/v1/bounties/${again.body.bounty.id}/take`, ola.token, { villageId: theirs.id })).status).toBe(200);
    expect((await heroOf(ola.accountId)).inventory).toEqual(['perun_axe']);

    // Caravans: bringing back only from your own settlements.
    const yard = await call('POST', `/v1/villages/${mine.id}/build`, vid.token, { building: 'caravan_yard' });
    now = new Date(yard.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    const send = (body: object) => call('POST', `/v1/villages/${mine.id}/caravans`, vid.token, body);
    expect((await send({ destinationVillageId: theirs.id, load: load(100), retrieve: load(0, 100) })).body.message).toMatch(/your own/);
    // Vid's second village: 300 wood there, 200 stone back.
    await db.query('UPDATE villages SET owner_account_id = $2 WHERE id = $1', [theirs.id, vid.accountId]);
    const trip = await send({ destinationVillageId: theirs.id, load: load(300), retrieve: load(0, 200) });
    expect(trip.body.caravan).toMatchObject({ caravans: 1, retrieve: load(0, 200) });
    const there = await stores(theirs.id);
    now = new Date(trip.body.caravan.arrivesAt);
    await tick(db, now, scheduler);
    const arrived = await stores(theirs.id);
    expect(Math.round(arrived.wood - there.wood)).toBeGreaterThanOrEqual(300);
    expect((await world()).caravans[0]).toMatchObject({ status: 'returning', carriedBack: load(0, 200) });
    // (Room for it at home: storehouses hold 1000 there now.)
    await db.query(`UPDATE villages SET amounts = jsonb_set(amounts, '{stone}', '0') WHERE id = $1`, [mine.id]);
    const home = await stores(mine.id);
    now = new Date(trip.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    expect(Math.round((await stores(mine.id)).stone - home.stone)).toBeGreaterThanOrEqual(200);
  });

  it('sends caravans to an ally and to the vault, fetches from it and enlarges it', async () => {
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = await call('POST', '/v1/worlds', vid.token, { name: 'Caravans', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.body.inviteCode });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vid.token);
    expect(started.body.vault).toMatchObject({ level: 1, amounts: { wood: 0, stone: 0, grain: 0, iron: 0 }, capacity: 3000 });
    await withoutStarterCamps(worldId);
    const mine = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.accountId);
    const theirs = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.accountId);
    const send = (body: object) => call('POST', `/v1/villages/${mine.id}/caravans`, vid.token, body);
    const load = (wood = 0, stone = 0, grain = 0, iron = 0) => ({ wood, stone, grain, iron });
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body;

    expect((await send({ destinationVillageId: theirs.id, load: load(100) })).body.message).toMatch(/Caravan Yard first/);
    const yard = await call('POST', `/v1/villages/${mine.id}/build`, vid.token, { building: 'caravan_yard' });
    now = new Date(yard.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    await db.query(`UPDATE villages SET amounts = '{"wood": 2000, "stone": 2000, "grain": 2000, "iron": 2000}', capacity = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [mine.id]);

    expect((await send({ destinationVillageId: theirs.id, load: load(400, 200) })).body.message).toMatch(/takes 2 caravans; 1 at home/);
    expect((await send({ destinationVillageId: mine.id, load: load(100) })).body.message).toMatch(/another village/);
    expect((await send({ destinationVillageId: theirs.id, load: load() })).body.message).toMatch(/Nothing to carry/);
    expect((await send({ load: load(-1) })).status).toBe(400);

    // 400 wood and 100 iron to Ola: she has room for 500 more of each.
    const trip = await send({ destinationVillageId: theirs.id, load: load(400, 0, 0, 100) });
    expect(trip.status).toBe(200);
    expect(trip.body.caravan).toMatchObject({ kind: 'deliver', caravans: 1, status: 'outbound', destinationVillageId: theirs.id });
    // Less the load (the first-gift reward waits to be claimed).
    expect(trip.body.village.resources.amounts.wood).toBeLessThanOrEqual(1600 + 1);
    expect((await send({ load: load(10) })).body.message).toMatch(/0 at home/);
    now = new Date(trip.body.caravan.arrivesAt);
    await tick(db, now, scheduler);
    let w = await world();
    const ola1 = w.villages.find((v: { id: number }) => v.id === theirs.id);
    expect(ola1.resources.amounts.wood).toBeGreaterThanOrEqual(900);
    expect(w.caravans[0]).toMatchObject({ status: 'returning', carriedBack: load() });
    now = new Date(trip.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    expect((await world()).caravans[0].status).toBe('done');

    // To the vault, and back out again.
    const deposit = await send({ load: load(500) });
    expect(deposit.body.caravan.destinationVillageId).toBeNull();
    now = new Date(deposit.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    expect((await world()).vault.amounts.wood).toBe(500);
    // Who brought what in, for the others to see (fetching takes nothing from it).
    expect((await world()).vault.donors).toEqual({ [String(vid.accountId)]: load(500) });
    const fetch = await call('POST', `/v1/villages/${mine.id}/caravans/fetch`, vid.token, { load: load(300, 100) });
    expect(fetch.body.caravan).toMatchObject({ kind: 'fetch', cargo: load(300, 100) });
    const woodBefore = fetch.body.village.resources.amounts.wood;
    now = new Date(fetch.body.caravan.arrivesAt);
    await tick(db, now, scheduler);
    w = await world();
    expect(w.vault.amounts).toEqual(load(200));
    expect(w.caravans[0].carriedBack).toEqual(load(300));
    expect(w.vault.donors).toEqual({ [String(vid.accountId)]: load(500) });
    now = new Date(fetch.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    const home = (await world()).villages.find((v: { id: number }) => v.id === mine.id);
    expect(home.resources.amounts.wood).toBeGreaterThanOrEqual(woodBefore + 300);

    // Turned on the road: headed for the vault, sent on to Ola instead; Ola
    // can't turn Vid's caravan. It brings its load to her.
    const turning = await send({ load: load(100) });
    now = new Date(now.getTime() + 1000);
    expect((await call('POST', `/v1/caravans/${turning.body.caravan.id}/reroute`, ola.token, { villageId: theirs.id })).status).toBe(403);
    const sentOn = await call('POST', `/v1/caravans/${turning.body.caravan.id}/reroute`, vid.token, { villageId: theirs.id });
    expect(sentOn.body.caravan).toMatchObject({ status: 'outbound', destinationVillageId: theirs.id });
    expect(sentOn.body.caravan.path[0]).toEqual(turning.body.caravan.path[0]);
    await db.query(`UPDATE villages SET amounts = '{"wood": 0, "stone": 0, "grain": 0, "iron": 0}', settled_at = $2 WHERE id = $1`, [theirs.id, now]);
    const olaWood = 0;
    now = new Date(turning.body.caravan.arrivesAt);
    await tick(db, now, scheduler);
    // Its old arrival at the vault does nothing.
    expect((await world()).vault.amounts.wood).toBe(200);
    now = new Date(sentOn.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    w = await world();
    expect(w.villages.find((v: { id: number }) => v.id === theirs.id).resources.amounts.wood).toBeGreaterThanOrEqual(olaWood + 100);
    expect(w.caravans.find((c: { id: number }) => c.id === turning.body.caravan.id).status).toBe('done');

    // Enlarging the vault is paid from the vault.
    expect((await call('POST', `/v1/worlds/${worldId}/vault/upgrade`, ola.token)).body.message).toMatch(/needs more wood, stone, grain, iron/);
    await db.query(`UPDATE vaults SET amounts = '{"wood": 3000, "stone": 3000, "grain": 3000, "iron": 3000}' WHERE world_id = $1`, [worldId]);
    const upgrade = await call('POST', `/v1/worlds/${worldId}/vault/upgrade`, ola.token);
    expect(upgrade.body.vault).toMatchObject({ level: 1, upgradingTo: 2, amounts: load(2200, 2000, 2600, 2600) });
    expect((await call('POST', `/v1/worlds/${worldId}/vault/upgrade`, ola.token)).body.message).toMatch(/already being enlarged/);
    now = new Date(upgrade.body.vault.upgradeCompletesAt);
    await tick(db, now, scheduler);
    expect((await world()).vault).toMatchObject({ level: 2, upgradingTo: null, capacity: 4500 });

    // Merchants trade with another player's settlement (or the Holy City),
    // never their own; both players get what they earned.
    const merchants = (destinationVillageId: number | null) => call('POST', `/v1/villages/${mine.id}/caravans/merchant`, vid.token, { destinationVillageId });
    expect((await merchants(mine.id)).body.message).toMatch(/another player's settlement or the Holy City/);
    await db.query(`UPDATE villages SET amounts = '{"wood": 0, "stone": 0, "grain": 0, "iron": 0}', settled_at = $2 WHERE id = $1`, [theirs.id, now]);
    const trade = await merchants(theirs.id);
    expect(trade.body.caravan).toMatchObject({ kind: 'merchant', destinationVillageId: theirs.id });
    const hexes = trade.body.caravan.path.length - 1;
    const earned = scheduler.data.logistics.merchant.perHex.wood * 2 * hexes;
    now = new Date(trade.body.caravan.arrivesAt);
    await tick(db, now, scheduler);
    w = await world();
    expect(w.villages.find((v: { id: number }) => v.id === theirs.id).resources.amounts.wood).toBeGreaterThanOrEqual(earned);
    expect(w.caravans.find((c: { id: number }) => c.id === trade.body.caravan.id)).toMatchObject({ status: 'returning', carriedBack: { wood: earned } });
    const olaInbox = (await call('GET', `/v1/worlds/${worldId}/notifications`, ola.token)).body;
    expect(olaInbox.notifications.some((n: { title: string }) => n.title.includes('Merchants from'))).toBe(true);
  });

  it('sends settlers to found a second village, which pays upkeep; the settlers bought make the next dearer', async () => {
    const mila = await guest('Mila');
    const created = await call('POST', '/v1/worlds', mila.token, { name: 'Expansion', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, mila.token);
    const home = started.body.villages[0];
    const homeCell = hex(home.q, home.r);
    const rich = () =>
      db.query(
        `UPDATE villages SET amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}', capacity = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}' WHERE id = $1`,
        [home.id],
      );
    const found = (q: number, r: number, name?: string) =>
      call('POST', `/v1/villages/${home.id}/found`, mila.token, { q, r, ...(name ? { name } : {}) });

    const settleable = new Set(['plains', 'forest', 'hills']);
    const ancient = new Set(started.body.sites.map((s: { q: number; r: number }) => `${s.q},${s.r}`));
    const site = (started.body.map.hexes as [number, number, string][]).find(
      ([q, r, t]) => settleable.has(t) && hexDistance(hex(q, r), homeCell) === 4 && hexDistance(hex(q, r), hex(0, 0)) >= 3 && !ancient.has(`${q},${r}`),
    )!;
    expect(site).toBeDefined();
    expect((await found(site[0], site[1])).body.message).toMatch(/takes 3 settlers/);
    expect((await found(home.q + 1, home.r)).body.message).toMatch(/apart/);

    const lodge = await call('POST', `/v1/villages/${home.id}/build`, mila.token, { building: 'settlers_lodge' });
    now = new Date(lodge.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    await rich();
    // Several can be queued at once, each priced as it is queued (three
    // bought: none dearer yet); the fourth, queued behind them, costs half
    // as much again, and called off it is paid back at that price.
    const wood = (v: { resources: { amounts: { wood: number } } }) => v.resources.amounts.wood;
    const before3 = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body.villages.find((v: { id: number }) => v.id === home.id);
    const three = await call('POST', `/v1/villages/${home.id}/train`, mila.token, { unit: 'settler', count: 3 });
    expect(three.status).toBe(200);
    const base = scheduler.data.units.units.settler!.cost.wood;
    expect(Math.round(wood(before3) - wood(three.body.village))).toBe(3 * base);
    const fourth = await call('POST', `/v1/villages/${home.id}/train`, mila.token, { unit: 'settler', count: 1 });
    expect(Math.round(wood(three.body.village) - wood(fourth.body.village))).toBe(Math.round(base * 1.5));
    const off = await call('POST', `/v1/villages/${home.id}/train/cancel`, mila.token, { index: 1 });
    expect(off.status).toBe(200);
    expect(off.body.refund.wood).toBe(Math.round(base * 1.5));
    expect(off.body.village.training).toHaveLength(1);
    expect((await call('POST', `/v1/villages/${home.id}/train/cancel`, mila.token, { index: 3 })).body.message).toMatch(/not in the queue/);
    now = new Date(three.body.village.training.at(-1).completesAt);
    await tick(db, now, scheduler);

    const sent = await found(site[0], site[1], 'Vesna');
    expect(sent.status).toBe(200);
    expect(sent.body.expedition).toMatchObject({ q: site[0], r: site[1], name: 'Vesna', settlers: 3, status: 'outbound' });
    expect(sent.body.village.away.settler).toBe(3);
    expect((await found(site[0], site[1])).body.message).toMatch(/takes 3 settlers|already on their way/);

    now = new Date(sent.body.expedition.arrivesAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body;
    expect(world.villages).toHaveLength(2);
    const second = world.villages.find((v: { name: string }) => v.name === 'Vesna');
    expect(second).toMatchObject({ q: site[0], r: site[1], ownerAccountId: mila.accountId, adminUpkeep: scheduler.data.expansion.adminUpkeepPerVillage });
    expect(second.resources.amounts).toEqual(scheduler.data.expansion.startingResources);
    expect(world.villages.find((v: { id: number }) => v.id === home.id).away.settler ?? 0).toBe(0);
    expect(world.expeditions[0]).toMatchObject({ status: 'founded', foundedVillageId: second.id });

    // The three bought make the next settler dearer; the village founded
    // with them does not.
    await rich();
    const before = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body.villages.find((v: { id: number }) => v.id === home.id);
    const dearer = await call('POST', `/v1/villages/${home.id}/train`, mila.token, { unit: 'settler', count: 1 });
    const spentWood = before.resources.amounts.wood - dearer.body.village.resources.amounts.wood;
    expect(spentWood).toBe(Math.round(scheduler.data.units.units.settler!.cost.wood * 1.5));

    // Settlers find their site taken: they come home.
    now = new Date(dearer.body.village.training.at(-1).completesAt);
    await tick(db, now, scheduler);
    for (let i = 0; i < 2; i++) {
      await call('POST', `/v1/villages/${home.id}/train`, mila.token, { unit: 'settler', count: 1 });
      now = new Date(now.getTime() + 3_600_000);
      await tick(db, now, scheduler);
    }
    // Not on an ancient site or a camp, where no village can be founded.
    const camps = new Set((await call('GET', `/v1/worlds/${worldId}`, mila.token)).body.camps.map((c: { q: number; r: number }) => `${c.q},${c.r}`));
    const other = (started.body.map.hexes as [number, number, string][]).find(
      ([q, r, t]) =>
        settleable.has(t) &&
        hexDistance(hex(q, r), homeCell) >= 3 &&
        hexDistance(hex(q, r), homeCell) <= 6 &&
        hexDistance(hex(q, r), hex(site[0], site[1])) >= 4 &&
        hexDistance(hex(q, r), hex(0, 0)) >= 3 &&
        !ancient.has(`${q},${r}`) &&
        !camps.has(`${q},${r}`),
    )!;
    const doomed = await found(other[0], other[1]);
    expect(doomed.status).toBe(200);
    await db.query(`UPDATE villages SET q = $2, r = $3 WHERE id = $1`, [second.id, other[0], other[1] + 1]);
    now = new Date(doomed.body.expedition.arrivesAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body;
    expect(world.expeditions[0]).toMatchObject({ status: 'returning', failure: expect.stringMatching(/apart/) });
    now = new Date(doomed.body.expedition.returnsAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body;
    expect(world.villages.find((v: { id: number }) => v.id === home.id).away.settler ?? 0).toBe(0);
    expect(world.expeditions[0].status).toBe('done');
  });

  it('researches in the Academy for the group: begun from the pool, paid by the members, it helps every village', async () => {
    const jarik = await guest('Jarik');
    const created = await call('POST', '/v1/worlds', jarik.token, { name: 'Research', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    await call('PUT', `/v1/worlds/${worldId}/hero`, jarik.token, { kind: 'dobrynya' });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, jarik.token);
    const village = started.body.villages[0];
    const research = (tech: string) => call('POST', `/v1/villages/${village.id}/research`, jarik.token, { tech });
    await db.query(`UPDATE villages SET amounts = '{"wood": 900, "stone": 900, "grain": 900, "iron": 900}' WHERE id = $1`, [village.id]);

    expect((await research('felling_axes')).body.message).toMatch(/Academy of level 1/);
    const academy = await call('POST', `/v1/villages/${village.id}/build`, jarik.token, { building: 'academy' });
    now = new Date(academy.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);

    expect((await research('shield_wall')).body.message).toMatch(/Academy of level 2/);
    // Research comes in from the Academy, 6 an hour at level 1 (×10 world speed).
    expect((await research('felling_axes')).body.message).toBe("Felling Axes takes 120 research; the group's Academies have brought in 0");
    now = new Date(now.getTime() + 120 * 60_000);
    const before = (await call('GET', `/v1/worlds/${worldId}`, jarik.token)).body.members[0].research;
    expect(before).toMatchObject({ points: 0, perHour: 60 });
    const started1 = await research('felling_axes');
    expect(started1.status).toBe(200);
    // Begun: its resources are gathered first.
    expect(started1.body.research).toMatchObject({ accountId: jarik.accountId, tech: 'felling_axes', status: 'funding', paid: { wood: 0, stone: 0, grain: 0, iron: 0 } });
    expect((await research('spear_drill')).body.message).toMatch(/one tech at a time/);
    const woodBefore = started1.body.village.resources.ratesPerHour.wood;
    // As much of each as chosen: no more than the tech still needs.
    const fund = (body: object) => call('POST', `/v1/villages/${village.id}/research/fund`, jarik.token, body);
    expect((await fund({ amounts: { wood: 0 } })).body.message).toMatch(/Choose how much/);
    const cost = scheduler.data.research.techs.felling_axes!.cost;
    const part = await fund({ amounts: { wood: 10, iron: 100_000 } });
    expect(part.body.research).toMatchObject({ status: 'funding', paid: { wood: 10, stone: 0, grain: 0, iron: cost.iron } });
    // Unasked, all it still needs.
    const funded = await fund({});
    expect(funded.body.research).toMatchObject({ status: 'researching', paid: cost });
    // Who sent what toward it.
    expect(funded.body.research.donors).toEqual({ [String(jarik.accountId)]: cost });
    expect((await call('POST', `/v1/villages/${village.id}/research/fund`, jarik.token, {})).body.message).toMatch(/not gathering/);

    now = new Date(funded.body.research.completesAt);
    await tick(db, now, scheduler);
    const world = (await call('GET', `/v1/worlds/${worldId}`, jarik.token)).body;
    expect(world.research).toEqual([expect.objectContaining({ accountId: jarik.accountId, tech: 'felling_axes', status: 'done' })]);
    // The tech, besides what Dobrynya brings to all of Jarik's villages.
    expect(world.villages[0].bonuses).toEqual({ ...rosterBonuses(scheduler.data, 'dobrynya'), 'production.wood': 0.1 });
    expect(world.villages[0].resources.ratesPerHour.wood).toBeCloseTo(woodBefore * 1.1);
    expect((await research('felling_axes')).body.message).toMatch(/already known/);
  });

  it('gives each player a hero who levels up, wears gear, travels and gets wounded', villagesFirst(async () => {
    const rada = await guest('Rada');
    const created = await call('POST', '/v1/worlds', rada.token, { name: 'Heroes', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    // Dobrynya learns at the usual pace.
    await call('PUT', `/v1/worlds/${worldId}/hero`, rada.token, { kind: 'dobrynya' });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, rada.token);
    const village = started.body.villages[0];
    expect(started.body.heroes).toEqual([
      expect.objectContaining({ accountId: rada.accountId, status: 'home', villageId: village.id, level: 1, skillPoints: 0 }),
    ]);
    const hero = (path: string, body: object) => call('POST', `/v1/worlds/${worldId}/hero/${path}`, rada.token, body);
    expect((await hero('rename', { name: 'Vasilisa' })).body.hero.name).toBe('Vasilisa');
    expect((await hero('skills', { skill: 'shield_bearer' })).body.message).toMatch(/No skill points/);
    expect((await hero('move', { villageId: village.id })).body.message).toMatch(/already there/);

    // A garrison led by the hero beats the first horde: XP, maybe gear.
    await db.query(`UPDATE villages SET garrison = '{"spearman": 60}' WHERE id = $1`, [village.id]);
    now = new Date(started.body.waves[0].spawnAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, rada.token)).body;
    now = new Date(world.waves[0].arrivesAt);
    await tick(db, now, scheduler);
    for (let round = 0; round < 12; round++) {
      now = new Date(now.getTime() + scheduler.data.battle.roundMinutes * 60_000);
      await tick(db, now, scheduler);
    }
    world = (await call('GET', `/v1/worlds/${worldId}`, rada.token)).body;
    expect(world.battles[0].status).toBe('defended');
    // The horde's leader, named for its front, fled wounded with a grudge,
    // or fell with the last of the horde.
    // (Battles last long enough that the next horde may have set out with
    // its own leader meanwhile: a rival of the same front if this one fell,
    // the front being drawn by the world's seed. Only one has fought.)
    const front = world.battles[0].front;
    expect(world.leaders.filter((l: { front: string; battles: number }) => l.front === front && l.battles > 0)).toHaveLength(1);
    const chief = world.leaders.find((l: { id: number }) => l.id === world.battles[0].leaderId);
    expect(chief).toMatchObject({ front, battles: 1, wins: 0, losses: 1 });
    expect(scheduler.data.leaders.fronts[front]!.names).toContain(chief.name);
    expect(chief.title).toContain(chief.name);
    const wiped = Object.values(world.battles[0].attackerNow as Record<string, number>).every((n) => n === 0);
    if (wiped) expect(chief).toMatchObject({ status: 'dead', grudgeVillageId: null });
    else expect(chief).toMatchObject({ status: 'alive', grudgeVillageId: village.id, woundedUntil: expect.any(String) });
    const veteran = world.heroes[0];
    const kills = Object.values(world.battles[0].attackerInitial as Record<string, number>).reduce((a, b) => a + b, 0)
      - Object.values(world.battles[0].attackerNow as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(veteran.level > 1 || veteran.xp === kills).toBe(true);
    expect(veteran.status).toBe('home');

    // Skills and gear.
    await db.query(`UPDATE heroes SET skill_points = 2, inventory = '["bear_cloak", "bear_tooth"]' WHERE world_id = $1`, [worldId]);
    expect((await hero('skills', { skill: 'shield_bearer' })).body.hero.skills).toEqual({ shield_bearer: 1 });
    await hero('equip', { item: 'bear_cloak' });
    const geared = (await hero('equip', { item: 'bear_tooth' })).body.hero;
    expect(geared.gear).toEqual({ armor: 'bear_cloak', amulet: 'bear_tooth' });
    expect(geared.bonuses['defense.all']).toBeCloseTo(0.08 + 0.08 + 0.05);
    expect((await hero('unequip', { slot: 'mount' })).body.message).toMatch(/Nothing in that slot/);

    // Travel to a second village of hers, on open ground a few hexes away.
    const home = hex(village.q, village.r);
    const hexes = started.body.map.hexes as [number, number, TerrainId][];
    const terrain = new Map(hexes.map(([q, r, t]) => [`${q},${r}`, t]));
    const site = hexes.find(([q, r, t]) => {
      if (!['plains', 'forest', 'hills'].includes(t) || hexDistance(hex(q, r), home) !== 4) return false;
      try {
        return roadRoute(scheduler.data, terrain, home, hex(q, r), 6, 1).length > 0;
      } catch {
        return false;
      }
    })!;
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO villages (world_id, owner_account_id, name, q, r, levels, amounts, rates_per_hour, capacity, settled_at, queue, garrison, training, away, plots)
       SELECT world_id, owner_account_id, 'Second', $2, $3, levels, amounts, rates_per_hour, capacity, settled_at, '[]', '{}', '[]', '{}', plots
       FROM villages WHERE id = $1 RETURNING id`,
      [village.id, site[0], site[1]],
    );
    const second = rows[0]!.id;
    const moving = (await hero('move', { villageId: second })).body.hero;
    expect(moving).toMatchObject({ status: 'traveling', villageId: second });
    expect((await hero('move', { villageId: village.id })).body.message).toMatch(/already on the road/);
    now = new Date(moving.arrivesAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, rada.token)).body;
    expect(world.heroes[0]).toMatchObject({ status: 'home', villageId: second, path: null });

    // Raided with the hero at hand: wounded, then healed. (With rounds this
    // long, the first village's troops would come to help: none are left.)
    await db.query(`UPDATE villages SET garrison = '{}' WHERE id = ANY($1)`, [[second, village.id]]);
    const next = world.waves.find((w: { status: string }) => w.status === 'scheduled');
    now = new Date(next.spawnAt);
    await tick(db, now, scheduler);
    // Whichever village it marched on, make it strike hers.
    const { rows: marching } = await db.query<{ arrives_at: Date }>(
      `UPDATE waves SET target_village_id = $2 WHERE id = $1 RETURNING arrives_at`,
      [next.id, second],
    );
    now = new Date(marching[0]!.arrives_at);
    await tick(db, now, scheduler);
    now = new Date(now.getTime() + scheduler.data.battle.roundMinutes * 60_000);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, rada.token)).body;
    // An earlier horde may still be fighting at the Holy City (ongoing battles
    // list first): look for this one's.
    expect(world.battles.find((b: { waveId: number }) => b.waveId === next.id)).toMatchObject({ villageId: second, status: 'raided' });
    expect(world.heroes[0].status).toBe('wounded');
    expect((await hero('move', { villageId: village.id })).body.message).toMatch(/wounded/);
    now = new Date(world.heroes[0].woundedUntil);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, rada.token)).body;
    expect(world.heroes[0]).toMatchObject({ status: 'home', woundedUntil: null });
  }));

  it('runs standing orders: repeat training, rebuilding raided outposts, surplus to the vault', async () => {
    const lada = await guest('Ivo');
    const created = await call('POST', '/v1/worlds', lada.token, { name: 'Orders', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, lada.token);
    const village = started.body.villages[0];
    const order = (body: object) => call('POST', `/v1/villages/${village.id}/orders`, lada.token, body);
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, lada.token)).body;
    const checkMs = (scheduler.data.orders.checkMinutes * 60_000) / 10;

    // Repeat training: waits for a barracks, then keeps 8 spearmen, 3 at a time.
    const train = await order({ kind: 'train', unit: 'spearman', batch: 3, target: 8 });
    expect(train.body.order).toMatchObject({ kind: 'train', unit: 'spearman', lastResult: expect.stringMatching(/Waiting: Spearman needs Barracks/) });
    expect((await order({ kind: 'train', unit: 'spearman', batch: 2, target: 4 })).body.message).toMatch(/already has that order/);
    const barracks = await call('POST', `/v1/villages/${village.id}/build`, lada.token, { building: 'barracks' });
    now = new Date(barracks.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    await db.query(
      `UPDATE villages SET amounts = '{"wood": 900, "stone": 900, "grain": 900, "iron": 900}', settled_at = $2 WHERE id = $1`,
      [village.id, now],
    );
    for (let i = 0; i < 6; i++) {
      now = new Date(now.getTime() + checkMs);
      await tick(db, now, scheduler);
    }
    let w = await world();
    const fed = (w.villages[0].garrison.spearman ?? 0) + w.villages[0].training.reduce((n: number, b: { count: number }) => n + b.count, 0);
    expect(fed).toBe(8);
    expect(w.orders[0].lastResult).toMatch(/8 Spearman kept|Training/);

    // Surplus: everything above 50% of storage goes to the vault.
    const yard = await call('POST', `/v1/villages/${village.id}/build`, lada.token, { building: 'caravan_yard' });
    now = new Date(yard.body.village.queue.at(-1).completesAt);
    await tick(db, now, scheduler);
    await db.query(
      `UPDATE villages SET amounts = '{"wood": 900, "stone": 200, "grain": 200, "iron": 200}', settled_at = $2 WHERE id = $1`,
      [village.id, now],
    );
    const surplus = await order({ kind: 'surplus', share: 0.5 });
    expect(surplus.body.order.lastResult).toMatch(/Sent \d+ to the vault/);
    w = await world();
    const trip = w.caravans.find((c: { destinationVillageId: number | null; status: string }) => c.destinationVillageId === null && c.status === 'outbound');
    expect(trip.cargo.wood).toBeGreaterThan(350);

    // Rebuild: a raided outpost goes back up to its best level.
    await db.query(
      `UPDATE villages SET plots = plots || jsonb_build_object('o9,9', jsonb_build_object('building', 'outpost', 'level', 0, 'terrain', 'plains', 'peak', 1)),
         amounts = '{"wood": 900, "stone": 900, "grain": 900, "iron": 900}', settled_at = $2 WHERE id = $1`,
      [village.id, now],
    );
    const rebuild = await order({ kind: 'rebuild' });
    expect(rebuild.body.order.lastResult).toBe('Rebuilding the outpost at (9, 9)');
    expect(rebuild.body.village.queue.some((q: { plot: string }) => q.plot === 'o9,9')).toBe(true);

    // Two raided outposts and only enough for one: the first keeps its place in the queue.
    const cost = scheduler.data.buildings.buildings.outpost!.cost;
    await db.query(
      `UPDATE villages SET plots = plots || jsonb_build_object(
           'o9,10', jsonb_build_object('building', 'outpost', 'level', 0, 'terrain', 'plains', 'peak', 1),
           'o9,11', jsonb_build_object('building', 'outpost', 'level', 0, 'terrain', 'plains', 'peak', 1)),
         queue = '[]', amounts = $3, settled_at = $2 WHERE id = $1`,
      [village.id, now, JSON.stringify({ wood: cost.wood + 10, stone: cost.stone + 10, grain: cost.grain + 10, iron: cost.iron + 10 })],
    );
    await db.query(`UPDATE villages SET plots = plots - 'o9,9' WHERE id = $1`, [village.id]);
    // Placed again, so it runs now.
    await call('POST', `/v1/villages/${village.id}/orders/${rebuild.body.order.id}/cancel`, lada.token);
    const partial = await order({ kind: 'rebuild' });
    expect(partial.body.order.lastResult).toBe('Rebuilding the outpost at (9, 10)');
    expect(partial.body.village.queue.map((q: { plot: string }) => q.plot)).toEqual(['o9,10']);

    // Cancelled orders stop.
    const cancel = await call('POST', `/v1/villages/${village.id}/orders/${train.body.order.id}/cancel`, lada.token);
    expect(cancel.status).toBe(200);
    const left = (await world()).orders;
    expect(left.map((o: { kind: string }) => o.kind).sort()).toEqual(['rebuild', 'surplus']);
    // Stop the rest too: later tests move the clock days ahead, and every
    // world in the schema catches up on each tick.
    for (const o of left) await call('POST', `/v1/villages/${village.id}/orders/${o.id}/cancel`, lada.token);
  });

  it('tells players what happened: pushes for danger, a daily digest for the rest', villagesFirst(async () => {
    const mira = await guest('Mira');
    const created = await call('POST', '/v1/worlds', mira.token, { name: 'Notices', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, mira.token);
    await withoutStarterCamps(worldId);
    const village = started.body.villages[0];
    const inbox = async () => (await call('GET', `/v1/worlds/${worldId}/notifications`, mira.token)).body;

    // Preferences and a device.
    const prefs = await call('PATCH', '/v1/me/notifications', mira.token, { quietStart: 1320, quietEnd: 420, digestHour: 20 });
    expect(prefs.body.prefs).toEqual({ quietStart: 1320, quietEnd: 420, utcOffsetMinutes: 0, digestHour: 20, pushOff: [] });
    expect((await call('POST', '/v1/me/devices', mira.token, { token: 'phone-token-123', platform: 'android' })).status).toBe(200);

    // (What the bridge's first quest told everyone at the start is not what this test is about.)
    await call('POST', `/v1/worlds/${worldId}/notifications/read`, mira.token);
    // A small build goes to the digest (its getting-started notice is not what this test is about).
    await db.query(`UPDATE world_members SET onboarding = '{"build": "done"}' WHERE world_id = $1`, [worldId]);
    const build = await call('POST', `/v1/villages/${village.id}/build`, mira.token, { plot: 'f0' });
    now = new Date(build.body.village.queue[0].completesAt);
    await tick(db, now, scheduler);
    let box = await inbox();
    expect(box.notifications[0]).toMatchObject({ kind: 'build_done', tier: 'digest', read: false });
    expect(box.unread).toBe(1);

    // The horde: a warning, then the attack, both pushed.
    now = new Date(started.body.waves[0].spawnAt);
    await tick(db, now, scheduler);
    const wave = (await call('GET', `/v1/worlds/${worldId}`, mira.token)).body.waves[0];
    now = new Date(wave.arrivesAt);
    await tick(db, now, scheduler);
    box = await inbox();
    const kinds = box.notifications.map((n: { kind: string }) => n.kind);
    expect(kinds).toContain('wave_soon');
    expect(kinds).toContain('under_attack');
    expect(box.notifications.find((n: { kind: string }) => n.kind === 'wave_soon').title).toMatch(/A horde is coming to/);

    // Pushes go to the phone, except in quiet hours.
    const sent: string[] = [];
    const sender = { send: async (tokens: readonly string[], message: { title: string }) => (sent.push(`${tokens[0]}: ${message.title}`), []) };
    const noon = new Date('2026-07-01T12:00:00Z');
    // Older tests' notifications are long sent; only hers are pending.
    await db.query(`UPDATE notifications SET pushed_at = now() WHERE account_id <> $1`, [mira.accountId]);
    // Only the pushes: moving a digest notice past the world's clock would keep it out of every digest.
    await db.query(`UPDATE notifications SET created_at = $1 WHERE account_id = $2 AND tier = 'push'`, [new Date(noon.getTime() - 60_000), mira.accountId]);
    expect(await pushPending(db, scheduler.data, null, new Date('2026-07-01T23:00:00Z'))).toBe(0);
    await db.query(`UPDATE notifications SET pushed_at = NULL WHERE account_id = $1`, [mira.accountId]);
    expect(await pushPending(db, scheduler.data, sender, new Date('2026-07-01T23:00:00Z'))).toBe(0);
    expect(await pushPending(db, scheduler.data, sender, noon)).toBeGreaterThanOrEqual(2);
    expect(sent.some((line) => line.startsWith('phone-token-123: A horde is coming'))).toBe(true);
    // (The bridge's quest notices speak of builders; that is not a build.)
    expect(sent.some((line) => /build/i.test(line) && !/builders/i.test(line))).toBe(false);

    // A topic switched off isn't pushed (unknown topics are dropped).
    const off = await call('PATCH', '/v1/me/notifications', mira.token, { pushOff: ['hordes', 'hordes', 'nonsense'] });
    expect(off.body.prefs).toMatchObject({ digestHour: 20, pushOff: ['hordes'] });
    sent.length = 0;
    await db.query(`UPDATE notifications SET pushed_at = NULL WHERE account_id = $1`, [mira.accountId]);
    expect(await pushPending(db, scheduler.data, sender, noon)).toBeGreaterThanOrEqual(1);
    expect(sent.some((line) => /A horde is coming/.test(line))).toBe(false);
    expect(sent.length).toBeGreaterThan(0);
    await call('PATCH', '/v1/me/notifications', mira.token, { pushOff: [] });

    // The digest at 20:00 sums up the rest.
    const pendingDigests = async () => (await db.query<{ due_at: Date }>(
      `SELECT due_at FROM scheduled_events WHERE world_id = $1 AND type = 'daily_digest' AND status = 'pending'`,
      [worldId],
    )).rows;
    let rows = await pendingDigests();
    expect(rows).toHaveLength(1);
    // The first one was planned at the default hour (18:00), before she set
    // hers; depending on when the world started it may still be to come.
    if (rows[0]!.due_at.getUTCHours() !== 20) {
      now = new Date(Math.max(rows[0]!.due_at.getTime(), now.getTime()));
      await tick(db, now, scheduler);
      rows = await pendingDigests();
      expect(rows).toHaveLength(1);
    }
    // After the first one, digests come at her digest hour (20:00).
    expect(rows[0]!.due_at.getUTCHours()).toBe(20);
    now = new Date(Math.max(rows[0]!.due_at.getTime(), now.getTime()));
    await tick(db, now, scheduler);
    box = await inbox();
    const digests = box.notifications.filter((n: { kind: string }) => n.kind === 'digest');
    expect(digests[0]).toMatchObject({ tier: 'push', title: 'Today in Notices' });
    // The build was summed up in a digest (read from the table: the inbox is
    // a page, and daily events crowd it).
    const { rows: summed } = await db.query<{ body: string }>(
      `SELECT d.body FROM notifications n JOIN notifications d ON d.id = n.digest_id WHERE n.account_id = $1 AND n.kind = 'build_done'`,
      [mira.accountId],
    );
    expect(summed.map((d) => d.body)).toEqual(expect.arrayContaining([expect.stringMatching(/\d+ builds? finished/)]));
    const { rows: left } = await db.query(
      `SELECT 1 FROM notifications WHERE account_id = $1 AND tier = 'digest' AND digest_id IS NULL AND created_at <= $2`,
      [mira.accountId, now],
    );
    expect(left).toHaveLength(0);

    expect((await call('POST', `/v1/worlds/${worldId}/notifications/read`, mira.token)).status).toBe(200);
    expect((await inbox()).unread).toBe(0);
  }));

  it('sends armies: support that guards an ally, armies nearby that answer battles', async () => {
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = await call('POST', '/v1/worlds', vid.token, { name: 'Armies', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.body.inviteCode });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vid.token);
    const a = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.accountId);
    const b = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.accountId);
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, vid.token)).body;
    const village = async (id: number) => (await world()).villages.find((v: { id: number }) => v.id === id);
    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    const full = `jsonb_set(amounts, '{grain}', '1000')`;
    await db.query(`UPDATE villages SET garrison = '{"spearman": 30}', amounts = ${full} WHERE id = $1`, [a.id]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 10, "archer": 10}' WHERE id = $1`, [b.id]);
    // How low a village's grain may fall for armies: half its storage unless set.
    expect(a.armyFloor).toBeNull();
    expect((await call('PUT', `/v1/villages/${a.id}/army-floor`, vid.token, { grain: 0 })).body.armyFloor).toBe(0);
    expect((await call('PUT', `/v1/villages/${a.id}/army-floor`, ola.token, { grain: 0 })).status).toBe(403);
    expect((await village(a.id)).armyFloor).toBe(0);

    // Vid sends 20 spearmen to stand guard at Ola's village.
    const send = (body: object) => call('POST', `/v1/villages/${a.id}/armies`, vid.token, body);
    // Scouts march along, but not alone.
    expect((await send({ targetVillageId: b.id, units: { scout: 1 }, orders: 'support' })).body.message).toMatch(/at least one soldier/);
    expect((await send({ targetVillageId: a.id, units: { spearman: 1 }, orders: 'support' })).body.message).toMatch(/another village/);
    expect((await send({ targetVillageId: b.id, units: { spearman: 99 }, orders: 'support' })).body.message).toMatch(/Only 30/);
    const sent = await send({ targetVillageId: b.id, units: { spearman: 20 }, orders: 'support' });
    expect(sent.body.army).toMatchObject({ status: 'marching', orders: 'support', units: { spearman: 20 } });
    // They leave the garrison, with grain from its stores.
    expect((await village(a.id)).garrison.spearman).toBe(10);
    expect(sent.body.army.supply).toBeGreaterThan(0);
    now = new Date(sent.body.army.arrivesAt);
    await tick(db, now, scheduler);
    // Standing in Ola's village, it is quartered: her granary feeds it.
    const guarding = (await world()).armies[0];
    expect(guarding).toMatchObject({ id: sent.body.army.id, status: 'stationed', quarteredAt: now.toISOString() });

    // A horde strikes Ola's village: the guard fights beside her garrison.
    now = new Date(started.body.waves[0].spawnAt);
    await tick(db, now, scheduler);
    const { rows: first } = await db.query<{ arrives_at: Date }>(
      `UPDATE waves SET target_village_id = $2 WHERE id = $1 RETURNING arrives_at`,
      [started.body.waves[0].id, b.id],
    );
    now = new Date(first[0]!.arrives_at);
    await tick(db, now, scheduler);
    let w = await world();
    expect(w.battles[0]).toMatchObject({ villageId: b.id, defenderInitial: { spearman: 30, archer: 10 } });
    expect(w.armies.find((x: { id: number }) => x.id === sent.body.army.id).status).toBe('engaged');
    for (let i = 0; i < 12 && (await world()).battles[0].status === 'ongoing'; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
    }
    w = await world();
    const guard = w.armies.find((x: { id: number }) => x.id === sent.body.army.id);
    expect(['stationed', 'done']).toContain(guard.status);
    if (guard.status === 'stationed') {
      const recalled = await call('POST', `/v1/armies/${guard.id}/recall`, vid.token);
      expect(recalled.body.army.status).toBe('returning');
      expect((await call('POST', `/v1/armies/${guard.id}/recall`, vid.token)).body.message).toMatch(/already on their way home/);
      now = new Date(recalled.body.army.returnsAt);
      await tick(db, now, scheduler);
      const home = await village(a.id);
      expect(home.away.spearman ?? 0).toBe(0);
      expect(home.garrison.spearman).toBe(10 + guard.units.spearman);
    }

    // Next horde hits Vid: Ola's garrison stays home, but an army of hers
    // standing near Vid's village answers the battle.
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}', amounts = ${full} WHERE id = $1`, [b.id]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 30}', amounts = ${full} WHERE id = $1`, [a.id]);
    const landClient = await db.connect();
    const land = await loadLand(landClient, worldId).finally(() => landClient.release());
    const villageHexes = new Set((await world()).villages.map((v: { q: number; r: number }) => `${v.q},${v.r}`));
    const post = [...land.entries()]
      .map(([key, t]) => ({ q: Number(key.split(',')[0]), r: Number(key.split(',')[1]), t }))
      .find((c) => scheduler.data.terrain.terrain[c.t].moveCost !== null && !villageHexes.has(`${c.q},${c.r}`) && hexDistance(hex(c.q, c.r), hex(a.q, a.r)) === 2)!;
    const posted = await call('POST', `/v1/villages/${b.id}/armies`, ola.token, { target: { q: post.q, r: post.r }, units: { spearman: 10 }, orders: 'hold' });
    expect(posted.body.army).toMatchObject({ orders: 'hold', respond: true });
    // Hers answers battles nearby unless told otherwise.
    expect((await call('POST', `/v1/armies/${posted.body.army.id}/respond`, ola.token, { respond: false })).body.army.respond).toBe(false);
    expect((await call('POST', `/v1/armies/${posted.body.army.id}/respond`, vid.token, { respond: true })).status).toBe(403);
    expect((await call('POST', `/v1/armies/${posted.body.army.id}/respond`, ola.token, { respond: true })).body.army.respond).toBe(true);
    const second = (await world()).waves.find((x: { status: string }) => x.status === 'scheduled');
    // It stands there before the horde comes.
    now = new Date(Math.max(new Date(posted.body.army.arrivesAt).getTime(), new Date(second.spawnAt).getTime()));
    await tick(db, now, scheduler);
    expect((await world()).armies.find((x: { id: number }) => x.id === posted.body.army.id).status).toBe('stationed');
    const { rows: next } = await db.query<{ arrives_at: Date }>(
      `UPDATE waves SET target_village_id = $2, composition = '{"grey_wolf": 60}', arrives_at = GREATEST(arrives_at, $3) WHERE id = $1 RETURNING arrives_at`,
      [second.id, a.id, now],
    );
    // (Its road, drawn by the world's seed, may cross the post: here it
    // marches past it, to Vid's village.)
    await db.query(
      "UPDATE scheduled_events SET status = 'done' WHERE world_id = $1 AND type = 'field_intercept' AND status = 'pending' AND payload @> $2::jsonb",
      [worldId, JSON.stringify({ waveId: second.id })],
    );
    now = new Date(next[0]!.arrives_at);
    await tick(db, now, scheduler);
    w = await world();
    // No village sends its garrison; the army nearby marches.
    expect(w.armies.filter((x: { id: number; homeVillageId: number; orders: string }) => x.homeVillageId === b.id && x.orders === 'reinforce' && x.id !== posted.body.army.id)).toHaveLength(0);
    const help = w.armies.find((x: { id: number }) => x.id === posted.body.army.id);
    expect(help).toMatchObject({ status: 'marching', orders: 'reinforce', targetVillageId: a.id, units: { spearman: 10 }, post: { q: post.q, r: post.r, villageId: null } });
    // Let it arrive in time for the first round.
    await db.query(`UPDATE scheduled_events SET due_at = $2 WHERE type = 'army_arrive' AND payload @> $1::jsonb AND status = 'pending'`, [
      JSON.stringify({ armyId: help.id }),
      new Date(now.getTime() + 1),
    ]);
    await db.query('UPDATE armies SET arrives_at = $2 WHERE id = $1', [help.id, new Date(now.getTime() + 1)]);
    now = new Date(now.getTime() + roundMs);
    await tick(db, now, scheduler);
    w = await world();
    const battle = w.battles.find((x: { villageId: number }) => x.villageId === a.id);
    expect(battle.rounds[0].joined).toEqual([expect.objectContaining({ armyId: help.id, villageId: b.id, orders: 'reinforce' })]);
    expect(battle.defenderInitial.spearman).toBe(40);
    for (let i = 0; i < 12 && (await world()).battles.find((x: { id: number }) => x.id === battle.id).status === 'ongoing'; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
    }
    // Once it is over, it goes back where it stood (or home, beaten).
    const after = (await world()).armies.find((x: { id: number }) => x.id === help.id);
    if (after.status === 'marching') expect(after).toMatchObject({ orders: 'hold', target: [post.q, post.r], post: null });
    else expect(['returning', 'done']).toContain(after.status);
  });

  it('holds a hex: field battles with a fort and a hero, and a horde that breaks through', async () => {
    const mira = await guest('Mira');
    const created = await call('POST', '/v1/worlds', mira.token, { name: 'Field', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, mira.token);
    await withoutStarterCamps(worldId);
    const home = started.body.villages[0];
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, mira.token)).body;
    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    const terrain = new Map<string, TerrainId>(started.body.map.hexes.map(([q, r, t]: [number, number, TerrainId]) => [`${q},${r}`, t]));
    await db.query(`UPDATE villages SET garrison = '{"spearman": 400, "archer": 200}', amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [home.id]);

    // The first horde sets out; Mira picks a hex on its road two steps short of her village.
    const first = started.body.waves[0];
    now = new Date(first.spawnAt);
    await tick(db, now, scheduler);
    const marching = (await world()).waves.find((x: { id: number }) => x.id === first.id);
    // A hex on the road a few steps short of the village: in fort range,
    // not the Holy City (no forts there).
    // (and no ancient site or camp: daily events and waves may have raised
    // some since the start, wherever the random seed put them)
    const standing = await world();
    const ancient = new Set(
      [...standing.sites, ...started.body.sites, ...standing.camps].map((s: { q: number; r: number }) => `${s.q},${s.r}`),
    );
    const holdable = (path: [number, number, number][]) =>
      path.slice(0, -1).reverse().find(([pq, pr]) => {
        const d = hexDistance(hex(pq, pr), hex(home.q, home.r));
        return d >= 2 && d <= 4 && (pq !== 0 || pr !== 0) && !ancient.has(`${pq},${pr}`);
      })!;
    const [q, r, atMs] = holdable(marching.path);
    const meetAt = new Date(new Date(marching.spawnAt).getTime() + atMs);

    // (Winter ate the grain since the start: the stores filled again.)
    await db.query(`UPDATE villages SET amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}', settled_at = $2 WHERE id = $1`, [home.id, now]);
    // A fort first: not on the village, not too far, then on the hex.
    const fort = (body: object) => call('POST', `/v1/villages/${home.id}/forts`, mira.token, body);
    expect((await fort({ q: home.q, r: home.r })).body.message).toMatch(/within/);
    expect((await fort({ q: home.q + 9, r: home.r })).body.message).toMatch(/within/);
    const built = await fort({ q, r });
    expect(built.body.fort).toMatchObject({ q, r, status: 'building' });
    expect((await fort({ q, r })).body.message).toMatch(/already/);
    const cost = scheduler.data.field.fort.cost;
    const village = (await world()).villages[0];
    expect(village.resources.amounts.stone).toBeLessThanOrEqual(5000 - cost.stone + 1);

    // The hold army, led by Mira's hero.
    const send = (body: object) => call('POST', `/v1/villages/${home.id}/armies`, mira.token, body);
    expect((await send({ units: { spearman: 1 }, orders: 'hold' })).body.message).toMatch(/which hex/);
    const held = await send({ target: { q, r }, units: { spearman: 300, archer: 150 }, orders: 'hold', withHero: true });
    expect(held.body.army).toMatchObject({ status: 'marching', orders: 'hold', target: [q, r], targetVillageId: null });
    let w = await world();
    expect(w.heroes[0]).toMatchObject({ status: 'with_army' });
    // Let the army dig in well before the horde (time for an ambush) and the fort finish.
    const early = new Date(now.getTime() + 1);
    await db.query(`UPDATE armies SET arrives_at = $2 WHERE id = $1`, [held.body.army.id, early]);
    await db.query(`UPDATE scheduled_events SET due_at = $2 WHERE type IN ('army_arrive', 'fort_complete') AND status = 'pending' AND world_id = $1`, [worldId, early]);
    now = early;
    await tick(db, now, scheduler);
    w = await world();
    expect(w.armies[0].status).toBe('stationed');
    expect(w.forts[0]).toMatchObject({ q, r, status: 'standing' });
    const xpBefore = w.heroes[0].xp;
    // The Iron Span is being built: holding the fort answers its strong-point quest.
    const ironSpan = scheduler.data.bridge.stages.findIndex((s) => s.quests.some((x) => x.kind === 'choke'));
    await db.query(`UPDATE bridges SET state = state || jsonb_build_object('stage', $2::int) WHERE world_id = $1`, [worldId, ironSpan]);

    now = meetAt;
    await tick(db, now, scheduler);
    w = await world();
    let battle = w.battles[0];
    const cover = scheduler.data.field.ambush.terrain.includes(terrain.get(`${q},${r}`)!);
    expect(battle).toMatchObject({ villageId: null, q, r, status: 'ongoing', setup: { fort: true, ambush: cover } });
    expect(battle.defenderInitial).toEqual({ spearman: 300, archer: 150 });
    expect(w.waves.find((x: { id: number }) => x.id === first.id).status).toBe('battling');
    for (let i = 0; i < 12 && battle.status === 'ongoing'; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
      battle = (await world()).battles.find((x: { id: number }) => x.id === battle.id);
    }
    expect(battle.status).toBe('defended');
    w = await world();
    expect(w.waves.some((x: { id: number }) => x.id === first.id)).toBe(false);
    expect(w.armies[0].status).toBe('stationed');
    expect(w.heroes[0].status).toBe('with_army');
    expect(w.heroes[0].level > 1 || w.heroes[0].xp > xpBefore).toBe(true);
    // The village never saw a battle.
    expect(w.battles.filter((x: { villageId: number | null }) => x.villageId !== null)).toEqual([]);

    // Called home, the army brings the hero back.
    const recalled = await call('POST', `/v1/armies/${held.body.army.id}/recall`, mira.token);
    expect(recalled.body.army.status).toBe('returning');
    now = new Date(recalled.body.army.returnsAt);
    await tick(db, now, scheduler);
    w = await world();
    expect(w.heroes[0]).toMatchObject({ status: 'home', villageId: home.id });
    expect(w.villages[0].away.spearman ?? 0).toBe(0);

    // The next horde meets a lone spearman, breaks through, and reaches the village late.
    const second = w.waves.find((x: { status: string }) => x.status === 'scheduled');
    now = new Date(second.spawnAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE waves SET target_village_id = $2 WHERE id = $1', [second.id, home.id]);
    const next = (await world()).waves.find((x: { id: number }) => x.id === second.id);
    const [q2, r2, atMs2] = holdable(next.path);
    const lone = await send({ target: { q: q2, r: r2 }, units: { spearman: 1 }, orders: 'hold' });
    // It gets there at once (its arrival and the event that brings it).
    await db.query(`UPDATE scheduled_events SET due_at = $2 WHERE type = 'army_arrive' AND status = 'pending' AND world_id = $1`, [worldId, new Date(now.getTime() + 1)]);
    await db.query('UPDATE armies SET arrives_at = $2 WHERE id = $1', [lone.body.army.id, new Date(now.getTime() + 1)]);
    now = new Date(new Date(next.spawnAt).getTime() + atMs2);
    await tick(db, now, scheduler);
    let fight = (await world()).battles.find((x: { q: number; r: number; status: string }) => x.q === q2 && x.r === r2 && x.status === 'ongoing');
    expect(fight).toBeTruthy();
    for (let i = 0; i < 12 && fight.status === 'ongoing'; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
      fight = (await world()).battles.find((x: { id: number }) => x.id === fight.id);
    }
    expect(fight.status).toBe('raided');
    w = await world();
    const late = w.waves.find((x: { id: number }) => x.id === second.id);
    expect(late.status).toBe('marching');
    expect(new Date(late.arrivesAt).getTime()).toBe(new Date(next.arrivesAt).getTime() + (now.getTime() - (new Date(next.spawnAt).getTime() + atMs2)));
    expect(['returning', 'done']).toContain(w.armies.find((x: { id: number }) => x.id === lone.body.army.id).status);
    // The old arrival time passes quietly; the new one starts the village
    // battle. (This horde's battle: on some maps another horde reaches the
    // village in between.)
    const atHome = (x: { villageId: number | null; waveId: number | null }) => x.villageId === home.id && x.waveId === second.id;
    now = new Date(next.arrivesAt);
    await tick(db, now, scheduler);
    expect((await world()).battles.some(atHome)).toBe(false);
    now = new Date(late.arrivesAt);
    await tick(db, now, scheduler);
    expect((await world()).battles.some(atHome)).toBe(true);
  });

  it('hordes raid or raze, roam on, settle into camps and strike the Holy City', async () => {
    const lada = await guest('Lada');
    const created = await call('POST', '/v1/worlds', lada.token, { name: 'Horde', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, lada.token);
    const home = started.body.villages[0];
    expect(started.body.sanctity).toBe(scheduler.data.horde.holyCity.sanctity);
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, lada.token)).body;
    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    const fight = async (battleId: number) => {
      let battle = (await world()).battles.find((b: { id: number }) => b.id === battleId);
      for (let i = 0; i < 12 && battle.status === 'ongoing'; i++) {
        now = new Date(now.getTime() + roundMs);
        await tick(db, now, scheduler);
        battle = (await world()).battles.find((b: { id: number }) => b.id === battleId);
      }
      return battle;
    };

    // A later horde (past the early raiding parties) breaks the empty village and burns it.
    const first = started.body.waves[0];
    now = new Date(first.spawnAt);
    await tick(db, now, scheduler);
    // Monsters pick their target erratically: make sure it is the village, and
    // play a later wave (until it has decided).
    await db.query('UPDATE waves SET target_village_id = $2, index = 7 WHERE id = $1', [first.id, home.id]);
    now = new Date((await world()).waves.find((w: { id: number }) => w.id === first.id).arrivesAt);
    await tick(db, now, scheduler);
    let battle = await fight((await world()).battles[0].id);
    expect(battle).toMatchObject({ villageId: home.id, status: 'raided', loot: null, decision: { choice: 'raze' } });
    let wave = (await world()).waves.find((w: { id: number }) => w.id === first.id);
    expect(wave.status).toBe('razing');
    await db.query('UPDATE waves SET index = 0 WHERE id = $1', [first.id]);
    now = new Date(wave.endsAt);
    await tick(db, now, scheduler);
    let w = await world();
    const ruin = w.villages.find((v: { id: number }) => v.id === home.id);
    expect(ruin.ruin).toMatchObject({ since: now.toISOString(), rebuildingUntil: null });
    expect(ruin.plots.c0.level).toBe(0);
    // Nothing left standing: a refugee camp near the Holy City, which hordes never raze.
    const refuge = w.villages.find((v: { refuge: boolean }) => v.refuge);
    expect(refuge).toMatchObject({ ownerAccountId: lada.accountId });
    expect(Math.max(Math.abs(refuge.q), Math.abs(refuge.r), Math.abs(refuge.q + refuge.r))).toBeGreaterThanOrEqual(2);
    const moved = w.waves.find((x: { id: number }) => x.id === first.id);
    if (moved) expect(moved.struck).toEqual([home.id]);
    expect((await call('POST', `/v1/villages/${home.id}/build`, lada.token, { building: 'barracks' })).body.message).toMatch(/ruins/);

    // With no village standing, Mokosh's mercy blesses Lada for a while.
    expect(w.members.find((m: { accountId: number }) => m.accountId === lada.accountId).mercyUntil).not.toBeNull();
    // And she rebuilds for free, over 8 game hours (rather than 6 for a share
    // of what stood).
    const amountsBefore = ruin.resources.amounts;
    const rebuilt = await call('POST', `/v1/villages/${home.id}/rebuild`, lada.token);
    expect(rebuilt.body.village.ruin.rebuildingUntil).toBeTruthy();
    expect(new Date(rebuilt.body.village.ruin.rebuildingUntil).getTime() - now.getTime()).toBe((scheduler.data.horde.ruins.homelessRebuildHours * 3_600_000) / 10);
    expect(rebuilt.body.village.resources.amounts.wood).toBeGreaterThanOrEqual(Math.floor(amountsBefore.wood));
    expect((await call('POST', `/v1/villages/${home.id}/rebuild`, lada.token)).body.message).toMatch(/already/);
    now = new Date(rebuilt.body.village.ruin.rebuildingUntil);
    await tick(db, now, scheduler);
    const standing = (await world()).villages.find((v: { id: number }) => v.id === home.id);
    expect(standing.ruin).toBeNull();
    expect(standing.plots.c0.level).toBe(1);

    // Out of time on its rampage clock, a horde makes camp after its raid.
    w = await world();
    const second = w.waves.find((x: { status: string }) => x.status === 'scheduled');
    now = new Date(second.spawnAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE waves SET target_village_id = $2 WHERE id = $1', [second.id, home.id]);
    const marching = (await world()).waves.find((x: { id: number }) => x.id === second.id);
    now = new Date(marching.arrivesAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE waves SET rampage_ends_at = $2 WHERE id = $1', [second.id, now]);
    battle = await fight((await world()).battles.find((b: { waveId: number }) => b.waveId === second.id).id);
    expect(battle.decision).toEqual({ choice: 'raid', reasons: ['an early raiding party'] });
    w = await world();
    expect(w.waves.some((x: { id: number }) => x.id === second.id)).toBe(false);
    const settled = w.camps.filter((c: { waveId: number }) => c.waveId === second.id);
    expect(settled.length).toBeGreaterThanOrEqual(1);
    expect(settled[0]).toMatchObject({ front: second.front, kind: second.front === 'north' ? 'lair' : 'bandit' });
    expect(settled[0].size).toBeGreaterThan(0);

    // A horde at the Holy City fights its guard; winning costs Sanctity.
    const third = w.waves.find((x: { status: string }) => x.status === 'scheduled');
    now = new Date(third.spawnAt);
    await tick(db, now, scheduler);
    // A host of its own front's troops (another front's would fight with no
    // stats at all), big enough to win whatever the rounds roll.
    const own = Object.keys(scheduler.data.enemies.fronts[third.front as 'north']!.units).slice(0, 2);
    const { rows } = await db.query<{ arrives_at: Date }>(
      `UPDATE waves SET target_village_id = NULL, composition = $2 WHERE id = $1 RETURNING arrives_at`,
      [third.id, JSON.stringify(Object.fromEntries(own.map((unit) => [unit, 1200])))],
    );
    now = new Date(rows[0]!.arrives_at);
    await tick(db, now, scheduler);
    w = await world();
    const siege = w.battles.find((b: { waveId: number }) => b.waveId === third.id);
    expect(siege).toMatchObject({ villageId: null, q: 0, r: 0, setup: { holyCity: true } });
    battle = await fight(siege.id);
    expect(battle.status).toBe('raided');
    w = await world();
    expect(w.sanctity).toBeLessThan(scheduler.data.horde.holyCity.sanctity);
  });

  it('camps rise after waves and grow, ambush caravans, fall to armies; empty forts turn bandit', async () => {
    const bogdan = await guest('Bogdan');
    const created = await call('POST', '/v1/worlds', bogdan.token, { name: 'Camps', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, bogdan.token);
    const home = started.body.villages[0];
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, bogdan.token)).body;
    const village = async () => (await world()).villages.find((v: { id: number }) => v.id === home.id);
    const roundMs = scheduler.data.battle.roundMinutes * 60_000;
    const hourMs = 3_600_000 / 10;
    await db.query(
      `UPDATE villages SET garrison = '{"spearman": 200, "archer": 120}', amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}',
         plots = plots || '{"c1": {"building": "caravan_yard", "level": 3}}', levels = levels || '{"caravan_yard": 3}' WHERE id = $1`,
      [home.id],
    );
    // No horde that reaches the Holy City may end the run before the forts
    // are tried (a lost world runs no more events).
    await db.query('UPDATE worlds SET sanctity = 1000000 WHERE id = $1', [worldId]);

    // The garrison beats the first horde; a camp of its front rises near its road.
    const first = started.body.waves[0];
    now = new Date(first.spawnAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE waves SET target_village_id = $2 WHERE id = $1', [first.id, home.id]);
    now = new Date((await world()).waves.find((w: { id: number }) => w.id === first.id).arrivesAt);
    await tick(db, now, scheduler);
    for (let i = 0; i < 12; i++) {
      now = new Date(now.getTime() + roundMs);
      await tick(db, now, scheduler);
    }
    let w = await world();
    expect(w.battles[0]).toMatchObject({ villageId: home.id, status: 'defended' });
    const camp = w.camps.find((c: { waveId: number }) => c.waveId === first.id);
    expect(camp).toMatchObject({ front: first.front, kind: first.front === 'north' ? 'lair' : 'bandit' });
    const size = camp.size;

    // A day later it has grown. (No horde sets out meanwhile to draw it off:
    // battles of 10 real minutes a round take most of a game day here.)
    await db.query(
      `UPDATE scheduled_events SET due_at = due_at + interval '30 days' WHERE world_id = $1 AND status = 'pending' AND type IN ('wave_spawn', 'wave_warning')`,
      [worldId],
    );
    now = new Date(now.getTime() + 24 * hourMs);
    await tick(db, now, scheduler);
    expect((await world()).camps.find((c: { id: number }) => c.id === camp.id).size).toBeGreaterThan(size);

    // A camp on the road to the Holy City robs an unguarded caravan; an escort beats it off.
    const terrain = new Map<string, TerrainId>(started.body.map.hexes.map(([q, r, t]: [number, number, TerrainId]) => [`${q},${r}`, t]));
    const road = roadRoute(scheduler.data, terrain, hex(home.q, home.r), hex(0, 0), scheduler.data.logistics.caravan.speed, 10);
    const mid = road[Math.floor(road.length / 2)]!;
    const { rows: bandits } = await db.query<{ id: number }>(
      `INSERT INTO camps (world_id, kind, front, q, r, units, created_at) VALUES ($1, 'bandit', 'south', $2, $3, '{"zealot": 12}', $4) RETURNING id`,
      [worldId, mid.q, mid.r, now],
    );
    const load = { wood: 400, stone: 0, grain: 0, iron: 0 };
    const send = (escort?: object) => call('POST', `/v1/villages/${home.id}/caravans`, bogdan.token, { destinationVillageId: null, load, ...(escort ? { escort } : {}) });
    const robbed = await send();
    const guarded = await send({ archer: 40 });
    expect(guarded.body.caravan.escort).toEqual({ archer: 40 });
    expect((await village()).away.archer).toBe(40);
    now = new Date(guarded.body.caravan.returnsAt);
    await tick(db, now, scheduler);
    w = await world();
    const trips = (id: number) => w.caravans.find((c: { id: number }) => c.id === id);
    expect(trips(robbed.body.caravan.id).ambush).toMatchObject({ campId: bandits[0]!.id, beatenOff: false, lost: { wood: 200 } });
    expect(trips(guarded.body.caravan.id).ambush).toMatchObject({ beatenOff: true, lost: { wood: 0 } });
    expect(w.vault.amounts.wood).toBe(600);
    expect((await village()).away.archer ?? 0).toBe(0);

    // An army clears the camp and carries its loot home.
    const target = w.camps.find((c: { id: number }) => c.id === camp.id);
    const army = await call('POST', `/v1/villages/${home.id}/armies`, bogdan.token, {
      target: { q: target.q, r: target.r },
      units: { spearman: 150, archer: 60 },
      orders: 'clear',
    });
    expect(army.body.army).toMatchObject({ orders: 'clear', target: [target.q, target.r] });
    expect((await call('POST', `/v1/villages/${home.id}/armies`, bogdan.token, { target: { q: home.q, r: home.r }, units: { spearman: 1 }, orders: 'clear' })).body.message).toMatch(/no camp/);
    now = new Date(army.body.army.arrivesAt);
    await tick(db, now, scheduler);
    w = await world();
    const storm = w.battles.find((b: { campId: number }) => b.campId === camp.id);
    expect(storm).toMatchObject({ status: 'cleared', waveId: null, q: target.q, r: target.r });
    expect(storm.loot.wood).toBeGreaterThan(0);
    expect(w.camps.some((c: { id: number }) => c.id === camp.id)).toBe(false);
    const marching = w.armies.find((a: { id: number }) => a.id === army.body.army.id);
    // Its spoils went home at once; it stands on the camp's hex until called home.
    expect(marching).toMatchObject({ status: 'stationed', orders: 'hold', loot: null });
    expect([0, 1]).toContain(w.embers);
    expect((await village()).resources.amounts.iron).toBeGreaterThan(0);
    const called = await call('POST', `/v1/armies/${marching.id}/recall`, bogdan.token);
    expect(called.body.army.status).toBe('returning');
    now = new Date(called.body.army.returnsAt);
    await tick(db, now, scheduler);

    // A fort with no grain that nobody holds falls to bandits.
    const taken = new Set(w.camps.map((c: { q: number; r: number }) => `${c.q},${c.r}`));
    const [sq, sr] = [...terrain.entries()]
      .map(([key, t]) => [...key.split(',').map(Number), t] as [number, number, TerrainId])
      .find(([q, r, t]) => ['plains', 'forest', 'hills'].includes(t) && hexDistance(hex(q, r), hex(home.q, home.r)) === 2 && !taken.has(`${q},${r}`))!;
    const site = { q: sq, r: sr };
    await db.query(`UPDATE villages SET amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [home.id]);
    const fort = await call('POST', `/v1/villages/${home.id}/forts`, bogdan.token, { q: site.q, r: site.r });
    expect(fort.body.fort.status).toBe('building');
    now = new Date(new Date(fort.body.fort.completesAt).getTime() + scheduler.data.forts.takeoverHours * hourMs + 1);
    await tick(db, now, scheduler);
    w = await world();
    expect(w.forts.some((f: { q: number; r: number }) => f.q === site.q && f.r === site.r)).toBe(false);
    expect(w.camps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'bandit', q: site.q, r: site.r })]));
  });

  it('difficulty sets wave sizes; quiet hours set by the host hold hordes back', villagesFirst(async () => {
    const yara = await guest('Yara');
    const stranger = await guest('Stranger');
    const created = await call('POST', '/v1/worlds', yara.token, { name: 'Ducal', maxPlayers: 1, speed: 10, difficulty: 'duke' });
    expect(created.body.difficulty).toBe('duke');
    expect((await call('POST', '/v1/worlds', yara.token, { name: 'Bad', difficulty: 'impossible' })).status).toBe(400);
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, yara.token);
    const home = started.body.villages[0];
    // A Duke's waves come at the usual size, twice blessed.
    const { rows: sizes } = await db.query<{ composition: Record<string, number>; blessings: string[] }>('SELECT composition, blessings FROM waves WHERE world_id = $1 AND index = 0', [worldId]);
    expect(Object.values(sizes[0]!.composition).reduce((a, b) => a + b, 0)).toBe(Math.round(scheduler.data.waves.baseUnits * scheduler.data.difficulty.presets.duke.waveScale));
    expect(sizes[0]!.blessings).toHaveLength(2);
    expect(started.body.waves[0].blessings).toEqual(sizes[0]!.blessings);

    // Quiet hours: the longest window (12 hours) from the moment the first
    // horde sets out; one longer is refused.
    const first = started.body.waves[0];
    const spawnAt = new Date(first.spawnAt);
    const minute = spawnAt.getUTCHours() * 60 + spawnAt.getUTCMinutes();
    const quiet = { start: minute, end: (minute + 720) % 1440, utcOffsetMinutes: 0 };
    expect((await call('PUT', `/v1/worlds/${worldId}/quiet`, stranger.token, quiet)).status).toBe(403);
    expect((await call('PUT', `/v1/worlds/${worldId}/quiet`, yara.token, { ...quiet, end: (minute + 780) % 1440 })).body.message).toMatch(/at most 12 hours/);
    const set = await call('PUT', `/v1/worlds/${worldId}/quiet`, yara.token, quiet);
    expect(set.body.quietHours).toEqual(quiet);
    now = spawnAt;
    await tick(db, now, scheduler);
    const marching = (await call('GET', `/v1/worlds/${worldId}`, yara.token)).body.waves[0];
    const end = new Date(Math.floor(spawnAt.getTime() / 60_000) * 60_000 + 720 * 60_000);
    expect(marching.arrivesAt).toBe(end.toISOString());
    expect(marching.path.at(-1)[2]).toBe(end.getTime() - spawnAt.getTime());
    // It waits outside until the window ends, then attacks.
    now = new Date(end.getTime() - 60_000);
    await tick(db, now, scheduler);
    expect((await call('GET', `/v1/worlds/${worldId}`, yara.token)).body.battles).toEqual([]);
    now = end;
    await tick(db, now, scheduler);
    expect((await call('GET', `/v1/worlds/${worldId}`, yara.token)).body.battles[0]).toMatchObject({ villageId: home.id });
    // Cleared quiet hours.
    expect((await call('PUT', `/v1/worlds/${worldId}/quiet`, yara.token, { start: null, end: null })).body.quietHours).toBeNull();
  }));

  it('lifts a horde too weak for the group to the floor; none comes weaker after', villagesFirst(async () => {
    const tamara = await guest('Tamara');
    const created = await call('POST', '/v1/worlds', tamara.token, { name: 'Floored', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, tamara.token);
    const home = started.body.villages[0];
    // A strong garrison, within its army slots (a horde has at most 1.2 x
    // them of troops): the next horde planned must match it (alone: one player's worth).
    await db.query('UPDATE villages SET garrison = garrison || $2::jsonb WHERE id = $1', [home.id, JSON.stringify({ spearman: 45 })]);
    now = new Date(started.body.waves[0].spawnAt);
    await tick(db, now, scheduler);
    const { rows } = await db.query<{ index: number; front: string; composition: Record<string, number> }>(
      'SELECT index, front, composition FROM waves WHERE world_id = $1 AND band_of IS NULL ORDER BY index',
      [worldId],
    );
    const next = rows.at(-1)!;
    expect(next.index).toBe(scheduler.data.waves.upcoming);
    const { rows: villages } = await db.query<{ garrison: Record<string, number> }>('SELECT garrison FROM villages WHERE id = $1', [home.id]);
    const armyPower = Object.entries(villages[0]!.garrison).reduce((sum, [unit, n]) => sum + n * unitPower(scheduler.data, unit), 0);
    const power = hordePower(scheduler.data, next.front, next.composition);
    expect(power).toBeGreaterThanOrEqual(armyPower * 0.95);
    const { rows: floor } = await db.query<{ horde_floor: number }>('SELECT horde_floor FROM worlds WHERE id = $1', [worldId]);
    expect(Number(floor[0]!.horde_floor)).toBeCloseTo(power);
  }));

  it('explores ancient sites: guardians, a search, and finds such as lore scrolls for the whole group', async () => {
    const vesna = await guest('Vesna');
    const ilya = await guest('Ilya');
    const created = await call('POST', '/v1/worlds', vesna.token, { name: 'Sites', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', ilya.token, { inviteCode: created.body.inviteCode });
    const started = await call('POST', `/v1/worlds/${worldId}/start`, vesna.token);
    const home = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vesna.accountId);
    const theirs = started.body.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ilya.accountId);
    const world = async () => (await call('GET', `/v1/worlds/${worldId}`, vesna.token)).body;
    expect(started.body.sites.length).toBeGreaterThanOrEqual(scheduler.data.sites.placement.min);
    expect(started.body.sites.every((s: { status: string; guardians: null }) => s.status === 'unexplored' && s.guardians === null)).toBe(true);
    // Two sites the village has a road to (a river with no bridge can cut one off).
    const landClient = await db.connect();
    const land = await loadLand(landClient, worldId).finally(() => landClient.release());
    const reachable = (started.body.sites as { id: number; q: number; r: number; kind: string }[]).filter((s) => {
      try {
        roadRoute(scheduler.data, land, hex(home.q, home.r), hex(s.q, s.r), 1, 10);
        return true;
      } catch {
        return false;
      }
    });
    const [watched, idol] = reachable;
    await db.query(`UPDATE sites SET guardians = '{"cave_bear": 30}' WHERE id = $1`, [watched!.id]);
    await db.query(`UPDATE sites SET guardians = '{"grey_wolf": 3}', kind = 'stone_idol' WHERE id = $1`, [idol!.id]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 80, "scout": 6}' WHERE id = $1`, [home.id]);
    const send = (target: { q: number; r: number }, units: object, extra: object = {}) =>
      call('POST', `/v1/villages/${home.id}/armies`, vesna.token, { target: { q: target.q, r: target.r }, units, orders: 'explore', ...extra });
    expect((await send({ q: home.q, r: home.r }, { scout: 1 })).body.message).toMatch(/no ancient site/);

    // Scouts alone don't fight the bears: they count them and turn back, and
    // now the group knows they are there.
    const scouts = await send(watched!, { scout: 4 });
    expect(scouts.body).toMatchObject({ army: { orders: 'explore', units: { scout: 4 } } });
    now = new Date(scouts.body.army.arrivesAt);
    await tick(db, now, scheduler);
    let w = await world();
    expect(w.battles.find((b: { siteId: number }) => b.siteId === watched!.id)).toBeUndefined();
    expect(w.armies.find((a: { id: number }) => a.id === scouts.body.army.id)).toMatchObject({ status: 'returning', units: { scout: 4 } });
    expect(w.sites.find((s: { id: number }) => s.id === watched!.id)).toMatchObject({ status: 'unexplored', guardians: 30 });

    // An army led by the hero beats the wolves at the idol, searches it and finds a scroll.
    const finds = scheduler.data.sites.kinds.stone_idol!.finds;
    const saved = { ...finds };
    Object.assign(finds, { resources: 0, gear: 0, scroll: 1, ember: 0 });
    try {
      const army = await send(idol!, { spearman: 40, scout: 2 }, { withHero: true });
      now = new Date(army.body.army.arrivesAt);
      await tick(db, now, scheduler);
      w = await world();
      expect(w.battles.find((b: { siteId: number }) => b.siteId === idol!.id)).toMatchObject({ status: 'cleared' });
      expect(w.armies.find((a: { id: number }) => a.id === army.body.army.id).status).toBe('stationed');
      now = new Date(now.getTime() + (scheduler.data.sites.kinds.stone_idol!.exploreHours * 3_600_000) / 10);
      await tick(db, now, scheduler);
      w = await world();
      const site = w.sites.find((s: { id: number }) => s.id === idol!.id);
      expect(site).toMatchObject({ status: 'explored', exploredBy: vesna.accountId, find: { type: 'scroll' } });
      expect(w.lore).toEqual([expect.objectContaining({ scroll: site.find.scroll, accountId: vesna.accountId, siteId: idol!.id })]);
      // Its effects reach every player's villages, not just the finder's.
      const effects = scheduler.data.lore.scrolls[site.find.scroll]!.effects;
      for (const v of [home, theirs]) {
        const village = w.villages.find((x: { id: number }) => x.id === v.id);
        // On top of what each player's roster hero brings.
        const kind = w.members.find((m: { accountId: number }) => m.accountId === village.ownerAccountId).heroKind;
        for (const [key, value] of Object.entries(effects)) expect(village.bonuses[key]).toBeCloseTo(value + (rosterBonuses(scheduler.data, kind)[key] ?? 0));
      }
      // Searched, the army stands on the site's hex until it is moved or called home.
      expect(w.armies.find((a: { id: number }) => a.id === army.body.army.id).status).toBe('stationed');
      expect((await send(idol!, { scout: 1 })).body.message).toMatch(/already been explored/);
    } finally {
      Object.assign(finds, saved);
    }
  });

  it('builds the Kalinov Bridge from the vault, with quests, stage by stage', async () => {
    const rusa = await guest('Rusa');
    const created = await call('POST', '/v1/worlds', rusa.token, { name: 'Bridge', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, rusa.token);
    const home = started.body.villages[0];
    const stage0 = scheduler.data.bridge.stages[0]!;
    expect(started.body.bridge).toMatchObject({ stage: 0, status: 'open', embers: 0, quests: {} });
    const donate = (resources: object, embers = 0) =>
      call('POST', `/v1/worlds/${worldId}/bridge/donate`, rusa.token, { resources: { wood: 0, stone: 0, grain: 0, iron: 0, ...resources }, embers });
    expect((await donate({ stone: 100 })).body.message).toMatch(/needs none/);
    expect((await call('POST', `/v1/worlds/${worldId}/bridge/ritual`, rusa.token)).body.message).toMatch(/No stage needs/);

    // Donations come out of the vault, as much as the stage needs.
    await db.query(`UPDATE vaults SET amounts = '{"wood": 3000, "stone": 3000, "grain": 3000, "iron": 3000}' WHERE world_id = $1`, [worldId]);
    let w = (await donate({ wood: 3000, stone: 3000, grain: 3000, iron: 3000 })).body;
    expect(w.bridge.donated).toEqual({ wood: stage0.cost.wood, stone: 3000, grain: stage0.cost.grain, iron: stage0.cost.iron });
    expect(w.vault.amounts).toEqual({ wood: 3000 - stage0.cost.wood, stone: 0, grain: 3000 - stage0.cost.grain, iron: 3000 - stage0.cost.iron });
    await db.query(`UPDATE vaults SET amounts = '{"wood": 0, "stone": 3000, "grain": 0, "iron": 0}' WHERE world_id = $1`, [worldId]);
    w = (await donate({ stone: 3000 })).body;
    expect(w.bridge.donated.stone).toBe(stage0.cost.stone);
    expect(w.bridge.status).toBe('open');

    // Its quest: the Builders' Barrow, a ruin of its own raised when the
    // stage opened, deep in guardians (cleared here).
    const site = started.body.sites.find((s: { quest: string | null }) => s.quest === 'relic');
    expect(site).toBeTruthy();
    expect(started.body.sites.filter((s: { quest: string | null }) => s.quest).length).toBe(1);
    await db.query(`UPDATE sites SET guardians = '{}' WHERE id = $1`, [site.id]);
    await db.query(`UPDATE villages SET garrison = '{"scout": 3}' WHERE id = $1`, [home.id]);
    const scouts = await call('POST', `/v1/villages/${home.id}/armies`, rusa.token, { target: { q: site.q, r: site.r }, units: { scout: 3 }, orders: 'explore' });
    now = new Date(scouts.body.army.arrivesAt);
    await tick(db, now, scheduler);
    // Three scouts search a little faster than one.
    now = new Date(now.getTime() + searchMs(scheduler.data, site.kind, { scout: 3 }, 10));
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.bridge.quests.relic).toBe(now.toISOString());
    expect(w.bridge.status).toBe('raising');
    // While it is raised, a small horde sets out against each village, each
    // at its own, an hour after the raising starts.
    const raiders = w.waves.filter((x: { errand: { kind: string } | null }) => x.errand?.kind === 'bridge');
    const standing = w.villages.filter((v: { ruin: unknown; ownerAccountId: number | null }) => !v.ruin && v.ownerAccountId !== null);
    expect(raiders).toHaveLength(standing.length);
    expect(new Set(raiders.map((x: { errand: { target: number | null } }) => x.errand.target))).toEqual(new Set(standing.map((v: { id: number }) => v.id)));
    for (const x of raiders) expect(new Date(x.spawnAt).getTime() - now.getTime()).toBe((scheduler.data.bridge.constructionRaids.delayHours * 3_600_000) / 10);
    const { rows: sizes } = await db.query<{ composition: Record<string, number> }>("SELECT composition FROM waves WHERE world_id = $1 AND errand->>'kind' = 'bridge'", [worldId]);
    for (const row of sizes) expect(Object.values(row.composition).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(scheduler.data.bridge.constructionRaids.units + scheduler.data.bridge.constructionRaids.unitsPerStage);

    // Raised: the next stage opens.
    now = new Date(w.bridge.raisedAt);
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.bridge).toMatchObject({ stage: 1, status: 'open', quests: {}, embers: 0 });
    // The next stage's quest raises its own lair.
    expect(w.camps.filter((c: { quest: string | null; kind: string }) => c.quest === 'grove' && c.kind === 'lair')).toHaveLength(1);
    // (The scouts' find may have been an Ember.)
    await db.query('UPDATE world_members SET embers = 0 WHERE world_id = $1', [worldId]);
    expect((await donate({}, 1)).body.message).toMatch(/have 0 Svarog/);
  });

  it('calls Ritual Night when the bridge is whole, and the run is won when the city outlasts it', async () => {
    const rusa = await guest('Rusa');
    const created = await call('POST', '/v1/worlds', rusa.token, { name: 'Ritual', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, rusa.token);
    const stages = scheduler.data.bridge.stages;
    const last = stages[stages.length - 1]!;
    // The last stage paid for, only its ritual torc missing.
    await db.query(
      `UPDATE bridges SET state = state || jsonb_build_object('stage', $2::int, 'donated', $3::jsonb, 'embers', $4::int) WHERE world_id = $1`,
      [worldId, stages.length - 1, JSON.stringify(last.cost), last.embers],
    );
    await db.query('UPDATE world_members SET embers = $2 WHERE world_id = $1', [worldId, scheduler.data.bridge.ritualEmbers]);
    let w = (await call('POST', `/v1/worlds/${worldId}/bridge/ritual`, rusa.token)).body;
    expect(w.bridge.status).toBe('raising');
    // (The small hordes sent at the builders are another test's: they stay home.)
    await db.query("UPDATE waves SET status = 'dispersed' WHERE world_id = $1 AND errand IS NOT NULL", [worldId]);
    const scheduled = started.body.waves.filter((x: { status: string }) => x.status === 'scheduled').length;
    expect(scheduled).toBeGreaterThan(0);

    // Raised: Ritual Night is called; the waves to come are called off.
    now = new Date(w.bridge.raisedAt);
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.bridge.status).toBe('complete');
    expect(w.ritualWatch).toBe('called');
    const ritualAt = new Date(w.ritualAt).getTime();
    expect(ritualAt).toBeGreaterThanOrEqual(now.getTime() + (scheduler.data.bridge.ritualNight.delayHours * 3_600_000) / 10);
    expect(w.waves.every((x: { status: string }) => x.status !== 'scheduled')).toBe(true);
    expect(w.run).toBeNull();

    // Its three watches: at dusk every active front sends a horde at once,
    // then the great hosts, then the dawn. All beaten, the city stands: won.
    const watches = scheduler.data.bridge.ritualNight.watches;
    for (const watch of ['dusk', 'midnight', 'dawn'] as const) {
      now = new Date(ritualAt + (watches[watch].atHours * 3_600_000) / 10);
      await tick(db, now, scheduler);
      w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
      expect(w.status).toBe('running');
      const these = w.waves.filter((x: { watch: string | null }) => x.watch === watch);
      expect(these.map((x: { front: string }) => x.front).sort()).toEqual([...w.map.activeFronts].sort());
      expect(these.every((x: { spawnAt: string; status: string }) => new Date(x.spawnAt).getTime() === now.getTime() && x.status !== 'scheduled')).toBe(true);
      // No new wave is announced behind them.
      expect(w.waves.every((x: { ritual: boolean }) => x.ritual)).toBe(true);
      // (The great hosts win somewhere, unbeaten: the dawn comes from every front.)
      await db.query("UPDATE waves SET status = $2 WHERE world_id = $1 AND ritual AND watch = $3", [worldId, watch === 'midnight' ? 'settled' : 'defeated', watch]);
    }
    const ritual = (await db.query('SELECT id FROM waves WHERE world_id = $1 AND ritual', [worldId])).rows;
    expect(ritual).toHaveLength(3 * w.map.activeFronts.length);
    now = new Date(now.getTime() + (2 * scheduler.data.bridge.ritualNight.checkHours * 3_600_000) / 10);
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.status).toBe('won');
    expect(w.victory).toBe('full');
    expect(w.endedAt).not.toBeNull();
    expect(w.run).toMatchObject({ outcome: 'won', wavesBeaten: 2 * w.map.activeFronts.length, villagesFounded: 1, villagesLost: 0 });
    expect(w.run.members).toEqual([{ accountId: rusa.accountId, displayName: 'Rusa', villages: 1, villagesLost: 0 }]);
    // Telemetry kept the run's start and end, without names.
    const { rows: telemetry } = await db.query<{ kind: string; data: Record<string, unknown> }>(
      "SELECT kind, data FROM telemetry WHERE world_id = $1 AND kind IN ('run_start', 'run_end') ORDER BY id",
      [worldId],
    );
    expect(telemetry.map((t) => t.kind)).toEqual(['run_start', 'run_end']);
    expect(telemetry[1]!.data).toMatchObject({ outcome: 'won', players: 1, wavesBeaten: 2 * w.map.activeFronts.length });
    expect(JSON.stringify(telemetry)).not.toContain('Rusa');

    // A finished run stays readable, but nothing more can be done in it.
    const home = started.body.villages[0];
    const refused = await call('POST', `/v1/villages/${home.id}/build`, rusa.token, { plot: 'c2', building: 'barracks' });
    expect(refused.body.message).toMatch(/run is over/);
    expect((await call('GET', `/v1/worlds/${worldId}/notifications`, rusa.token)).status).toBe(200);
  });

  it('lets members pick a clan, whose perks every village carries', async () => {
    const host = await guest('Ljuba');
    const friend = await guest('Goran');
    const created = await call('POST', '/v1/worlds', host.token, { name: 'Clans', maxPlayers: 2 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', friend.token, { inviteCode: created.body.inviteCode });
    expect((await call('PUT', `/v1/worlds/${worldId}/clan`, host.token, { clan: 'lion' })).body.message).toMatch(/Unknown clan/);
    await call('PUT', `/v1/worlds/${worldId}/clan`, host.token, { clan: 'sokol' });
    const lobby = (await call('PUT', `/v1/worlds/${worldId}/clan`, host.token, { clan: 'volk' })).body;
    expect(lobby.members.find((m: { accountId: number }) => m.accountId === host.accountId).clan).toBe('volk');

    const started = (await call('POST', `/v1/worlds/${worldId}/start`, host.token)).body;
    const village = (id: number) => started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === id);
    expect(village(host.accountId).bonuses).toMatchObject({ 'clan.volk': 1, 'production.stone': 0.15 });
    expect(village(friend.accountId).bonuses['clan.volk']).toBeUndefined();
    // Once the run is under way, the clan is set; a member without one may still pick.
    expect((await call('PUT', `/v1/worlds/${worldId}/clan`, host.token, { clan: 'rys' })).body.message).toMatch(/chosen for this run/);
    const picked = (await call('PUT', `/v1/worlds/${worldId}/clan`, friend.token, { clan: 'rys' })).body;
    const theirs = picked.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === friend.accountId);
    expect(theirs.bonuses).toMatchObject({ 'clan.rys': 1, 'production.wood': 0.15 });
    const refused = await call('POST', `/v1/villages/${theirs.id}/build`, friend.token, { plot: 'c2', building: 'longhouse_hall' });
    expect(refused.body.message).toMatch(/Only Rod Volka/);
  });

  it('lets a player hand their villages to a teammate for a while, logging what the teammate does', async () => {
    const mila = await guest('Mila');
    const goran = await guest('Goran');
    const created = await call('POST', '/v1/worlds', mila.token, { name: 'Away', maxPlayers: 2 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', goran.token, { inviteCode: created.body.inviteCode });
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, mila.token)).body;
    const milas = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === mila.accountId);
    const build = () => call('POST', `/v1/villages/${milas.id}/build`, goran.token, { plot: 'c2', building: 'barracks' });
    expect((await build()).status).toBe(403);

    expect((await call('PUT', `/v1/worlds/${worldId}/delegation`, mila.token, { to: goran.accountId, days: 9 })).body.message).toMatch(/1 to 7 days/);
    expect((await call('PUT', `/v1/worlds/${worldId}/delegation`, mila.token, { to: mila.accountId, days: 2 })).body.message).toMatch(/not yourself/);
    let w = (await call('PUT', `/v1/worlds/${worldId}/delegation`, mila.token, { to: goran.accountId, days: 2 })).body;
    expect(w.delegations).toEqual([{ ownerAccountId: mila.accountId, delegateAccountId: goran.accountId, since: now.toISOString(), until: new Date(now.getTime() + 2 * 86_400_000).toISOString() }]);
    // No chains: Goran can't hand his villages to Mila while he looks after hers.
    expect((await call('PUT', `/v1/worlds/${worldId}/delegation`, goran.token, { to: mila.accountId, days: 1 })).body.message).toMatch(/handed over their own/);

    expect((await build()).status).toBe(200);
    w = (await call('GET', `/v1/worlds/${worldId}`, mila.token)).body;
    expect(w.delegationLog).toEqual([
      { ownerAccountId: mila.accountId, delegateAccountId: goran.accountId, villageId: milas.id, action: 'queued a build', at: now.toISOString() },
    ]);
    // Her armies are his to command too: sent out, its stance set, called home.
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}' WHERE id = $1`, [milas.id]);
    const sent = await call('POST', `/v1/villages/${milas.id}/armies`, goran.token, { target: { q: milas.q + 1, r: milas.r }, units: { spearman: 10 }, orders: 'hold' });
    expect(sent.status).toBe(200);
    expect(sent.body.army.ownerAccountId).toBe(mila.accountId);
    expect((await call('POST', `/v1/armies/${sent.body.army.id}/stance`, goran.token, { stance: 'defensive' })).body.army.stance).toBe('defensive');
    expect((await call('POST', `/v1/armies/${sent.body.army.id}/recall`, goran.token)).status).toBe(200);
    // Goran hands them back early; then he can't command them any more.
    w = (await call('DELETE', `/v1/worlds/${worldId}/delegation`, goran.token, { owner: mila.accountId })).body;
    expect(w.delegations).toEqual([]);
    expect((await call('POST', `/v1/villages/${milas.id}/train`, goran.token, { unit: 'spearman', count: 1 })).status).toBe(403);

    // A hand-over runs out by itself.
    await call('PUT', `/v1/worlds/${worldId}/delegation`, mila.token, { to: goran.accountId, days: 1 });
    now = new Date(now.getTime() + 86_400_000 + 1000);
    expect((await call('GET', `/v1/worlds/${worldId}`, mila.token)).body.delegations).toEqual([]);
    expect((await build()).status).toBe(403);
  });

  it('marks each getting-started step done the first time, and pays its reward when claimed', async () => {
    const vesna = await guest('Vesna');
    const created = await call('POST', '/v1/worlds', vesna.token, { name: 'First days', maxPlayers: 1 });
    const worldId: number = created.body.id;
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, vesna.token)).body;
    const home = started.villages[0];
    const before = home.resources.amounts;
    const claim = (step: string) => call('POST', `/v1/worlds/${worldId}/onboarding/claim`, vesna.token, { step });
    expect((await claim('build')).body.message).toMatch(/not done yet/);
    const built = (await call('POST', `/v1/villages/${home.id}/build`, vesna.token, { plot: 'c2', building: 'barracks' })).body;
    const cost = scheduler.data.buildings.buildings.barracks!.cost;
    // Done, but the reward waits on the quest card.
    for (const kind of ['wood', 'stone', 'grain', 'iron'] as const) {
      expect(Math.round(built.village.resources.amounts[kind])).toBe(Math.round(before[kind] - cost[kind]));
    }
    let w = (await call('GET', `/v1/worlds/${worldId}`, vesna.token)).body;
    expect(w.members[0]).toMatchObject({ onboarding: { build: now.toISOString() }, onboardingClaimed: {} });
    // Only once.
    await call('POST', `/v1/villages/${home.id}/build`, vesna.token, { plot: 'f1' });
    w = (await call('GET', `/v1/worlds/${worldId}`, vesna.token)).body;
    expect(Object.keys(w.members[0].onboarding)).toEqual(['build']);
    const stocked = w.villages[0].resources.amounts;

    // Claimed: all of it reaches the village, once.
    const reward = scheduler.data.onboarding.steps.find((s) => s.id === 'build')!.reward;
    const claimed = await claim('build');
    expect(claimed.body.claimed).toEqual({ villageId: home.id, finale: false });
    for (const kind of ['wood', 'stone', 'grain', 'iron'] as const) {
      expect(Math.round(claimed.body.villages[0].resources.amounts[kind])).toBe(Math.round(stocked[kind] + reward[kind]));
    }
    expect(Object.keys(claimed.body.members[0].onboardingClaimed)).toEqual(['build']);
    expect((await claim('build')).body.message).toMatch(/already claimed/);

    // Claiming the last step brings the chain's own reward too.
    const rest = scheduler.data.onboarding.steps.map((s) => s.id).filter((id) => id !== 'build');
    await db.query(`UPDATE world_members SET onboarding = onboarding || $2::jsonb WHERE world_id = $1`, [worldId, JSON.stringify(Object.fromEntries(rest.map((id) => [id, now.toISOString()])))]);
    for (const id of rest.slice(0, -1)) expect((await claim(id)).body.claimed.finale).toBe(false);
    const last = await claim(rest.at(-1)!);
    expect(last.body.claimed.finale).toBe(true);
    expect(Object.keys(last.body.members[0].onboardingClaimed)).toContain('finale');
  });

  it("raises each stage's quest host: beaten it answers the quest, not beaten another comes", async () => {
    const rusa = await guest('Rusa');
    const created = await call('POST', '/v1/worlds', rusa.token, { name: 'Smiths', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', `/v1/worlds/${worldId}/start`, rusa.token);
    const stages = scheduler.data.bridge.stages;
    const before = stages.findIndex((st, i) => stages[i + 1]?.quests.some((q) => q.kind === 'defense'));
    const stage = stages[before]!;
    // Everything but one wood in place for the stage before the one that wants the host beaten.
    const donated = { ...stage.cost, wood: stage.cost.wood - 1 };
    const quests = Object.fromEntries(stage.quests.map((q) => [q.kind, now.toISOString()]));
    await db.query(
      `UPDATE bridges SET state = state || jsonb_build_object('stage', $2::int, 'donated', $3::jsonb, 'embers', $4::int, 'quests', $5::jsonb) WHERE world_id = $1`,
      [worldId, before, JSON.stringify(donated), stage.embers, JSON.stringify(quests)],
    );
    await db.query(`UPDATE vaults SET amounts = '{"wood": 1, "stone": 0, "grain": 0, "iron": 0}' WHERE world_id = $1`, [worldId]);
    const raising = (await call('POST', `/v1/worlds/${worldId}/bridge/donate`, rusa.token, { resources: { wood: 1, stone: 0, grain: 0, iron: 0 }, embers: 0 })).body;
    expect(raising.bridge.status).toBe('raising');
    await db.query("UPDATE waves SET status = 'dispersed' WHERE world_id = $1 AND errand IS NOT NULL", [worldId]);
    now = new Date(raising.bridge.raisedAt);
    await tick(db, now, scheduler);
    let w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.bridge.stage).toBe(before + 1);
    // The Smith-Breakers gather, apart from the hordes, for the Holy City.
    const host = w.waves.find((x: { errand: { kind: string } | null; status: string }) => x.errand?.kind === 'quest' && x.status === 'scheduled');
    expect(host).toMatchObject({ errand: { kind: 'quest', target: null } });
    expect(new Date(host.spawnAt).getTime()).toBe(now.getTime() + (scheduler.data.bridge.questPlaces.defense.delayHours * 3_600_000) / 10);
    // Scattered (not beaten): another is sent later.
    const { finishWave } = await import('../src/scheduler/camps.js');
    const client = await db.connect();
    try {
      const { getWorld } = await import('../src/db/worlds.js');
      await finishWave(client, scheduler.data, await getWorld(client, worldId), host.id, 'dispersed', now);
      w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
      const next = w.waves.find((x: { id: number; errand: { kind: string } | null; status: string }) => x.errand?.kind === 'quest' && x.status === 'scheduled' && x.id !== host.id);
      expect(next).toBeTruthy();
      expect(w.bridge.quests.defense).toBeUndefined();
      // Beaten: the quest is done.
      await finishWave(client, scheduler.data, await getWorld(client, worldId), next.id, 'defeated', now);
    } finally {
      client.release();
    }
    w = (await call('GET', `/v1/worlds/${worldId}`, rusa.token)).body;
    expect(w.bridge.quests.defense).toBe(now.toISOString());
  });

  it('sends the hero on quests: an ambush holds a horde back, a ride out brings a report', async () => {
    const zora = await guest('Zora');
    const created = await call('POST', '/v1/worlds', zora.token, { name: 'Quests', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    await call('PUT', `/v1/worlds/${worldId}/hero`, zora.token, { kind: 'dobrynya' });
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, zora.token)).body;
    const offers = started.heroes[0].offers as { id: string; kind: string; front: string; hours: number }[];
    expect(offers.length).toBe(scheduler.data.quests.offers);
    const slot = offers[0]!.id.split(':')[0];
    // Leave only the ambush and the ride out on offer.
    await db.query(`UPDATE heroes SET quests_done = $2 WHERE world_id = $1`, [worldId, JSON.stringify(['caravan', 'hoard', 'ruins', 'hunt', 'tribute', 'shrine'].map((k) => `${slot}:${k}`))]);
    const quest = (path: string, body: object) => call('POST', `/v1/worlds/${worldId}/hero/${path}`, zora.token, body);
    let hero = (await quest('rename', { name: 'Dobrynya' })).body.hero;
    expect(hero.offers.map((o: { kind: string }) => o.kind).sort()).toEqual(['ambush', 'scout']);
    expect((await quest('quest', { offer: `${slot}:caravan` })).body.message).toMatch(/no longer on offer/);

    // The ambush: the next horde of its front sets out later.
    const ambush = hero.offers.find((o: { kind: string }) => o.kind === 'ambush');
    const before = started.waves.find((w: { front: string; status: string }) => w.front === ambush.front && w.status === 'scheduled');
    hero = (await quest('quest', { offer: ambush.id })).body.hero;
    expect(hero).toMatchObject({ status: 'questing', quest: { kind: 'ambush' } });
    expect((await quest('move', { villageId: started.villages[0].id })).body.message).toMatch(/away on a quest/);
    expect((await quest('quest', { offer: ambush.id })).body.message).toMatch(/at home/);
    // Its danger pays: XP times 1.2 for every 10% of risk.
    expect(hero.quest.xp).toBe(Math.round(scheduler.data.quests.kinds.ambush.xp * dangerBoost(scheduler.data, hero.quest.risk)));
    // (It comes off, whatever the roll.)
    await db.query(`UPDATE heroes SET quest = jsonb_set(quest, '{risk}', '0') WHERE world_id = $1`, [worldId]);
    now = new Date(hero.quest.returnsAt);
    await tick(db, now, scheduler);
    let w = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const delayed = w.waves.find((x: { id: number }) => x.id === before.id);
    const delayMs = (scheduler.data.quests.kinds.ambush.delayHours! * 3_600_000) / 10;
    expect(new Date(delayed.spawnAt).getTime() - new Date(before.spawnAt).getTime()).toBe(delayMs);
    expect(w.heroes[0].status).toBe('home');
    const grown = gainXp(scheduler.data, newHero(scheduler.data, 'dobrynya'), questXp(scheduler.data, hero.quest, 'dobrynya'));
    expect(w.heroes[0]).toMatchObject({ level: grown.level, xp: grown.xp });
    expect(w.heroes[0].quest).toBeNull();

    // Ride out: a full report on the next horde of its front.
    await db.query(`UPDATE heroes SET status = 'home', wounded_until = NULL WHERE world_id = $1`, [worldId]);
    hero = (await quest('rename', { name: 'Dobrynya' })).body.hero;
    const scout = hero.offers.find((o: { kind: string }) => o.kind === 'scout');
    hero = (await quest('quest', { offer: scout.id })).body.hero;
    await db.query(`UPDATE heroes SET quest = jsonb_set(quest, '{risk}', '0') WHERE world_id = $1`, [worldId]);
    now = new Date(hero.quest.returnsAt);
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const reported = w.scouting.find((m: { report: { tier: string } | null }) => m.report);
    expect(reported.report.tier).toBe('exact');
    expect(w.heroes[0].offers.some((o: { id: string }) => o.id === scout.id)).toBe(false);

    // A hunt that fails: wounded, with only a share of its game and XP.
    await db.query(`UPDATE heroes SET status = 'home', wounded_until = NULL WHERE world_id = $1`, [worldId]);
    const later = (await quest('rename', { name: 'Dobrynya' })).body.hero.offers[0].id.split(':')[0];
    await db.query(`UPDATE heroes SET quests_done = $2 WHERE world_id = $1`, [worldId, JSON.stringify(['ambush', 'scout', 'caravan', 'hoard', 'ruins', 'tribute', 'shrine'].map((k) => `${later}:${k}`))]);
    hero = (await quest('rename', { name: 'Dobrynya' })).body.hero;
    const hunt = hero.offers.find((o: { kind: string }) => o.kind === 'hunt');
    expect(hunt).toBeDefined();
    {
      const was = { level: w.heroes[0].level as number, xp: w.heroes[0].xp as number };
      hero = (await quest('quest', { offer: hunt.id })).body.hero;
      await db.query(`UPDATE heroes SET quest = jsonb_set(quest, '{risk}', '1') WHERE world_id = $1`, [worldId]);
      now = new Date(hero.quest.returnsAt);
      await tick(db, now, scheduler);
      w = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
      expect(w.heroes[0].status).toBe('wounded');
      const most = gainXp(scheduler.data, { ...newHero(scheduler.data, 'dobrynya'), ...was }, Math.round(questXp(scheduler.data, hero.quest, 'dobrynya') * scheduler.data.quests.failure.maxShare));
      expect(w.heroes[0].level * 1e6 + w.heroes[0].xp).toBeGreaterThanOrEqual(was.level * 1e6 + was.xp);
      expect(w.heroes[0].level * 1e6 + w.heroes[0].xp).toBeLessThanOrEqual(most.level * 1e6 + most.xp);
    }
  });

  it('keeps armies to bridges over rivers, and lets players build more', async () => {
    const mira = await guest('Mira');
    const created = await call('POST', '/v1/worlds', mira.token, { name: 'Rivers', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, mira.token)).body;
    expect(Array.isArray(started.map.rivers)).toBe(true);
    const home = started.villages[0];
    const terrain = new Map<string, string>((started.map.hexes as [number, number, string][]).map(([q, r, t]) => [`${q},${r}`, t]));
    const passable = (q: number, r: number) => ['plains', 'forest', 'hills', 'steppe'].includes(terrain.get(`${q},${r}`) ?? '');
    // A river right beside the village, between home and a passable neighbour.
    const dir = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].find(([dq, dr]) => passable(home.q + dq!, home.r + dr!))!;
    const across = { q: home.q + dir[0]!, r: home.r + dir[1]! };
    await db.query('DELETE FROM river_edges WHERE world_id = $1', [worldId]);
    const [a, b] = `${home.q},${home.r}` < `${across.q},${across.r}` ? [home, across] : [across, home];
    await db.query("INSERT INTO river_edges (world_id, aq, ar, bq, br, crossing) VALUES ($1, $2, $3, $4, $5, 'none')", [worldId, a.q, a.r, b.q, b.r]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}', amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [home.id]);

    const hold = () => call('POST', `/v1/villages/${home.id}/armies`, mira.token, { target: across, units: { spearman: 5 }, orders: 'hold' });
    const around = (await hold()).body.army;
    expect(around.path.length).toBeGreaterThan(2);

    const crossing = (body: object) => call('POST', `/v1/villages/${home.id}/crossings`, mira.token, body);
    expect((await crossing({ a: home, b: { q: home.q + 9, r: home.r } })).body.message).toMatch(/within|No river/);
    // An old map's river along a lake: no bridge leads onto the water.
    await setTerrain(worldId, across, 'lake');
    expect((await crossing({ a: home, b: across })).body.message).toMatch(/both banks/);
    await setTerrain(worldId, across, terrain.get(`${across.q},${across.r}`)!);
    let w = (await crossing({ a: home, b: across })).body;
    expect(w.map.rivers).toEqual([[a.q, a.r, b.q, b.r, 'building', 1]]);
    expect((await crossing({ a: across, b: home })).body.message).toMatch(/being built/);
    now = new Date(now.getTime() + (scheduler.data.field.bridge.buildSeconds * 1000) / 10);
    await tick(db, now, scheduler);
    w = (await call('GET', `/v1/worlds/${worldId}`, mira.token)).body;
    expect(w.map.rivers).toEqual([[a.q, a.r, b.q, b.r, 'standing', 1]]);
    // Over the bridge: straight across.
    expect((await hold()).body.army.path).toHaveLength(2);
  });

  it('builds roads that speed up the march', async () => {
    const mira = await guest('Mira');
    const created = await call('POST', '/v1/worlds', mira.token, { name: 'Roads', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = (await call('POST', `/v1/worlds/${worldId}/start`, mira.token)).body;
    const home = started.villages[0];
    const terrain = new Map<string, string>((started.map.hexes as [number, number, string][]).map(([q, r, t]) => [`${q},${r}`, t]));
    const passable = (q: number, r: number) => ['plains', 'forest', 'hills', 'steppe'].includes(terrain.get(`${q},${r}`) ?? '');
    const dir = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].find(([dq, dr]) => passable(home.q + dq!, home.r + dr!))!;
    const next = { q: home.q + dir[0]!, r: home.r + dir[1]! };
    await db.query('DELETE FROM river_edges WHERE world_id = $1', [worldId]);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}', amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [home.id]);
    const march = async () => {
      const army = (await call('POST', `/v1/villages/${home.id}/armies`, mira.token, { target: next, units: { spearman: 1 }, orders: 'hold' })).body.army;
      return new Date(army.arrivesAt).getTime() - now.getTime();
    };
    const offRoad = await march();

    const road = (body: object) => call('POST', `/v1/villages/${home.id}/roads`, mira.token, body);
    expect((await road({ a: home, b: { q: home.q + 2, r: home.r } })).body.message).toMatch(/neighbouring/);
    expect((await road({ a: { q: home.q + 8, r: home.r }, b: { q: home.q + 9, r: home.r } })).body.message).toMatch(/within/);
    let w = (await road({ a: home, b: next })).body;
    expect(w.map.roads).toHaveLength(1);
    expect(w.map.roads[0][4]).toBe('building');
    expect((await road({ a: next, b: home })).body.message).toMatch(/being built/);
    const levels = scheduler.data.field.road.levels;
    const done = async (level: number) => {
      now = new Date(now.getTime() + (levels[level - 1]!.buildSeconds * 1000) / 10);
      await tick(db, now, scheduler);
      return (await call('GET', `/v1/worlds/${worldId}`, mira.token)).body.map.roads[0];
    };
    expect(await done(1)).toEqual([...w.map.roads[0].slice(0, 4), 'standing', 1]);
    expect(await march()).toBe(Math.round(offRoad * levels[0]!.factor));
    // Improved twice: each level faster, and the road keeps its level while
    // the work goes on.
    w = (await road({ a: next, b: home })).body;
    expect(w.map.roads[0].slice(4)).toEqual(['upgrading', 1]);
    expect(await march()).toBe(Math.round(offRoad * levels[0]!.factor));
    expect((await road({ a: home, b: next })).body.message).toMatch(/being improved/);
    expect((await done(2)).slice(4)).toEqual(['standing', 2]);
    expect(await march()).toBe(Math.round(offRoad * levels[1]!.factor));
    await road({ a: home, b: next });
    expect((await done(3)).slice(4)).toEqual(['standing', 3]);
    expect(await march()).toBe(Math.round(offRoad * levels[2]!.factor));
    expect((await road({ a: home, b: next })).body.message).toMatch(/as good as it gets/);
  });

  it('fights at the walls: siege works, battering, towers and a breach', villagesFirst(async () => {
    const zora = await guest('Zora');
    const created = await call('POST', '/v1/worlds', zora.token, { name: 'Walls', maxPlayers: 1, speed: 10 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, zora.token);
    const village = started.body.villages[0];
    expect(village.plots.w).toEqual({ building: 'wall', level: 0 });
    // Raise the walls at once (level 6), with an archer tower in the first slot.
    const { rows } = await db.query<{ plots: Record<string, unknown> }>('SELECT plots FROM villages WHERE id = $1', [village.id]);
    const plots = { ...rows[0]!.plots, w: { building: 'wall', level: 6 }, t0: { building: 'archer_tower', level: 3 } };
    await db.query(`UPDATE villages SET plots = $2, garrison = '{"spearman": 25}' WHERE id = $1`, [village.id, JSON.stringify(plots)]);
    now = new Date(started.body.waves[0].spawnAt);
    await tick(db, now, scheduler);
    let world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    now = new Date(world.waves[0].arrivesAt);
    await tick(db, now, scheduler);
    world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const battle = world.battles[0];
    // Stone walls: toughness 1.35.
    const integrity = Math.round(120 * 6 * 1.35);
    expect(battle.setup.wall).toEqual({ level: 6, integrity, max: integrity });
    // A front that builds engines sets them up first; the assault waits.
    const front = scheduler.data.enemies.fronts[battle.front as 'north']!;
    if (battle.setup.siege) {
      expect(battle.setup.siege.engine).toBe(front.engine);
      expect(battle.attackerInitial[front.engine!]).toBeGreaterThanOrEqual(battle.setup.siege.count);
      now = new Date(battle.setup.siege.readyAt);
    }
    // Volleys shot while engines are built don't count against the battle's
    // length (battle.json maxRounds), so how long it lasts depends on the
    // front and the map the world's seed drew: round on until it is over.
    for (let round = 0; round < 4 * scheduler.data.battle.maxRounds; round++) {
      now = new Date(now.getTime() + scheduler.data.battle.roundMinutes * 60_000);
      await tick(db, now, scheduler);
      if ((await db.query('SELECT status FROM battles WHERE id = $1', [battle.id])).rows[0].status !== 'ongoing') break;
    }
    world = (await call('GET', `/v1/worlds/${worldId}`, zora.token)).body;
    const fought = world.battles[0];
    expect(fought.status).not.toBe('ongoing');
    const lefts = fought.rounds.map((r: { wallLeft?: number }) => r.wallLeft).filter((n: number | undefined) => n !== undefined);
    expect(lefts.length).toBeGreaterThan(0);
    expect(lefts).toEqual([...lefts].sort((a: number, b: number) => b - a));
    expect(lefts[0]).toBeLessThan(integrity);
    // A breach knocks the walls down a level.
    const after = world.villages.find((v: { id: number }) => v.id === village.id);
    const breached = lefts.at(-1) === 0;
    expect(after.plots.w.level).toBe(breached ? 5 : 6);
    const { rows: results } = await db.query<{ data: { where: string; walls: number } }>("SELECT data FROM telemetry WHERE world_id = $1 AND kind = 'wave_result'", [worldId]);
    expect(results[0]!.data).toMatchObject({ where: 'village', walls: 6 });
    expect(fought.rounds.some((r: { breach?: boolean }) => r.breach)).toBe(breached);
  }));

  it('exports, reports and deletes an account that hosts a world and owns a village', async () => {
    const ana = await guest('Ana');
    const other = await guest('Other');
    const renamed = await call('PATCH', '/v1/me', ana.token, { language: 'sr_Latn' });
    expect(renamed.body.account.language).toBe('sr_Latn');
    const created = await call('POST', '/v1/worlds', ana.token, { name: 'Leaving', maxPlayers: 1 });
    const worldId: number = created.body.id;
    const started = await call('POST', `/v1/worlds/${worldId}/start`, ana.token);
    const villageId: number = started.body.villages[0].id;
    // A report names only a world its sender plays in.
    const mine = await call('POST', '/v1/reports', ana.token, { message: 'The map froze', worldId, state: { view: 'map' } });
    const theirs = await call('POST', '/v1/reports', other.token, { message: 'Not my world', worldId });
    const gone = await call('POST', '/v1/reports', ana.token, { message: 'Old world', worldId: 999999 });
    expect([mine.status, theirs.status, gone.status]).toEqual([200, 200, 200]);
    const { rows: reports } = await db.query<{ id: string; world_id: string | null }>('SELECT id, world_id FROM reports WHERE id = ANY($1) ORDER BY id', [
      [mine.body.id, theirs.body.id, gone.body.id],
    ]);
    expect(reports.map((r) => r.world_id === null ? null : Number(r.world_id))).toEqual([worldId, null, null]);
    const exported = await call('GET', '/v1/me/export', ana.token);
    expect(exported.body.settings.language).toBe('sr_Latn');
    expect(exported.body.worlds.map((w: { world_id: number }) => Number(w.world_id))).toEqual([worldId]);
    expect(exported.body.villages.map((v: { id: number }) => Number(v.id))).toEqual([villageId]);
    expect(exported.body.reports).toHaveLength(2);
    // Deleting leaves the world and the village standing, without an owner.
    expect((await call('DELETE', '/v1/me', ana.token)).status).toBe(200);
    expect((await call('GET', '/v1/me', ana.token)).status).toBe(401);
    const { rows } = await db.query<{ owner: string | null; host: string | null }>(
      'SELECT v.owner_account_id AS owner, w.host_account_id AS host FROM villages v JOIN worlds w ON w.id = v.world_id WHERE v.id = $1',
      [villageId],
    );
    expect(rows[0]).toEqual({ owner: null, host: null });
  });

  it('lets players quit: the lobby passes the host on, the last one out abandons it', async () => {
    const host = await guest('Host');
    const second = await guest('Second');
    const created = await call('POST', '/v1/worlds', host.token, { name: 'Leaving lobby', maxPlayers: 3, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', second.token, { inviteCode: created.body.inviteCode });

    expect((await call('POST', `/v1/worlds/${worldId}/leave`, host.token)).body).toEqual({ ok: true });
    let w = (await call('GET', `/v1/worlds/${worldId}`, second.token)).body;
    expect(w.status).toBe('lobby');
    expect(w.hostAccountId).toBe(second.accountId);
    expect(w.members.map((m: { displayName: string }) => m.displayName)).toEqual(['Second']);
    // Gone from their list and no longer allowed in; can't quit twice.
    expect((await call('GET', `/v1/worlds/${worldId}`, host.token)).status).toBe(404);
    expect((await call('POST', `/v1/worlds/${worldId}/leave`, host.token)).status).toBe(404);

    await call('POST', `/v1/worlds/${worldId}/leave`, second.token);
    const { rows } = await db.query<{ status: string }>('SELECT status FROM worlds WHERE id = $1', [worldId]);
    expect(rows[0]!.status).toBe('abandoned');
  });

  it("hands a quitter's villages to the team, then stands still once everyone left", async () => {
    const stays = await guest('Stays');
    const quits = await guest('Quits');
    const created = await call('POST', '/v1/worlds', stays.token, { name: 'Leaving run', maxPlayers: 2, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', quits.token, { inviteCode: created.body.inviteCode });
    await call('POST', `/v1/worlds/${worldId}/start`, stays.token);

    expect((await call('POST', `/v1/worlds/${worldId}/leave`, quits.token)).status).toBe(200);
    let w = (await call('GET', `/v1/worlds/${worldId}`, stays.token)).body;
    expect(w.status).toBe('running');
    expect(w.members.map((m: { accountId: number }) => m.accountId)).toEqual([stays.accountId]);
    expect(w.villages.map((v: { ownerAccountId: number }) => v.ownerAccountId)).toEqual([stays.accountId, stays.accountId]);
    const inbox = (await call('GET', `/v1/worlds/${worldId}/notifications`, stays.token)).body;
    expect(JSON.stringify(inbox)).toContain('Quits left the world');
    // The quitter can't act in it any more.
    expect((await call('GET', `/v1/worlds/${worldId}`, quits.token)).status).toBe(404);
    expect((await call('GET', '/v1/me', quits.token)).body.worlds).not.toContainEqual(expect.objectContaining({ id: worldId }));

    await call('POST', `/v1/worlds/${worldId}/leave`, stays.token);
    const { rows } = await db.query<{ status: string; ended_at: Date | null }>('SELECT status, ended_at FROM worlds WHERE id = $1', [worldId]);
    expect(rows[0]!.status).toBe('abandoned');
    expect(rows[0]!.ended_at).not.toBeNull();
    // The scheduler leaves it alone, like a finished run.
    now = new Date(now.getTime() + 7 * 86_400_000);
    const pending = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND status = 'pending'", [worldId]);
    await tick(db, now, scheduler);
    const after = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND status = 'pending'", [worldId]);
    expect(after.rows[0]!.n).toBe(pending.rows[0]!.n);
  });

  it('refuses live subscriptions to worlds you are not in', async () => {
    const outsider = await guest('Outsider');
    const host = await guest('Host');
    const world = await call('POST', '/v1/worlds', host.token, { name: 'Private' });
    const socket = new WebSocket(`ws://${baseUrl}/v1/live`, { headers: { authorization: `Bearer ${outsider.token}` } });
    await new Promise((resolve) => socket.once('open', resolve));
    const reply = new Promise<{ type: string }>((resolve) => socket.once('message', (raw) => resolve(JSON.parse(raw.toString()))));
    socket.send(JSON.stringify({ type: 'subscribe', worldId: world.body.id }));
    expect((await reply).type).toBe('error');
    socket.close();
  });

  it('keeps a group chat: members write, read and get new messages live', async () => {
    const ana = await guest('Ana');
    const boris = await guest('Boris');
    const outsider = await guest('Stranger');
    const created = await call('POST', '/v1/worlds', ana.token, { name: 'Chat', maxPlayers: 3, speed: 10 });
    const worldId: number = created.body.id;
    await call('POST', '/v1/worlds/join', boris.token, { inviteCode: created.body.inviteCode });

    const socket = new WebSocket(`ws://${baseUrl}/v1/live`, { headers: { authorization: `Bearer ${boris.token}` } });
    const messages: { type: string; [key: string]: unknown }[] = [];
    socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    await new Promise((resolve) => socket.once('open', resolve));
    socket.send(JSON.stringify({ type: 'subscribe', worldId }));
    const waitFor = async (predicate: (m: (typeof messages)[number]) => boolean) => {
      for (let i = 0; i < 250; i++) {
        const found = messages.find(predicate);
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Timed out; got ${JSON.stringify(messages)}`);
    };
    await waitFor((m) => m.type === 'subscribed');

    // One line of plain text, not empty, not too long; members only.
    expect((await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: '   ' })).status).toBe(400);
    expect((await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: 'x'.repeat(127) })).status).toBe(400);
    expect((await call('POST', `/v1/worlds/${worldId}/chat`, outsider.token, { body: 'hi' })).status).toBe(404);
    expect((await call('GET', `/v1/worlds/${worldId}/chat`, outsider.token)).status).toBe(404);
    const sent = await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: '  Hold the\nford!  ' });
    expect(sent.status).toBe(200);
    expect(sent.body.message).toMatchObject({ accountId: ana.accountId, name: 'Ana', body: 'Hold the ford!' });
    const pushed = await waitFor((m) => m.type === 'chat');
    expect((pushed.message as { id: number }).id).toBe(sent.body.message.id);

    // Boris has one unread; reading clears it. Ana's own is read.
    const seen = (await call('GET', `/v1/worlds/${worldId}/chat`, boris.token)).body;
    expect(seen.messages.map((m: { body: string }) => m.body)).toEqual(['Hold the ford!']);
    expect(seen.unread).toBe(1);
    expect((await call('GET', `/v1/worlds/${worldId}/chat`, ana.token)).body.unread).toBe(0);
    const read = await call('POST', `/v1/worlds/${worldId}/chat/read`, boris.token, { id: sent.body.message.id });
    expect(read.body).toEqual({ lastReadId: sent.body.message.id, unread: 0 });

    // A few at a time; then, a while later, more; older ones page back.
    for (let i = 1; i < 5; i++) expect((await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: `line ${i}` })).status).toBe(200);
    const flood = await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: 'too fast' });
    expect(flood.status).toBe(400);
    expect(flood.body.message).toMatch(/Slow down/);
    now = new Date(now.getTime() + 11_000);
    for (let i = 5; i < 60; i++) {
      if (i % 5 === 0) now = new Date(now.getTime() + 11_000);
      await call('POST', `/v1/worlds/${worldId}/chat`, ana.token, { body: `line ${i}` });
    }
    const page = (await call('GET', `/v1/worlds/${worldId}/chat`, boris.token)).body;
    expect(page.messages).toHaveLength(50);
    expect(page.messages.at(-1).body).toBe('line 59');
    const older = (await call('GET', `/v1/worlds/${worldId}/chat?before=${page.messages[0].id}`, boris.token)).body;
    expect(older.messages.map((m: { body: string }) => m.body)).toEqual(['Hold the ford!', ...Array.from({ length: 9 }, (_, i) => `line ${i + 1}`)]);
    socket.close();
  });

  it('plays solo worlds on the server, at most 3 solo and 3 group worlds under way', async () => {
    const ana = await guest('Ana');
    expect((await call('GET', '/v1/me/achievements', ana.token)).body).toEqual({ achievements: [] });
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const solo = (name: string) => call('POST', '/v1/worlds', ana.token, { name, solo: true, speed: 10, clan, hero: 'vasilisa' });
    // A solo world needs its clan and hero, and starts at once, for one.
    expect((await call('POST', '/v1/worlds', ana.token, { name: 'Bare', solo: true })).body.message).toMatch(/clan/);
    const first = await solo('Alone');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'running', solo: true, maxPlayers: 1, inviteCode: null, pvp: false });
    expect(first.body.members).toEqual([expect.objectContaining({ accountId: ana.accountId, clan, heroKind: 'vasilisa' })]);
    expect(first.body.villages).toHaveLength(1);
    await solo('Second');
    await solo('Third');
    expect((await solo('Fourth')).body.message).toMatch(/3 solo worlds/);
    // Group worlds count apart: three of those too.
    for (const name of ['G1', 'G2', 'G3']) expect((await call('POST', '/v1/worlds', ana.token, { name })).status).toBe(200);
    const extra = await call('POST', '/v1/worlds', ana.token, { name: 'G4' });
    expect(extra.body.message).toMatch(/3 group worlds/);
    // Nor may they join a fourth.
    const bo = await guest('Bo');
    const theirs = (await call('POST', '/v1/worlds', bo.token, { name: 'Bo’s' })).body;
    expect((await call('POST', '/v1/worlds/join', ana.token, { inviteCode: theirs.inviteCode })).body.message).toMatch(/3 group worlds/);
    // Ending a solo world frees its slot.
    expect((await call('POST', `/v1/worlds/${first.body.id}/leave`, ana.token)).status).toBe(200);
    expect((await solo('Again')).status).toBe(200);
    const me = (await call('GET', '/v1/me', ana.token)).body;
    expect(me.worlds.filter((w: { solo: boolean; status: string }) => w.solo && w.status === 'running')).toHaveLength(3);
  });

  it('rejects live connections without a token', async () => {
    const socket = new WebSocket(`ws://${baseUrl}/v1/live`);
    const status = await new Promise<number>((resolve) => socket.once('unexpected-response', (_, res) => resolve(res.statusCode ?? 0)));
    expect(status).toBe(401);
  });
});
