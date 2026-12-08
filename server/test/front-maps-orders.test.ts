// Orders to an expedition under way: a new way on (the places it has been,
// and the one it heads to, stay), turned back beyond the edge, and pressing
// on by itself past its route's end.
import { expect } from 'vitest';
import { aheadOf, firstRoad } from '../src/sim/frontMap.js';
import { MINUTE, scenario } from './scenario.js';

const START = { seed: 5151, at: '2026-06-01T08:00:00.000Z', name: 'Orders', displayName: 'You', speed: 50, difficulty: 'baron', frontMaps: true };
const HOUR = (60 * MINUTE) / 50;

type Map = { number: number; day: number; lanes: number; rows: number; cells: { id: number; lane: number; row: number }[]; paths: { a: number; b: number }[] };
type Expedition = { route: number[]; at: number; edgeAt: string | null; outAt: string | null; pressOn: boolean };

scenario('front-maps-orders', START, async ({ play, started }) => {
  const world = '/v1/worlds/-1';
  const front = started.map.activeFronts[0] as string;
  await play({ set: { garrison: { spearman: 200, archer: 60, scout: 4 } } });
  const army = async (id: number) => (await play({ method: 'GET', path: world })).body.armies.find((a: { id: number }) => a.id === id);
  const expedition = async (id: number) => (await army(id))?.raid?.expedition as Expedition | undefined;
  const plan = async () => (await play({ method: 'GET', path: `${world}/fronts/${front}/map?scouts=4` })).body.map as Map;
  const send = async (map: Map, route: number[], pressOn: boolean) => {
    const sent = await play({ method: 'POST', path: '/v1/villages/1/expeditions', body: { front, number: map.number, day: map.day, route, pressOn, units: { spearman: 60, archer: 20, scout: 2 } } });
    expect(sent.status).toBe(200);
    return sent.body.army.id as number;
  };
  const until = async (id: number, done: (e: Expedition) => boolean) => {
    for (let i = 0; i < 400; i++) {
      const e = await expedition(id);
      if (!e || done(e)) return e;
      await play({ advance: HOUR / 10 });
    }
    return expedition(id);
  };

  // One place in, without pressing on; before the edge the whole route may change.
  let map = await plan();
  const route = firstRoad(map, 1);
  const first = await send(map, route, false);
  const reroute = (id: number, body: object) => play({ method: 'POST', path: `/v1/armies/${id}/expedition-route`, body });
  const other = map.cells.find((c) => c.row === 0 && c.id !== route[0] && aheadOf(map, c.id).length);
  expect(other).toBeDefined();
  expect((await reroute(first, { route: [other!.id] })).status).toBe(200);
  expect((await reroute(first, { route })).status).toBe(200);
  expect((await reroute(first, { route: [map.lanes] })).status).toBe(400);

  // At the edge: its first place stays; a way on from there is taken.
  const atEdge = await until(first, (e) => e.edgeAt !== null);
  expect(atEdge?.edgeAt).not.toBeNull();
  expect((await reroute(first, { route: [other!.id] })).status).toBe(400);
  const longer = [...route, aheadOf(map, route[0]!)[0]!];
  const redirected = await reroute(first, { route: longer, pressOn: false });
  expect(redirected.status).toBe(200);
  expect(redirected.body.army.raid.expedition.route).toEqual(longer);
  expect(redirected.body.army.raid.depth).toBe(2);

  // Past its first place it is turned back: out the way it came, then home.
  const past = await until(first, (e) => e.at >= 0);
  expect(past?.at).toBe(0);
  expect(past?.outAt).toBeNull();
  expect((await play({ method: 'POST', path: `/v1/armies/${first}/recall` })).status).toBe(200);
  expect((await expedition(first))?.outAt).not.toBeNull();
  expect((await reroute(first, { route: longer })).status).toBe(400);
  await play({ advance: 40 * HOUR });
  const back = await army(first);
  expect(back === undefined || back.status === 'done' || back.status === 'returning').toBe(true);

  // Pressing on: sent one place in, it goes on by itself along the roads.
  map = await plan();
  const start = firstRoad(map, 1);
  // The weakest way on (on this seed, the first road ahead).
  const pressed = aheadOf(map, start[0]!)[0]!;
  const second = await send(map, start, true);
  const on = await until(second, (e) => e.route.length > 1 || e.outAt !== null);
  expect(on!.route.length).toBeGreaterThan(1);
  expect(on!.route[1]).toBe(pressed);
}, 60_000);
