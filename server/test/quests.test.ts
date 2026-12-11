import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { hex } from '../src/sim/hex.js';
import { armyQuestDraws, armyQuestHost, armyQuestMark, armyQuestOffer, armyQuestRisk, caravanFind, dangerBoost, failShare, nextOffersAt, parseArmyQuestMark, privateOwner, questFind, questMs, questOffers, questRolls, questSlot, questXp, starterMark, visibleTo, type QuestWorld } from '../src/sim/quests.js';

const data = loadGameData();
const T0 = new Date('2026-06-01T00:00:00Z');
const world: QuestWorld = { seed: 7, speed: 1, startedAt: T0, fronts: ['north', 'south'], sites: [{ id: 3, q: 4, r: 0 }], gearLeft: true };
const hero = { accountId: 5, kind: 'dobrynya' };

describe('hero quests', () => {
  it('offers a few quests at a time, the same until new ones come', () => {
    const offers = questOffers(data, world, hero, hex(2, 0), T0);
    expect(offers).toHaveLength(data.quests.offers);
    expect(new Set(offers.map((o) => o.kind)).size).toBe(offers.length);
    expect(questOffers(data, world, hero, hex(2, 0), new Date(T0.getTime() + 60_000))).toEqual(offers);
    const later = nextOffersAt(data, world, T0);
    expect(questSlot(data, world, later)).toBe(1);
    expect(questOffers(data, world, hero, hex(2, 0), later).every((o) => o.id.startsWith('1:'))).toBe(true);
  });

  it('offers only what the world holds, and not what the hero already went on', () => {
    const bare: QuestWorld = { ...world, fronts: [], sites: [], gearLeft: false };
    const plain = questOffers(data, bare, hero, hex(2, 0), T0).map((o) => o.kind);
    expect(plain).toHaveLength(data.quests.offers);
    expect(plain.every((k) => ['caravan', 'hunt', 'tribute', 'shrine'].includes(k))).toBe(true);
    const done = ['0:caravan', '0:hoard', '0:ruins', '0:hunt', '0:tribute', '0:shrine'];
    const kinds = questOffers(data, world, hero, hex(2, 0), T0, done).map((o) => o.kind).sort();
    expect(kinds).toEqual(['ambush', 'scout']);
  });

  it('takes the road there and back plus the work, faster for a quick hero', () => {
    const done = ['0:caravan', '0:hoard', '0:ambush', '0:scout', '0:hunt', '0:tribute', '0:shrine'];
    const ruins = questOffers(data, world, hero, hex(2, 0), T0, done)[0]!;
    expect(ruins).toMatchObject({ kind: 'ruins', siteId: 3, distance: 2 });
    expect(ruins.hours).toBeCloseTo(data.quests.kinds.ruins.hours + 4 / data.heroes.speed);
    const quick = questOffers(data, world, { accountId: 5, kind: 'vasilisa' }, hex(2, 0), T0, done)[0]!;
    expect(quick.hours).toBeLessThan(ruins.hours);
    expect(questMs(ruins, 10)).toBe(Math.round((ruins.hours * 3_600_000) / 10));
  });

  it('pays more with level, more XP for a quick learner, and wounds by the seed', () => {
    expect(caravanFind(data, 1)).toEqual(data.quests.kinds.caravan.resources);
    expect(caravanFind(data, 11).wood).toBe(Math.round(data.quests.kinds.caravan.resources!.wood * 2));
    expect(questXp(data, { xp: 100 }, 'volkh')).toBe(120);
    expect(questXp(data, { xp: 100 }, 'ilya')).toBe(85);
    const roll = questRolls(1, 2, T0);
    expect(questRolls(1, 2, T0)).toEqual(roll);
    expect(roll.fail).toBeGreaterThanOrEqual(0);
    expect(roll.fail).toBeLessThan(1);
  });

  it('pays 1.2 times for every 10% of danger', () => {
    expect(dangerBoost(data, 0)).toBe(1);
    expect(dangerBoost(data, 0.1)).toBeCloseTo(1.2);
    expect(dangerBoost(data, 0.5)).toBeCloseTo(1.2 ** 5);
    expect(dangerBoost(data, 0.94)).toBeCloseTo(5.55, 2);
    const [offer] = questOffers(data, { ...world, fronts: [], sites: [], gearLeft: false }, hero, hex(2, 0), T0);
    const def = data.quests.kinds[offer!.kind];
    expect(offer!.risk).toBeCloseTo(def.risk);
    expect(offer!.boost).toBeCloseTo(dangerBoost(data, def.risk));
    expect(offer!.xp).toBe(Math.round(def.xp * offer!.boost!));
  });

  it('a lucky hero fails less, keeping the danger bonus', () => {
    const bare: QuestWorld = { ...world, fronts: [], sites: [], gearLeft: false };
    const [plain] = questOffers(data, bare, hero, hex(2, 0), T0);
    const [lucky] = questOffers(data, bare, hero, hex(2, 0), T0, [], { questRisk: -0.12 });
    expect(lucky!.risk).toBeCloseTo(Math.max(0, plain!.risk - 0.12));
    expect(lucky!.boost).toBe(plain!.boost);
    expect(lucky!.xp).toBe(plain!.xp);
  });

  it('a failed quest brings home a share of its reward', () => {
    expect(failShare(data, 0)).toBe(data.quests.failure.minShare);
    expect(failShare(data, 1)).toBe(data.quests.failure.maxShare);
    expect(failShare(data, 0.5, 0.2)).toBeCloseTo((data.quests.failure.minShare + data.quests.failure.maxShare) / 2 + 0.2);
    expect(failShare(data, 1, 0.9)).toBe(1);
  });

  it('hunts and tribute bring resources home, more with level', () => {
    expect(questFind(data, data.quests.kinds.hunt.resources, 1)).toEqual(data.quests.kinds.hunt.resources);
    expect(questFind(data, data.quests.kinds.tribute.resources, 11).iron).toBe(Math.round(data.quests.kinds.tribute.resources!.iron * 2));
  });

  it('offers army quests sized to what the army could beat, marked as its own', () => {
    const draws = armyQuestDraws(data, world, { accountId: 5 }, T0);
    expect(draws).toHaveLength(data.quests.army.offers);
    expect(draws.every((o) => o.army && o.id.startsWith('0:army:'))).toBe(true);
    expect(armyQuestDraws(data, world, { accountId: 5 }, T0, draws.map((o) => o.id))).toHaveLength(1);
    for (const d of draws) {
      const [low, high] = data.quests.army.kinds[d.kind].strength;
      expect(d.share).toBeGreaterThanOrEqual(low);
      expect(d.share).toBeLessThanOrEqual(high);
      expect(world.fronts).toContain(d.front);
      // Told against the army: a stronger one is offered more to beat.
      const offer = armyQuestOffer(data, d, 200, 1);
      expect(offer.units).toBe(Math.round(200 * d.share));
      expect(armyQuestOffer(data, d, 800, 1).units).toBeGreaterThan(offer.units);
      expect(offer).not.toHaveProperty('share');
    }
    // The host is the count give or take 30%: the risk is the chance it is
    // more than the army could beat.
    expect(armyQuestRisk(data, 100, 130)).toBe(0);
    expect(armyQuestRisk(data, 100, 100)).toBeCloseTo(0.5);
    expect(armyQuestRisk(data, 100, 70)).toBe(1);
    expect(armyQuestRisk(data, 135, 100)).toBeCloseTo(0.93, 2);
    for (let seed = 1; seed < 50; seed++) {
      const host = armyQuestHost(data, 100, seed);
      expect(host).toBeGreaterThanOrEqual(70);
      expect(host).toBeLessThanOrEqual(130);
    }
    const safe = armyQuestOffer(data, { ...draws[0]!, share: 0.5 }, 200, 1);
    const risky = armyQuestOffer(data, { ...draws[0]!, share: 1.35 }, 200, 1);
    expect(safe.risk).toBe(0);
    expect(safe.xp).toBe(data.quests.army.kinds[draws[0]!.kind].xp);
    expect(risky.xp).toBe(Math.round(safe.xp * dangerBoost(data, risky.risk)));
    expect(parseArmyQuestMark(armyQuestMark(5, 'barrow'))).toEqual({ accountId: 5, kind: 'barrow', xp: null });
    expect(parseArmyQuestMark(armyQuestMark(5, 'barrow', 640))).toEqual({ accountId: 5, kind: 'barrow', xp: 640 });
    expect(parseArmyQuestMark('relic')).toBeNull();
    expect(parseArmyQuestMark('hero:5:dragon')).toBeNull();
  });

  it('keeps quest places and starter camps to their player', () => {
    expect(privateOwner(armyQuestMark(5, 'warband', 300))).toBe(5);
    expect(privateOwner(starterMark(7))).toBe(7);
    expect(privateOwner('relic')).toBeNull();
    expect(privateOwner(null)).toBeNull();
    expect(visibleTo(starterMark(7), 7)).toBe(true);
    expect(visibleTo(starterMark(7), 8)).toBe(false);
    expect(visibleTo(starterMark(7), null)).toBe(true);
    expect(visibleTo(null, 8)).toBe(true);
  });
});
