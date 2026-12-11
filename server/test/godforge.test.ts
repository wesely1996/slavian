import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { championBlessed, championFactors, settlementChampion } from '../src/sim/enemyChampions.js';
import { blessedItems, commonItems, godForge, newHero } from '../src/sim/heroes.js';

const data = loadGameData();

describe('the God Forge', () => {
  const hero = { ...newHero(data, 'dobrynya'), inventory: ['perun_axe', 'ash_spear', 'bear_tooth', 'mail_shirt'], gear: { armor: 'bear_cloak' } };

  it('turns three pieces of gear from the pack into the blessed item chosen', () => {
    const forged = godForge(data, hero, ['perun_axe', 'ash_spear', 'bear_tooth'], 'perun_wrath');
    expect(forged.inventory).toEqual(['mail_shirt', 'perun_wrath']);
  });

  it('takes only unworn, unblessed gear, exactly as much as it asks, for blessed gear the hero lacks', () => {
    expect(() => godForge(data, hero, ['perun_axe', 'ash_spear'], 'perun_wrath')).toThrow(/takes 3/);
    expect(() => godForge(data, hero, ['perun_axe', 'ash_spear', 'bear_cloak'], 'perun_wrath')).toThrow(/worn gear/);
    expect(() => godForge(data, hero, ['perun_axe', 'ash_spear', 'bear_tooth'], 'mail_shirt')).toThrow(/only blessed/);
    const blessedHero = { ...hero, inventory: [...hero.inventory, 'veles_hide'] };
    expect(() => godForge(data, blessedHero, ['perun_axe', 'ash_spear', 'veles_hide'], 'perun_wrath')).toThrow(/blessed already/);
    expect(() => godForge(data, blessedHero, ['perun_axe', 'ash_spear', 'bear_tooth'], 'veles_hide')).toThrow(/already has/);
  });

  it('keeps blessed gear out of drops and finds', () => {
    expect(blessedItems(data).length).toBe(5);
    expect(commonItems(data).some((item) => data.heroes.items[item]!.blessed)).toBe(false);
    expect(commonItems(data).length + blessedItems(data).length).toBe(Object.keys(data.heroes.items).length);
  });
});

describe('enemy heroes with blessed gear', () => {
  const rules = data.enemyLands.champions.hero.blessed;

  it('carry it only late in the run, more often as it goes on', () => {
    const carried = (day: number) => Array.from({ length: 400 }, (_, id) => championBlessed(data, 7, id, day)).filter(Boolean).length / 400;
    expect(carried(rules.fromDay - 1)).toBe(0);
    expect(carried(rules.fromDay)).toBeGreaterThan(rules.chance - 0.08);
    expect(carried(rules.fromDay)).toBeLessThan(rules.chance + 0.08);
    expect(carried(rules.fromDay + 30)).toBeGreaterThan(rules.maxChance - 0.08);
    expect(blessedItems(data)).toContain(championBlessed(data, 7, [...Array(400).keys()].find((id) => championBlessed(data, 7, id, 40))!, 40));
  });

  it('make their garrison fight the stronger, and never go to generals', () => {
    const seat = settlementChampion(data, 7, { id: 3, front: 'east', kind: 'seat' }, 0)!;
    expect(seat).toMatchObject({ kind: 'hero', blessed: null });
    const plain = championFactors(data, seat);
    const blessed = championFactors(data, { ...seat, blessed: 'perun_wrath' });
    expect(blessed.attack).toBeCloseTo(plain.attack + rules.attack);
    expect(blessed.defense).toBeCloseTo(plain.defense + rules.defense);
    // The same champion, whatever the day (the item aside).
    const late = settlementChampion(data, 7, { id: 3, front: 'east', kind: 'seat' }, 60)!;
    expect(late.name).toBe(seat.name);
    for (let id = 0; id < 200; id++) {
      const c = settlementChampion(data, 7, { id, front: 'west', kind: 'camp' }, 60);
      if (c) expect(c.blessed ?? null).toBeNull();
    }
  });
});
