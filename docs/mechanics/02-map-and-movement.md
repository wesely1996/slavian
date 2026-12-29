# 2. Map, movement and terrain

[← The world and the run](01-world-and-run.md) · [Index](README.md) · Next: [Villages and buildings →](03-villages-and-buildings.md)

## Terrain

Each hex has a terrain. Its **move cost** is what it costs to *enter* it.
Impassable terrain has none.

| Terrain | Move cost | Settle? | Notes |
|---|---|---|---|
| Plains | 1 | Yes | Grain outposts; ranch site |
| Forest | 2 | Yes | Wood outposts; ambush ground |
| Hills | 2 | Yes | Stone and iron outposts; ambush ground; windmill site |
| Wooded hills | 3 | Yes | A little of each resource; ambush ground |
| Swamp | 3 | No | Ambush ground; can be drained |
| Mountain | impassable | No | Rich stone and iron outposts; a road makes a **pass** (move cost 8 before the road's factor) |
| Lake | impassable | No | Grain outposts (fishing boats); sailed once a river boat is built; frozen in winter ([below](#frozen-lakes)); armies and hordes can swim it, slowly ([below](#getting-across)) |
| Holy City | 1 | No | The centre |
| Mountain City | 2 | No | A mountain hex while a mountain city stands there ([page 13](13-events-and-raids.md#trading-places)); hordes never enter it |
| Great Mountain Mine | 2 | No | A mountain hex while a great mountain mine stands there ([page 13](13-events-and-raids.md#trading-places)); hordes never enter it |
| Ocean | impassable | No | Edge belt of an inactive side |
| Dark forest | 3 | No | Edge belt, North spawn |
| Ice | 3 | No | Edge belt, North spawn |
| Steppe | 1 | No | Edge belt, East spawn |
| Hallowed Lands | 2 | No | Edge belt, South and West spawn; also in the South's and West's enemy lands |

Past the edge belt lie the **enemy lands**, with terrain of their own: frozen
bog, barrow fields, salt flats, kurgan ridges, vineyard terraces, olive
groves, mill meadows, abbey orchards, and the impassable rifts between fronts
([page 18](18-enemy-lands.md#terrain)).

**In battle** each terrain counts as open ground, woods, hills or wetland,
and mountains and waters beside a hex count too. They change each family's
strength there ([page 6](06-battles.md#terrain)).

**Choke point:** any passable hex with at least 3 impassable neighbours
(mountain, lake, ocean). It matters in field battles ([page 8](08-armies-and-field.md#field-setups)).

### Where lakes lie

Lakes are rare on a new map, and lie where real lakes gather, never on the
starting ring or in the edge belt, and never touching one another:
- **Basin lakes.** A closed hollow in wet lowland (plains, forest or swamp
  lower than every hex around it) fills with water up to where it would
  spill over: 1 to 3 hexes. The deepest and wettest hollows fill first: one
  on a map for one or two players, two on the bigger maps for four.
- **Mountain tarns.** On about half of maps, a hill ringed by at least three
  mountains, a bowl the ice carved, holds a small lake of one hex.

Rivers end where they reach a lake, and never run along its shore.

## How travel time is worked out

Everything that moves takes the cheapest road by total move cost: armies,
caravans, scouts, settlers, heroes and hordes. Time in game hours is:

```
time = Σ (move cost of each hex entered) / speed
```

where speed is hexes per hour on plains.

- **An army** moves at its slowest *walking* unit. Units riding in wagons
  don't count ([page 5](05-units-and-training.md#wagons-and-transports)).
- **Forged speed.** A Blacksmith's "Better harness" raises a unit's speed
  ([page 11](11-research-faith-smithing.md#the-blacksmith)).
- **Pathfinders** in an army take 5% each off the extra cost of harsh terrain
  (whatever is above cost 1), at most 50%.
- **Hungry armies** march at 75% speed ([page 8](08-armies-and-field.md#attrition)).
- **Caravans** move at 5 hexes an hour, faster with `caravanSpeed` bonuses.
- **Heroes and generals** travel at 6 hexes an hour on their own.
- **Walls** along edges can't be crossed, except through a gatehouse; hordes
  tear them down ([page 7](07-walls-and-sieges.md#walls-along-the-edges)).

## Roads

A village builds roads between two neighbouring hexes within **4 hexes** of
it, or in the zone of influence of a fort it built
([page 17](17-forts.md#the-keeps-zone-of-influence)). Each road has three levels, each paid from the village and built over
time. Moving along a road costs the road's **factor** times the terrain's
move cost:

| Level | Look | Factor | Outpost bonus | Cost (w/s/g/i) | Build time |
|---|---|---|---|---|---|
| 1 | Dirt track with wheel ruts | ×0.5 | +50% | 150 / 250 / 50 / 0 | 30 min |
| 2 | Stone road (gravel) | ×0.35 | +100% | 200 / 350 / 75 / 25 | 45 min |
| 3 | Paved road between kerbs | ×0.25 | +200% | 300 / 500 / 100 / 75 | 60 min |

Build times are game time and shrink with world speed.

- **While being improved.** A road keeps its old level until the work is done.
- **Who uses roads.** Players and the human hordes (East, South, West) use
  them alike. The **Monsters of the North keep off roads.**
- **Fire damages roads** ([below](#damaged-roads)).
- **Outpost bonus.** An outpost joined to its village by road gathers more.
  The game takes the route with the fewest road steps between the two (of
  those, the best built), and adds the *average* level bonus of its steps to
  the outpost's yield. Three steps of paved road add +200% (the outpost gathers three times as much); a dirt track and two paved steps add (50 + 200 + 200) ÷ 3 = +150%.
  A step through a mountain pass counts **twice** ([below](#mountain-passes)).

### Mountain passes

- **Cost.** A road may be cut into a mountain hex. Each level of such a
  road costs **3×** as much and takes **3×** as long to build.
- **Crossing.** Along the road, the mountain costs 8 × the road's factor to
  enter: 4 on a dirt track, 2 on a paved road.
- **Off the road** the mountain stays impassable. No army can stop on a
  pass, and hordes keep off them.
- **On the map** passes are drawn as switchbacks climbing over the mountain.
- **Outposts.** A step of an outpost's road into or out of a mountain hex
  adds **twice** its level's bonus: +100% for a dirt track, +200% for a
  gravel road, +400% for a paved one. A mountain outpost joined to its
  village by a single paved pass gathers five times as much.

## Rivers and bridges

- **On a new map** rivers rise in the hills and mountains and run downhill to
  a lake, off the map or into a bigger river. The land the players build on
  (inside the edge belt) always has at least **19 river edges**: where it
  has fewer, more rivers rise there.
- **Rivers run along hex *edges*.** Caravans, scouts on errands, settlers,
  heroes and generals cross one only where a bridge stands. Armies, hordes
  and the enemy's war bands without a bridge throw a temporary one across,
  which takes hours ([below](#getting-across)).
- **Building one.** A village builds a bridge over a river edge within 4 hexes
  of it. Cost: 800 wood, 600 stone, 100 grain, 150 iron; it takes 2 game hours.
- **Defending one.** A horde that crossed a river into the hex it fights in
  strikes at **80%** there, at walls or in the field. Off a temporary bridge
  it is weaker still ([below](#getting-across)).
- **Water buildings.** A village beside a lake, or with a river on one of its
  six edges, may build the Fisherman's Hut and the Water Wheel
  ([page 3](03-villages-and-buildings.md#terrain-buildings)).

### River boats

A **shipyard** event ([page 13](13-events-and-raids.md#shipyards-and-river-boats))
builds a boat on a river.

- **Faster lanes.** Once it is done, armies, caravans and scouts stepping
  between two hexes beside that river move **3×** as fast, for the rest of the
  run. This covers every river edge joined to the one it was built on.
- **Lakes.** A lake the river reaches is sailed too: its hexes cost 1 to
  enter before the lane's ×3, and its shores and the rivers flowing into it
  join the lane. No army can stop on a lake.
- **The water god's blessing** doubles river travel: every step between two
  hexes on a river's banks goes **2×** as fast, and a boat's lanes **6×**
  ([page 13](13-events-and-raids.md#blessings-of-the-gods)).
- **Not in winter.** While the lakes are frozen no boat sails across one,
  nor on to the rivers beyond it: a boat keeps to its own river
  ([below](#frozen-lakes)).

## Getting across

Where no bridge or road gets them across, armies and hordes make their own
way, slowly. Each crossing is weighed against going round, and taken only
when it is quicker. Caravans, settlers, heroes and generals always go round.

| Obstacle | Who | Time on the road | Weaker once across |
|---|---|---|---|
| A river with no bridge | Armies, hordes, war bands | **4 game hours** to throw a temporary bridge across | **−20%** attack and defense for **1 game hour** |
| A lake (not frozen) | Armies, hordes | **6 game hours** for each lake hex, swimming | **−50%** attack and defense for **1 game hour** after climbing out |
| The enemy's walls | Armies with fighters | The wall's hours to break ([page 7](07-walls-and-sieges.md#walls-along-the-edges)) | A siege if anyone stands behind it ([page 18](18-enemy-lands.md#storming-their-walls)) |

- **Nothing is left behind.** A temporary bridge is gone once they are
  across; the next to come builds its own.
- **Weaker in any battle.** Whatever battle they fight while the hour lasts
  (an army storming a camp or the enemy's walls, a war band falling on it;
  a horde at a village, a fort, the Holy City or an army holding a hex),
  they fight that much weaker. A wall on a river's bank is stormed straight
  off the temporary bridge: −20%.
- **Ice is no swim.** Walking a frozen lake ([below](#frozen-lakes)) only
  slows the march: no weakness after it. A lake sailed by boat is no swim
  either.
- **The players' walls** still stop every players' army (a gatehouse lets
  them through); hordes tear them down
  ([page 7](07-walls-and-sieges.md#walls-along-the-edges)).
- **Lakes no longer shut hordes out.** A village or the Holy City ringed
  with lakes is reached all the same, only slower, and the horde climbs
  ashore at −50%.

## Frozen lakes

In winter ([page 1](01-world-and-run.md#seasons)) every lake freezes, and
the map shows it: pale ice with a white rim at the shore, and cracks.

- **Walking the ice.** An army sent with **Cross frozen lakes (winter)**
  ticked (off by default, on the send-troops sheet and on the army's sheet
  for its next move) may march over frozen lakes: each lake hex costs **1.5**
  to enter, with no road on the ice. With it off, armies treat the lakes as
  at any other time (round them, or swimming:
  [above](#getting-across)). It only takes the ice when it gets where it is going
  before the thaw; otherwise it goes round. No army can stop on a lake.
- **Falling through.** Every lake hex a body of troops enters is a risk:
  **1%** for each unit in it that the ice gives way and **all of them**
  drown (at most 100%). An army of 30 crossing two lake hexes has a 30%
  chance at each. The army is lost as a starved one is: its hero is carried
  home wounded, its general dies.
- **Hordes** may cross the ice too, and weigh it. They cross in **parties of
  at most 10**, one after another, each waiting for the one before to be
  across, so a horde of 40 crosses as four parties of 10 (10% each per lake
  hex), and the horde goes on once the last is across. Planning its road, a
  horde counts each lake hex as its move cost plus **30 × a party's chance**
  of drowning there, so a short way over the ice beats a long way round and a
  long way over it doesn't. It only takes the ice when its last party is
  across before the thaw. Parties that fall through are gone; the rest go
  on. Every player hears of it.
- **Numbers** are in `data/seasons.json` (`ice`).

## Fog of war

- **What you see.** Hexes come into view around villages, outposts, armies
  and scouts.
- **What stays.** Terrain, once seen, stays known. Enemies are only shown
  while something of yours can see them.
- **The enemy lands** have their own fog, band by band
  ([page 18](18-enemy-lands.md#fog-and-sight)).

## Terraforming

A village can reshape the land within **2 hexes** of it, or anywhere in
the zone of influence of a fort it built
([page 17](17-forts.md#the-keeps-zone-of-influence)): clear or plant
forest, drain a swamp, level hills, burn a forest, make a lake or a
wetland, or extend a river.

- **Your village's reach.** Select one of your villages on the map: a
  faint line rings the hexes where it builds roads and walls (4 hexes, and
  its forts' zones), a dashed one those where it reshapes the land.
- **Where.** On a hex with no village, outpost, fort, camp or site, and no
  other work under way there. A river is the exception: it runs along a
  hex's edge, so it can be dug whatever stands on the hex, a village's own
  hex included.
- **Cost.** The work is paid at once, mostly in grain to feed the workers, and
  is done after its game hours.

| Work | Changes | Cost (grain) | Time | Brings home |
|---|---|---|---|---|
| Clear the forest | Forest → plains, wooded hills → hills | 400 | 8 h | 900 wood |
| Plant trees | Plains → forest, hills → wooded hills | 500 | 16 h | — |
| Drain the swamp | Swamp → plains | 600 | 16 h | — |
| Level the hills | Hills → plains | 700 | 24 h | 900 stone |
| Burn the forest | Forest → plains, wooded hills → hills | 100 | 6 h | — (the timber is lost) |
| Make a lake | Plains or swamp → lake | 800 (+300 wood, 300 stone) | 24 h | — |
| Make a wetland | Plains → swamp | 500 | 12 h | — |
| Extend a river | A river along the hex's edge toward a neighbour | 800 (+200 wood, 400 stone) | 24 h | — |

**Lakes and rivers change the map for good.**
- **A lake** is impassable, like any lake: a wall for caravans and
  settlers, a slow swim for armies and hordes, a fishing ground, and water for the battles beside it
  ([page 6](06-battles.md#terrain)).
- **A river** is dug along the edge between the hex and a neighbour you
  choose. It must run on from a river already there (the new edge meets an
  existing river edge corner to corner) or from a lake (a lake touches the
  new edge at one of its corners). Both hexes must be land (plains,
  forest, hills, wooded hills or swamp), except that one of them may be a
  **mountain**: a river can run along a mountain's edge, as long as the
  hex on its other bank is open land. Only armies and hordes cross it
  without a bridge, on one they throw across
  ([above](#getting-across)).
- **A river across a road** comes with a bridge. When a road (built or
  being built) runs along the edge, the river costs a bridge's price on
  top: 800 wood, 600 stone, 100 grain and 150 iron, for 1,000 wood, 1,000
  stone, 900 grain and 150 iron in all. When the river is done, the bridge
  stands over it and the road carries on. No new road can be started along
  an edge while a river is being dug there without one.
- **Lakes grow from water.** A lake is made only where a river runs (along
  one of the hex's edges, or at a river's end, a corner of one of its
  edges) or beside a lake.
- **A lake drowns roads.** When a lake is made, every road into its hex is
  gone, built or still being built. No road can be started into a hex
  while it is being flooded.
- **And takes in the rivers.** The rivers along the new lake's edges run
  into it, and any bridge over them (standing or being built) goes with
  them. A river boat whose river edge was drowned sails on from its banks,
  the lake with them.
- **No village is cut off.** Neither a lake nor a river may be made where
  it would cut any village off from the Holy City.
- **Those already on the road** plan their way again when the work is
  done: armies, caravans, settlers and hordes whose road runs into the new
  lake, or into a hex beside a river just dug without a bridge, find a new
  way from where they are (round it, over a bridge, or for armies and
  hordes across it), as round a fire that never goes
  out ([below](#fire)).

## Fire

Burning a forest is a weapon as well as a way to clear land.

- **Where it can be set.** On forest or wooded hills only, and never where an
  army stands. It can be set on a hex where a bandit camp or lair stands, to
  burn it out (no other work can be done there).
- **Nothing enters while it burns.** For its 6 game hours, no army, caravan,
  scout or horde can enter the hex. Those already on a road into it plan
  their way again from where they are: round it, or wait at its edge until it
  is out, whichever gets them there sooner.
- **It spreads.** One game hour after a hex catches, each neighbouring forest
  or wooded-hills hex catches too with a **20% chance**. It spreads at most
  **2 hexes** from where it was set.
- **What stops it.** Villages never burn, and a hex where an army stands
  stops the fire.
- **What burns.** On every hex the fire reaches:
  - **Outposts** are burnt to ruins, whoever owns them.
  - **Forts** are destroyed, with their grain.
  - **Bandit camps and lairs** are destroyed, but not everyone in them dies:
    50–100% of the camp's troops (a seeded share) flee at once as a small
    horde of its front, marching from where it stood on the nearest player
    village. That front's hatred rises by **+0.2** ([page 9](09-hordes-and-threats.md#hatred)).
  - **Event camps** (captives, cultists) are destroyed outright.
  - **Any other terraforming work** under way there is lost.
  - **Roads** into the hex are damaged ([below](#damaged-roads)).
  - **The terrain** becomes plains (or hills), and the timber is lost.
- **What doesn't burn.** Ruins, ancient sites, shipyards and the mountain
  city (none of those stand on forest).
- **Who is told.** Owners of a burnt outpost or fort get a push at once. The
  player who set the fire is told when it burns out.
- **The forest's wrath.** When the fire a player set burns out, there is a
  **5% chance** the Leshen rises from the ashes
  ([page 13](13-events-and-raids.md#the-leshen-the-wrath-of-nature)). Only
  the hex the fire was set on rolls, not those it spread to.

### Damaged roads

Every standing road into a hex the fire reaches is **damaged** (a road still
being built is spared). On the map it is scorched black in patches.

- **Half as good.** A damaged road saves only **50%** of the time it would:
  a road of factor f costs 1 − (1 − f) × 0.5 of the terrain. A dirt track
  (×0.5) becomes ×0.75, a stone road (×0.35) ×0.675, a paved road (×0.25)
  ×0.625. Its outpost bonus is halved too.
- **Repairing.** A village in range repairs it with the road's button, for
  **50%** of its level's cost and build time (a mountain pass's ×3
  included). Example: a damaged stone road costs 100 / 175 / 38 / 13 and
  22.5 game minutes.
- **No improving before.** A damaged road can't be improved until it is
  repaired. One being improved when the fire reaches it is finished, still
  damaged.
- **Fire during a repair** undoes the work: the road is damaged again and
  what was paid is lost.
