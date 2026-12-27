# Forts

A fort is a stronghold of its own out on the map. It has its own buildings
round a Keep, grows from a Camp to a Castle, eats grain, and can fall to
bandits. How a fort is
first built, the defense it gives the armies holding it, and its zone of
control over hordes are on [page 8](08-armies-and-field.md#forts). The
numbers here come from [`data/forts.json`](../../data/forts.json).

Tap a fort on the map and **Enter the fort** to open it full screen, as a
village opens: its Keep, inner buildings and wall rings drawn above, and
below, for the building you tap, what it does now and at its next level,
what raising it costs, and what is queued. Its second tab holds its grain,
defenders, zone, rally point and tearing it down. A teammate's fort, and a
teammate's village (**Look around** on its sheet), open the same way, to
look at only.

## Tiers

The **Keep** is the fort's main building. It has only **four levels**, the
fort's tiers:

| Keep level | Tier | Wall rings | Other buildings up to level | Zone |
|---|---|---|---|---|
| 1 | Camp | none | 3 | 1 hex |
| 2 | Fort | inner | 5 | 2 hexes |
| 3 | Fortress | inner, middle | 8 | 3 hexes |
| 4 | Castle | inner, middle, outer | 10 | 4 hexes |

- **A Camp has no walls**, but it has all its inner buildings.
- **Each tier after the Camp** adds a wall ring and raises the highest
  level the fort's other buildings (walls and towers too) may reach.

## Buildings

A fort has its own view, like a village's but smaller. In the middle
stand the **Keep** and the **inner buildings**, with up to three wall
rings round them.

| Building | What it does |
|---|---|
| Keep | The fort's tier (above) |
| Militia Garrison | Keeps the fort's own defenders ([below](#defenders)) |
| Shooting Range | +4% archer attack a level, for the troops fighting at the fort |
| Granary | Keeps the fort's grain ([below](#grain-and-upkeep)) |
| Blacksmith | +2% attack and +2% defense a level, for the troops fighting at the fort |
| Caravan Yard | Caravans bringing the fort grain carry 10% more a level |

- **Only at the fort.** The Shooting Range and the Blacksmith count only
  in the fort's battles, for every army and defender fighting there. Your
  village Blacksmith's forging counts everywhere
  ([page 11](11-research-faith-smithing.md)); the fort's does not add to it
  elsewhere.

Each ring has its **wall** at the bottom and its **tower slots** along it:

| Ring | Opens at | Tower slots | Cost of its wall and towers |
|---|---|---|---|
| Inner wall | Fort | 1 | 50% of a village's |
| Middle wall | Fortress | 3 | 75% of a village's |
| Outer wall | Castle | 4 | 100% of a village's |

- **A new fort** starts as a Camp with the Granary at level 1 and nothing
  else.
- **A queue of 3.** Up to **3 levels** can be queued in a fort at once.
  Each is paid when you queue it, by the village that built the fort, and
  starts when the one before it is done; each takes real time, divided by
  world speed. A queued level counts for what comes after it: you can queue
  a wall and a tower on it, or two levels of one building.
- **Each level costs more:** the base cost × growth^(level − 1). Build
  times grow the same way.

| Building | Base cost (wood / stone / grain / iron) | Cost growth | Base time | Time growth | Highest level |
|---|---|---|---|---|---|
| Keep | 800 / 1,200 / 300 / 300 | 2.2 | 40 min | 1.8 | 4 |
| Militia Garrison | 200 / 150 / 150 / 100 | 1.45 | 15 min | 1.35 | 10 |
| Shooting Range | 220 / 80 / 80 / 60 | 1.45 | 12 min | 1.35 | 10 |
| Granary | 250 / 150 / 0 / 20 | 1.4 | 10 min | 1.3 | 10 |
| Blacksmith | 180 / 160 / 40 / 180 | 1.45 | 15 min | 1.35 | 10 |
| Caravan Yard | 200 / 120 / 60 / 40 | 1.4 | 10 min | 1.3 | 10 |
| Wall (outer ring) | 180 / 300 / 40 / 40 | 1.5 | 4 min | 1.45 | 10 |
| Archer Tower (outer ring) | 160 / 120 / 30 / 60 | 1.55 | 3 min 20 s | 1.5 | 10 |

- **Walls and towers** cost a share of the village's walls and towers
  ([page 7](07-walls-and-sieges.md)): the inner ring half, the middle ring
  three quarters, the outer ring the full price.
- **The towers** are the village's six kinds: Archer Tower, Gate Tower,
  Ballista Platform, Murder Holes, Moat and Watchtower.
- **Building order.** A tower needs its ring's wall first, and never rises
  above it.
- **In battle** the walls and towers fight ring by ring
  ([below](#sieges)), on top of the fort's own bonus
  ([page 8](08-armies-and-field.md#forts)).

## Defenders

The **Militia Garrison** keeps the fort's own defenders. They never leave
the fort.

- **How many.** Hordes grow with every wave, so the Garrison grows faster
  than its levels: of each kind it keeps **2 spearmen, 2 archers and 1
  horseman × level × 1.25^(level − 1)**, rounded.

  | Garrison level | Spearmen | Archers | Horsemen | In all |
  |---|---|---|---|---|
  | 1 | 2 | 2 | 1 | 5 |
  | 3 | 9 | 9 | 5 | 23 |
  | 5 | 24 | 24 | 12 | 60 |
  | 8 | 76 | 76 | 38 | 190 |
  | 10 | 149 | 149 | 75 | 373 |

- **Mustering.** While the fort has grain, **5% of the full garrison**
  (at least one) comes back every game hour, free. The kind most short comes
  first. They come in at the fort's 4-hourly check, so a level-10 Garrison
  musters 19 an hour and fills up in about a day.
- **Food.** Each defender eats **0.3 grain a game hour** from the fort.
  When the grain runs out, they **desert**.
- **Holding the fort.** A fort with defenders counts as held, even with no
  army there. Hordes keep out of its zone of control
  ([page 8](08-armies-and-field.md#forts)). A horde that marches on it
  fights the defenders.
- **In battle** they fight beside any armies holding the fort, in the
  defensive stance, with the fort's research, its Shooting Range and
  Blacksmith, and its walls. Like a garrison,
  they stop fighting once they break.

## Sieges

A horde that fights at a fort meets its wall rings **from the outside in**,
one at a time.

- **Each ring** stands like a village's walls of its level
  ([page 7](07-walls-and-sieges.md)), but holds out longer:
  - Integrity of 120 a level, times its tier's toughness, **times
    1.2^(level − 1)**: 120 at level 1, 1,680 at level 5, 9,907 at level 10
    (a village wall: 120, 810 and 1,920).
  - The defense its level gives.
  - Room for archers on it.
  - The effects of the towers in its slots.
- **While a ring stands:**
  - Its ballistae smash engines.
  - The horde's fighters reach the defenders only where climbers carry them
    over.
  - Nobody maneuvers ([page 16](16-battle-lines.md)).
- **Breaching.** The horde batters the ring with its siege power each round.
  Once a ring is down, the next one in takes its place: each wall is a siege
  of its own, and the fallen ring's towers no longer help.
- **Afterwards.** When the battle ends, each ring that was breached loses
  **1 level**. The defenders left go back into the fort.

### The gatehouse ring

A gatehouse ([page 7](07-walls-and-sieges.md#walls-along-the-edges)) built on
an edge of the fort's own hex, by the fort's owner, **merges with the fort**:

- **It is the outermost ring.** A horde fighting at the fort batters it first,
  before the fort's own rings.
- **It counts as walls of a level**, set by its tier:

| Gatehouse tier | Ring wall level | Integrity |
|---|---|---|
| 1 | 3 | 414 |
| 2 | 6 | 972 |
| 3 | 10 | 1,920 |

- **No towers.** It has no tower slots. Its walls shelter the defenders and
  hold back climbers like any ring's.
- **Breached,** it loses **1 tier** when the battle ends; breached at tier 1,
  it is gone. A horde marching through a merged gatehouse doesn't tear it
  down on the way (the fort's battle does that).
- **On the map** the fort is drawn inside a curtain wall at the gatehouse's
  tier, with a tower at each corner and the gate on the gatehouse's side.
  The fort's sheet shows the ring.

With several gatehouses on its edges, the strongest counts.

## The Keep's zone of influence

The village that built the fort can reshape the land and build roads
anywhere in the fort's zone, as if near its own walls
([page 2](02-map-and-movement.md#terraforming)): **1 hex** from a Camp, one
more for each tier after it, **4 hexes** from a Castle
([above](#tiers)).

## Grain and upkeep

- **Granary.** Each Granary level holds more grain: 2,000 + 1,000 a level.
  That is 3,000 at level 1 and 12,000 at level 10. The grain feeds the
  armies holding the fort ([page 8](08-armies-and-field.md#grain-in-forts)),
  and supply routes and caravans fill it.
- **Upkeep.** A standing fort eats **5 grain a game hour, +5 for each tier
  (Keep level), +0.3 for each defender**. It is counted every 4 game hours.
- **Taken by bandits.** A fort with **no grain and no army** holding it for
  **12 game hours** is taken by bandits. It becomes a bandit camp of 8 units
  ([page 9](09-hordes-and-threats.md#camps-and-lairs)). An army arriving, or
  grain brought in, stops the count.

## Sharing a hex

A fort and an outpost may stand on the same hex. Only one fort fits on a
hex. (Supply points, the bare grain stores of earlier versions, are no
more: a Camp does their work.)

## Rally point

A fort can be your rally point instead of a village. Every batch of troops
trained in your settlements then marches there once done, and holds it.
Troops trained for an army group go to the group instead
([page 8](08-armies-and-field.md#army-groups)).

## Tearing down

You can tear down any of your forts. Whatever grain it
held is lost. Armies standing there stay on the open ground.
