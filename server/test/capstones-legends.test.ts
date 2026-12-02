// The late game: capstone research (research.json bridgeStages) opens once
// enough of the bridge stands; a hero at the highest level becomes a legend
// (heroes.json legends), whose effects count like its skills and gear.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { becomeLegend, heroBonuses, heroFactor, newHero, woundMs } from '../src/sim/heroes.js';
import { researchProblem } from '../src/sim/research.js';

const data = loadGameData();

describe('capstone research', () => {
  const capstones = Object.entries(data.research.techs).filter(([, def]) => def.bridgeStages);

  it('crowns every branch, and takes an Ember', () => {
    expect(capstones.map(([, def]) => def.branch).sort()).toEqual(Object.keys(data.research.branches).sort());
    for (const [, def] of capstones) expect(def.embers).toBe(1);
  });

  it('opens only once enough of the bridge stands', () => {
    const [tech, def] = capstones[0]!;
    const done = new Set(def.requires);
    const input = { academyLevel: 5, done, researching: false };
    expect(researchProblem(data, tech, { ...input, bridgeStages: def.bridgeStages! - 1 })).toMatch(/stages of the bridge stand/);
    expect(researchProblem(data, tech, { ...input, bridgeStages: def.bridgeStages! })).toBeNull();
    expect(researchProblem(data, tech, { ...input, done: new Set(), bridgeStages: 5 })).toMatch(/first/);
  });
});

describe("the hero's apotheosis", () => {
  const hero = { ...newHero(data, 'dobrynya'), level: data.heroes.maxLevel };

  it('comes at the highest level, once', () => {
    expect(() => becomeLegend(data, { ...hero, level: data.heroes.maxLevel - 1 }, 'bogatyr')).toThrow(/at level/);
    expect(() => becomeLegend(data, hero, 'saint')).toThrow(/Unknown legend/);
    const legend = becomeLegend(data, hero, 'bogatyr');
    expect(legend.legend).toBe('bogatyr');
    expect(() => becomeLegend(data, legend, 'volkhv')).toThrow(/already a legend/);
  });

  it('adds its effects where the hero stands, and its hero-only ones always', () => {
    expect(heroBonuses(data, { ...hero, legend: 'bogatyr' })['attack.all']).toBeCloseTo((heroBonuses(data, hero)['attack.all'] ?? 0) + 0.2);
    expect(heroFactor(data, 'dobrynya', 'heroSpeed', 'wanderer')).toBeCloseTo(heroFactor(data, 'dobrynya', 'heroSpeed') + 0.5);
    expect(woundMs(data, 1, 'dobrynya', 0, 'volkhv')).toBeLessThan(woundMs(data, 1, 'dobrynya', 0));
  });
});
