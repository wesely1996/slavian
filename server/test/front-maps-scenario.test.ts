// A world made with front maps: no enemy lands beyond the edge, raids and
// strikes refused; a front's map planned on and an expedition sent along a
import { firstRoad } from '../src/sim/frontMap.js';
// route on it, cell by cell, its places fought, then out and home again.
// The next expedition plans on a new map; an old plan is refused.
import { expect } from 'vitest';
import { MINUTE, scenario } from './scenario.js';

const START = { seed: 4242, at: '2026-06-01T08:00:00.000Z', name: 'Fronts', displayName: 'You', speed: 50, difficulty: 'baron', frontMaps: true };
// A game hour at speed 50.
const HOUR = (60 * MINUTE) / 50;

type Cell = { id: number; lane: number; row: number; kind?: string | null; known: boolean };
type Map = { number: number; day: number; lanes: number; rows: number; cells: Cell[]; paths: { a: number; b: number; hours: number | null }[] };

scenario('front-maps-scenario', START, async ({ play, started }) => {
  const world = '/v1/worlds/-1';
  expect(started.frontMaps).toBe(true);
  expect(started.enemySettlements ?? []).toHaveLength(0);
  const front = started.map.activeFronts[0] as string;

  await play({ set: { garrison: { spearman: 80, archer: 30, scout: 2 } } });
  // The old raids and strikes are refused.
  expect((await play({ method: 'POST', path: '/v1/villages/1/raids', body: { front, depth: 1, units: { spearman: 2 } } })).status).toBe(400);

  // The map to plan on: two scouts see two rows from the edge.
  const plan = (await play({ method: 'GET', path: `${world}/fronts/${front}/map?scouts=2` })).body.map as Map;
  expect(plan.number).toBe(0);
  expect(plan.cells.filter((c) => c.known).every((c) => c.row <= 2)).toBe(true);
  // Straight in down the first lane, three rows deep.
  const route = firstRoad(plan, 3);
  const send = (body: object) => play({ method: 'POST', path: '/v1/villages/1/expeditions', body: { front, number: plan.number, day: plan.day, ...body } });
  expect((await send({ route: [plan.lanes], units: { spearman: 10 } })).status).toBe(400);
  expect((await send({ route, units: { scout: 2 } })).status).toBe(400);
  const sent = await send({ route, units: { spearman: 60, archer: 20, scout: 2 } });
  expect(sent.status).toBe(200);
  const armyId = sent.body.army.id as number;
  expect(sent.body.army.raid.expedition.route).toEqual(route);

  // The same plan again is out of date: the front has seen an expedition since.
  expect((await send({ route, units: { spearman: 2 } })).status).toBe(400);
  const next = (await play({ method: 'GET', path: `${world}/fronts/${front}/map` })).body.map as Map;
  expect(next.number).toBe(1);

  // Out to the edge, then cell by cell.
  let reached = -1;
  for (let i = 0; i < 40 && reached < route.length - 1; i++) {
    await play({ advance: 2 * HOUR });
    const army = (await play({ method: 'GET', path: world })).body.armies.find((a: { id: number }) => a.id === armyId);
    if (!army?.raid?.expedition) break;
    reached = army.raid.expedition.at;
    if (army.raid.expedition.outAt) break;
  }
  const map = (await play({ method: 'GET', path: `/v1/armies/${armyId}/front-map` })).body.map as Map;
  expect(map.cells.find((c) => c.id === route[0])!.known).toBe(true);
  expect(reached).toBeGreaterThanOrEqual(0);

  // Then out and home, with what it took.
  await play({ advance: 30 * HOUR });
  const home = (await play({ method: 'GET', path: world })).body;
  const done = home.armies.find((a: { id: number }) => a.id === armyId);
  expect(done === undefined || done.status === 'done' || done.status === 'returning').toBe(true);
});
