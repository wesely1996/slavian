// Army groups and scouts (data/armies.json groups): scouts trained for a
// group whose army stands away from the village, here in a fort, can't set
// out on their own as an army would (no soldier with them); they stand in
// the village as the group's, march to the army at its next check and join
// it. They are trained once: the Scout Lodge doesn't keep training them.
import { expect } from 'vitest';
import { hex, hexDistance, hexKey } from '../src/sim/hex.js';
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 5151, at: '2026-06-01T08:00:00.000Z', name: 'Scouts', displayName: 'You', speed: 10, difficulty: 'baron' };

scenario('army-group-scouts-scenario', START, async ({ started, play }) => {
  const home = started.villages[0] as { q: number; r: number };
  const terrain = new Map<string, string>((started.map.hexes as [number, number, string][]).map(([q, r, t]) => [`${q},${r}`, t]));
  const taken = new Set<string>([
    ...(started.camps as { q: number; r: number }[]).map(hexKey),
    ...(started.sites as { q: number; r: number }[]).map(hexKey),
    ...(started.villages as { q: number; r: number }[]).map(hexKey),
  ]);
  const open = (distance: number) => {
    for (const [key, t] of terrain) {
      const [q, r] = key.split(',').map(Number) as [number, number];
      if (hexDistance(hex(q, r), hex(home.q, home.r)) !== distance || taken.has(key) || t === 'holy_city') continue;
      if (scheduler.data.terrain.terrain[t as keyof typeof scheduler.data.terrain.terrain].moveCost === null) continue;
      if (t === 'plains' || t === 'hills' || t === 'forest') return hex(q, r);
    }
    throw new Error(`No open hex ${distance} out`);
  };
  const fort = open(2);

  await play({
    set: {
      plots: { c2: { building: 'barracks', level: 1 }, c3: { building: 'scout_lodge', level: 1 } },
      amounts: { wood: 5000, stone: 5000, grain: 5000, iron: 5000 },
    },
  });
  // A group of spearmen stands in a fort.
  await play({ method: 'POST', path: '/v1/worlds/-1/army-groups', body: { name: 'Watch', homeVillageId: 1, composition: { spearman: 2 } } });
  await play({ advance: 3 * MINUTE });
  await play({ method: 'POST', path: '/v1/villages/1/forts', body: { q: fort.q, r: fort.r } });
  await play({ advance: 7 * MINUTE });
  await play({ method: 'POST', path: '/v1/armies/1/move', body: { target: fort } });
  await play({ advance: 5 * MINUTE });

  // Three scouts asked for: trained in the village, they join it in the fort.
  await play({ method: 'POST', path: '/v1/army-groups/1', body: { composition: { spearman: 2, scout: 3 } } });
  for (let i = 0; i < 12; i++) await play({ advance: 5 * MINUTE });

  // Three scouts were trained, none since: none stand at home or train, and
  // the group's army in the fort holds them.
  const world = (await play({ method: 'GET', path: '/v1/worlds/-1' })).body;
  const village = world.villages[0];
  expect(village.garrison.scout ?? 0).toBe(0);
  expect((village.training as { unit: string }[]).filter((b) => b.unit === 'scout')).toEqual([]);
  const army = (world.armies as { id: number; status: string; units: Record<string, number> }[]).find((a) => a.id === world.armyGroups[0].armyId)!;
  expect(army.status).toBe('stationed');
  expect(army.units).toEqual({ scout: 3, spearman: 2 });
});
