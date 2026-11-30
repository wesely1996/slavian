// Svarog's Embers in a solo session (M5 step 27): a bridge stage
// opens wanting an Ember the group lacks, a lair rises by the road of the
// North's latest horde (though the stage has no lair quest), and clearing
// it brings the Ember (a lair always holds one while the bridge lacks one;
// on this map its own chance would have missed).
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 4245, at: '2026-06-01T08:00:00.000Z', name: 'Embers', displayName: 'You', speed: 50, difficulty: 'baron' };

scenario('ember-scenario.json', START, async ({ started, now, play }) => {
  const world = '/v1/worlds/-1';
  const data = scheduler.data;
  await play({ method: 'POST', path: '/v1/villages/1/build', body: { plot: 'c2', building: 'barracks' } });
  // A Barracks costs most of the starting stores: enough again to train.
  await play({ set: { amounts: { wood: 1000, stone: 1000, grain: 1000, iron: 1000 } } });
  await play({ advance: 20 * MINUTE });
  await play({ method: 'POST', path: '/v1/villages/1/train', body: { unit: 'spearman', count: 8 } });
  // Just after a horde of the North sets out: a lair rises by its road.
  const north = (started.waves as { front: string; spawnAt: string }[]).find((w) => w.front === 'north')!;
  await play({ advance: new Date(north.spawnAt).getTime() - now().getTime() + MINUTE });
  // Jump ahead: the Oak Piers all but paid (its quest done, its Ember in),
  // the last wood waiting in the vault, and the group without an Ember.
  const piers = data.bridge.stages[1]!;
  await play({
    set: {
      bridge: {
        stage: 1,
        donated: { ...piers.cost, wood: piers.cost.wood - 10 },
        embers: piers.embers,
        quests: { grove: now().toISOString() },
        stageStartedAt: now().toISOString(),
        sanctityAtStart: 100,
        status: 'open',
        raisedAt: null,
      },
      embers: 0,
      vault: { wood: 10, stone: 0, grain: 0, iron: 0 },
    },
  });
  await play({ method: 'POST', path: `${world}/bridge/donate`, body: { resources: { wood: 10, stone: 0, grain: 0, iron: 0 }, embers: 0 } });
  // Raised: the Iron Span wants an Ember the group lacks.
  await play({ advance: (data.bridge.buildHours * 60 * MINUTE) / START.speed + MINUTE });
  let view = (await play({ method: 'GET', path: world })).body;
  // A horde at the gates first: the army sets out once it is gone, and the
  // hero has healed.
  const heroReady = () => view.heroes.every((h: { status: string }) => h.status !== 'wounded');
  for (let i = 0; i < 30 && (view.villages[0].besieged || !heroReady()); i++) {
    await play({ advance: 10 * MINUTE });
    view = (await play({ method: 'GET', path: world })).body;
  }
  const lair = view.camps.find((c: { kind: string }) => c.kind === 'lair');
  // Every spearman at home (the hordes may have left few), with the hero.
  if ((view.villages[0].garrison.spearman ?? 0) < 8) {
    await play({ set: { garrison: { spearman: 8 } } });
    view = (await play({ method: 'GET', path: world })).body;
  }
  const spearmen = view.villages[0].garrison.spearman;
  await play({ method: 'POST', path: '/v1/villages/1/armies', body: { orders: 'clear', target: { q: lair.q, r: lair.r }, units: { spearman: spearmen }, withHero: true } });
  for (let i = 0; i < 6; i++) {
    await play({ advance: 10 * MINUTE });
    await play({ method: 'GET', path: world });
  }
});
