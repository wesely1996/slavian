# 20. Camps and lairs

[← Front maps](19-front-maps.md) · [Index](README.md)

## Camps and lairs

Bandit camps (human fronts) and monster lairs (the North) rise on the map.

- **When.** When a wave ends, 1 camp of its front rises near its road
  (×the title's camp rate), within 1 hex of the road and at least 3 hexes from
  any village. There are at most 4 per front, more through hatred.
- **Size.** It starts with 6 × 1.057^level units of its front (the level of
  the horde whose end raised it, [wave size](09-hordes-and-threats.md#wave-size)), times
  the group's strength: 1 + power weight × (extra villages + extra army), as
  in [wave size](09-hordes-and-threats.md#wave-size). That factor is never below 1 and at most the
  title's max factor. It then grows 10% every 24 game hours, up to 150.
  Starter camps don't grow with the group.
- **Feeding hordes.** When a horde of its front sets out, every camp sends half
  its units with it.
- **Ambushes.** Caravans passing within 1 hex are ambushed
  ([page 4](04-economy-and-logistics.md#caravans)).
- **Abandoned forts** become camps of 8: with no grain and no army for 12
  game hours ([page 17](17-forts.md#grain-and-upkeep)).
- **Starter camps.** Every village gets a small one of 3 at the start of the
  run, 2–3 hexes away. It is its player's own, like the places of
  [army quests](10-heroes-generals-clans.md#army-quests): nobody else sees it
  or may take it, and it is no part of the map's life (it doesn't grow, feed
  hordes, ambush caravans, count toward its front's camps or keep others
  from building on its hex).

**Clearing a camp:**
- **The fight.** An army with orders *clear* storms it on arrival. The fight is
  resolved round by round at once, with the camp fighting from behind its
  palisade (home bonus, defensive stance).
- **Loot.** 15 wood, 15 stone, 15 grain and 8 iron per camp unit, sent to
  the army's home settlement at once.
- **For the hero** leading it, a 35% chance of gear.
- **Lairs** also give a 75% chance of a **Svarog's Ember**.
- **Burning it.** Fire can be set on a camp in forest or wooded hills, or
  spread onto one ([page 2](02-map-and-movement.md#fire)). The camp is gone,
  but 50–100% of its troops flee at once as a small horde on the nearest
  player village, and its front's hatred rises by +0.2. The fleeing horde
  waits out quiet hours like any other, leaves no new camps behind when it
  is over, and settles into a camp again if its rampage runs out.

## Hiring bandits

Bandits serve whoever pays. A village with a **Mercenary Camp** (any
level) may buy out a bandit camp within **6 hexes** of it, from the camp's
sheet on the map.

- **Who they become.** Each bandit joins the village's garrison at once as
  the mercenary of their kind: foot soldiers as Sellswords, archers as
  Hired Bowmen, riders as Free Riders. Second-tier enemies and above become
  Varangians (foot) or Steppe Archers (riders); archers stay Hired Bowmen
  ([page 5](05-units-and-training.md#mercenaries-mercenary-camp)).
- **The price.** **125%** of what recruiting those mercenaries would cost,
  but instant. The camp is gone.
- **Not every camp.** Only bandit camps: not monster lairs, an event's
  camp, or a camp kept for one player (a starter camp, an army quest's).
  Bandits who went off with a horde are no longer in their camp.
- **Deserters.** Mercenaries who leave a village whose grain ran out
  set up a bandit camp of 20% of their number 2–3 hexes away, of the
  bandits of the front whose side of the map it is on.
