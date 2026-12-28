// Rivers never run along a lake's shore. A lake made beside a river takes
// the river's edges along its hex into the lake, and the bridge over one
// goes with it; a boat whose edge drowned sails on from its banks. Old maps
// with rivers along a shore are put right by migration 122.
import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { insertRivers, listRiverEdges } from '../src/db/rivers.js';
import { encodeTerrain, loadHexes } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { hex, hexDistance, hexKey, neighbors, type Hex } from '../src/sim/hex.js';
import { edgeKey, riverWater } from '../src/sim/land.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };

describe('a boat whose edge drowned', () => {
  it('sails on from its banks, the lake with them', () => {
    const terrain = new Map<string, TerrainId>();
    for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) terrain.set(`${q},${r}`, 'plains');
    terrain.set('0,0', 'lake');
    // The boat's edge ran along (0,0), drowned now; a river leaves the far side.
    const water = riverWater([{ a: hex(2, -1), b: hex(2, 0) }], { a: hex(0, 0), b: hex(1, 0) }, terrain);
    expect(water.has('0,0')).toBe(true);
    expect(water.has('1,0')).toBe(true);
    // Without the lake, an edge that isn't a river leads nowhere.
    expect(riverWater([], { a: hex(5, 5), b: hex(5, 6) }, terrain).size).toBe(0);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('drowned rivers (postgres)', () => {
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
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: name })).body;
    const created = (await call('POST', '/v1/worlds', token, { name, maxPlayers: 1, speed: 10 })).body;
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const village = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body.villages[0];
    return { token, worldId: created.id as number, village };
  }

  it('takes the rivers along a new lake into it, and the bridge with them', async () => {
    const { token, worldId, village } = await startWorld('Flood');
    const home = hex(village.q, village.r);
    const land = new Map<string, string>((await inTransaction(db, (c) => loadHexes(c, worldId))).map(([q, r, t]) => [`${q},${r}`, t] as const));
    // A plains hex two away, with a river (bridged) along one of its edges
    // and another along the next.
    const pond = [...land.entries()]
      .map(([k, t]) => ({ c: hex(...(k.split(',').map(Number) as [number, number])), t }))
      .filter(({ c, t }) => t === 'plains' && hexDistance(c, home) === 2 && neighbors(c).filter((n) => land.has(hexKey(n)) && land.get(hexKey(n)) !== 'lake').length >= 3)
      .sort((a, b) => a.c.q - b.c.q || a.c.r - b.c.r)[0]!.c;
    const [n1, n2] = neighbors(pond).filter((n) => land.get(hexKey(n)) === 'plains' || land.get(hexKey(n)) === 'forest');
    const away = neighbors(n1!).find((m) => hexDistance(m, pond) === 2 && land.has(hexKey(m)))!;
    // No river near it yet: no lake (field.json terraform flood onRiver).
    await db.query(`UPDATE villages SET amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [village.id]);
    const dry = [...land.entries()]
      .map(([k, t]) => ({ c: hex(...(k.split(',').map(Number) as [number, number])), t }))
      .filter(({ c, t }) => t === 'plains' && hexDistance(c, home) === 2 && hexDistance(c, pond) >= 3 && !neighbors(c).some((n) => land.get(hexKey(n)) === 'lake'));
    const refusals = await Promise.all(dry.map(({ c }) => call('POST', `/v1/villages/${village.id}/terraform`, token, { q: c.q, r: c.r, action: 'flood' })));
    expect(refusals.map((r) => r.body.message)).toContain('A lake is made where a river runs (along the hex or at its end) or beside a lake');
    await inTransaction(db, (c) =>
      insertRivers(c, worldId, [
        { a: pond, b: n1!, bridge: true, size: 1 },
        { a: pond, b: n2!, bridge: false, size: 1 },
        // One that doesn't touch the hex stays.
        { a: n1!, b: away, bridge: false, size: 1 },
      ]),
    );
    await db.query(`UPDATE villages SET amounts = '{"wood": 5000, "stone": 5000, "grain": 5000, "iron": 5000}' WHERE id = $1`, [village.id]);
    const made = await call('POST', `/v1/villages/${village.id}/terraform`, token, { q: pond.q, r: pond.r, action: 'flood' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    // The lake takes 24 game hours (speed 10).
    now = new Date(now.getTime() + (24 * 3_600_000) / 10 + 60_000);
    await tick(db, now, scheduler);
    const after = new Map<string, string>((await inTransaction(db, (c) => loadHexes(c, worldId))).map(([q, r, t]) => [`${q},${r}`, t] as const));
    expect(after.get(hexKey(pond))).toBe('lake');
    const rivers = (await inTransaction(db, (c) => listRiverEdges(c, worldId))).map((e) => edgeKey(e.a, e.b));
    expect(rivers).not.toContain(edgeKey(pond, n1!));
    expect(rivers).not.toContain(edgeKey(pond, n2!));
    expect(rivers).toContain(edgeKey(n1!, away));
  });

  it('puts right old maps with rivers along a shore (migration 122)', async () => {
    const { worldId } = await startWorld('Old map');
    const cells: [number, number, TerrainId][] = [];
    for (let q = -3; q <= 3; q++) for (let r = -3; r <= 3; r++) cells.push([q + 20, r + 20, q === 0 && r === 0 ? 'lake' : 'plains']);
    await db.query('UPDATE world_terrain SET cells = cells || $2 WHERE world_id = $1', [worldId, ';' + encodeTerrain(cells)]);
    const lake: Hex = hex(20, 20);
    const shore = [hex(21, 20), hex(20, 21)];
    await inTransaction(db, (c) =>
      insertRivers(c, worldId, [
        { a: lake, b: shore[0]!, bridge: true, size: 1 },
        { a: shore[1]!, b: lake, bridge: false, size: 1 },
        { a: shore[0]!, b: hex(22, 20), bridge: false, size: 1 },
      ]),
    );
    await db.query(readFileSync(new URL('../migrations/122_drown_shore_rivers.sql', import.meta.url), 'utf8'));
    const rivers = (await inTransaction(db, (c) => listRiverEdges(c, worldId))).map((e) => edgeKey(e.a, e.b));
    expect(rivers).not.toContain(edgeKey(lake, shore[0]!));
    expect(rivers).not.toContain(edgeKey(shore[1]!, lake));
    expect(rivers).toContain(edgeKey(shore[0]!, hex(22, 20)));
  });
});
