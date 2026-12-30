// Aggro (horde.json aggro): a player's own deeds against a front stir its
// aggro with them; that front's hordes count their villages nearer, so they
// go first for whoever angered them most. It fades as the front's hordes set
// out and halves when the player loses a settlement. The front's hatred is
// unchanged by it: it still strengthens the front's next horde.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld, listMembers, scaleAggro } from '../src/db/worlds.js';
import { hordeLureFor } from '../src/scheduler/pvp.js';
import { angerFront } from '../src/scheduler/waves.js';
import { hex, hexKey, spiral } from '../src/sim/hex.js';
import { landOf } from '../src/sim/land.js';
import { routeFrom, targetsOf, waveUnits } from '../src/sim/waves.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';
import { buildApp } from '../src/api/app.js';
import { handlers } from '../src/scheduler/handlers.js';
import type { FastifyInstance } from 'fastify';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe('aggro', () => {
  it('turns a horde onto the player its front hates most, though further off', () => {
    const terrain = new Map(spiral(hex(0, 0), 10).map((c) => [hexKey(c), (c.q === 0 && c.r === 0 ? 'holy_city' : 'plains') as TerrainId]));
    const from = hex(0, -8);
    const composition = Object.fromEntries(waveUnits(data, 'north', 1));
    const route = (lure?: Map<number, number>) =>
      routeFrom(data, { terrain: landOf(terrain, []), from, targets: targetsOf([{ id: 1, q: 2, r: -7 }, { id: 2, q: -4, r: -6 }]), front: 'north', composition, rng: () => 0, startMs: 0, worldSpeed: 1, ...(lure ? { lure } : {}) });
    expect(route()!.targetVillageId).toBe(1);
    // Village 2's player angered the North: 0.6 of aggro is 6 hexes nearer.
    expect(route(new Map([[2, 0.6 * data.horde.aggro.lurePerHatred]]))!.targetVillageId).toBe(2);
  });

  it('strikes a village whose zone of control its road steps into, on the way', () => {
    const terrain = new Map(spiral(hex(0, 0), 10).map((c) => [hexKey(c), (c.q === 0 && c.r === 0 ? 'holy_city' : 'plains') as TerrainId]));
    const composition = Object.fromEntries(waveUnits(data, 'north', 1));
    // Village 2 is the goal (lured); village 1 sits beside its road: struck first.
    const pick = routeFrom(data, { terrain: landOf(terrain, []), from: hex(0, -8), targets: targetsOf([{ id: 1, q: 0, r: -5 }, { id: 2, q: 0, r: -2 }]),
      front: 'north', composition, rng: () => 0, startMs: 0, worldSpeed: 1, lure: new Map([[2, 10]]) });
    expect(pick!.targetVillageId).toBe(1);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('aggro (postgres)', () => {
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

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: res.statusCode, body: res.json() };
  }

  it('grows with a player\'s deeds, lures the front\'s hordes, fades and halves', async () => {
    const a = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Ana' })).body;
    const b = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Bor' })).body;
    const created = (await call('POST', '/v1/worlds', a.token, { name: 'Grudge', maxPlayers: 2, speed: 10 })).body;
    await call('POST', '/v1/worlds/join', b.token, { inviteCode: created.inviteCode });
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, a.token)).body;
    const worldId = created.id as number;
    const bVillage = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === b.account.id);
    await inTransaction(db, async (client) => {
      const world = await getWorld(client, worldId);
      const hatredBefore = Number(world.hatred.north ?? 0);
      // Bor raids the North twice; an event left undone angers it for nobody.
      await angerFront(client, data, world, 'north', 0.3, now, b.account.id);
      await angerFront(client, data, world, 'north', 0.3, now, b.account.id);
      await angerFront(client, data, world, 'north', 0.2, now, null);
      // The front's hatred still takes all of it.
      expect(Number((await getWorld(client, worldId)).hatred.north ?? 0)).toBeCloseTo(hatredBefore + 0.8);
      const members = await listMembers(client, worldId);
      expect(members.find((m) => m.accountId === b.account.id)!.aggro.north).toBeCloseTo(0.6);
      expect(members.find((m) => m.accountId === a.account.id)!.aggro.north ?? 0).toBe(0);
      // The North's hordes count Bor's village nearer; the South's don't.
      expect((await hordeLureFor(client, data, world, 'north')).get(bVillage.id)).toBeCloseTo(6);
      expect((await hordeLureFor(client, data, world, 'south')).get(bVillage.id) ?? 0).toBe(0);
      // A horde of the North sets out: it fades; a settlement lost: it halves.
      await scaleAggro(client, worldId, null, 'north', data.horde.aggro.decayPerWave);
      await scaleAggro(client, worldId, b.account.id, null, data.horde.aggro.lossShare);
      const after = (await listMembers(client, worldId)).find((m) => m.accountId === b.account.id)!;
      expect(after.aggro.north).toBeCloseTo(0.6 * data.horde.aggro.decayPerWave * data.horde.aggro.lossShare, 3);
    });
    // The group sees it.
    const view = (await call('GET', `/v1/worlds/${worldId}`, a.token)).body;
    expect(view.members.find((m: { accountId: number }) => m.accountId === b.account.id).aggro.north).toBeGreaterThan(0);
  });
});
