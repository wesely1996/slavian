# 18. The enemy lands

Past the map's edge lie the enemy's own lands. They are being built in
phases (the plan is [`docs/enemy-lands.md`](../enemy-lands.md)). The land,
its rivers and the enemy's settlements are there: armies can march in and
look around. Raids still work as before
([page 13](13-events-and-raids.md#raids-beyond-the-edge)).

A world made with **front maps** (an experiment) has none of this: no
enemy lands beyond the edge, and expeditions go into a map of the front made
for each of them ([page 19](19-front-maps.md)).

## Where they lie

- **Beyond the edge belt.** The enemy lands start on the first ring past the
  map's radius ([page 1](01-world-and-run.md)) and run **10 rings** further
  out.
- **Only behind active fronts.** Each active front owns the wedge on its side
  of the map, the same wedge its edge belt faces. Inactive sides have no enemy
  lands: the ocean stays the map's edge there.
- **Rifts between fronts.** Where two fronts' lands meet, a line of **Rift**
  hexes (impassable) keeps them apart. To go from one front's lands to
  another's, an army comes back through the heartland.
- **Made from the world's seed.** Every world has them, including worlds and
  solo saves started before they existed, and they are the same each time.

## The four bands

Each front's lands are four bands deep, counted outward from the edge:

| Band | Name | Rings |
|---|---|---|
| 1 | The March | 3 |
| 2 | The Forts | 2 |
| 3 | The Heartland | 3 |
| 4 | The Seat | 2 |

Each front's settlements stand in these bands ([below](#settlements)).

## Terrain

Each front paints its lands from its own terrains. None of them can be
settled or built on, and no road runs into them.

| Front | Terrain | Move cost | In battle |
|---|---|---|---|
| North | Dark forest | 3 | Woods |
| North | Frozen Bog | 3 | Wetland |
| North | Barrow Field | 2 | Hills |
| North | Ice | 3 | Open ground |
| East | Steppe | 1 | Open ground |
| East | Salt Flats | 1 | Open ground |
| East | Kurgan Ridges | 2 | Hills |
| South | Olive Groves | 2 | Woods |
| South | Vineyard Terraces | 2 | Hills |
| South | Hallowed Lands | 2 | Open ground |
| West | Mill Meadows | 1 | Open ground |
| West | Abbey Orchards | 2 | Woods |
| West | Hallowed Lands | 2 | Open ground |
| All | Rift | impassable | |

- **The North grows colder inward.** Each band past the first shifts the
  North towards bog, barrows and ice, so its deepest band is mostly ice.
- **Move costs and battle ground** work as on any other terrain
  ([page 2](02-map-and-movement.md#terrain), [page 6](06-battles.md#terrain)).

## Fog and sight

- **The first band is seen** from the start.
- **Deeper bands lie in fog.** The map draws them as grey haze, and they
  can't be picked as a target.
- **An army that reaches a hex** in a band sees the **next band** of that
  front, for the whole world, from then on.
  - Reaching band 1 reveals band 2, band 2 reveals band 3, and so on.
  - Each front's sight is kept apart.

## Marching there

- **Armies can march in** with the *hold* order, like to any hex
  ([page 8](08-armies-and-field.md)). They pay grain as anywhere away from
  home. No fort can be built there.
- **Through their walls.** An army with fighters plans its road through the
  enemy's walls when that is quicker than going round, breaking or storming
  them on the way ([below](#storming-their-walls)). An army of scouts only
  goes round.
- **Over rivers and lakes.** Off the fords and bridges, it throws its own
  temporary bridge or swims
  ([page 2](02-map-and-movement.md#getting-across)).
- **Hordes keep to the heartland.** They still set out from the edge belt,
  as before ([page 9](09-hordes-and-threats.md)).

## Rivers

- **Two rivers a front.** Each runs along hex edges from the deepest band
  towards the heartland, ending at the band nearest it, a rift or an earlier
  river.
- **Fords.** Every 5th edge of a river can be crossed, as can every bridge the
  enemy builds. Elsewhere a river is crossed as in the heartland: armies
  throw a temporary bridge, others go round
  ([page 2](02-map-and-movement.md#getting-across)). Players can't build
  lasting bridges here.

## Settlements

Each active front founds settlements in its lands over the run, the
**deepest band first**, creeping towards the heartland.

- **When.** One per front when the run starts, then one more every **2 game
  days**.
- **Where.** A hex of the band whose turn it is, open land inside the lands
  (not on their outer rim), at least **3 hexes** from any other settlement.
- **Kinds, in order.** The settlements show their front's names:

| Kind | Band | How many | Walls up to | Moat | East | South | West |
|---|---|---|---|---|---|---|---|
| Seat | 4 | 1 | Stone wall | yes | Khan's Ordu | Grand Preceptory | Templar Keep |
| Town | 3 | 3 | Stone wall | yes | Steppe town | Vineyard town | Abbey town |
| Border fort | 2 | 3 | Timber-and-stone wall | yes | Border yurt-fort | Order castle | Commandery |
| War camp | 1 | 4 | Palisade | no | Nomad war camp | Crusader camp | Pilgrim war camp |

- **The North** founds only **monster lairs**: 3 in band 4, 3 in band 3, 2 in
  band 2 and 2 in band 1. Lairs build nothing.
- **Growth.** A settlement starts at **level 1** and grows a level every **24
  game hours**, up to **level 10**. Its walls rise no higher than tier
  1 + (level − 1) / 3, rounded down: a palisade until level 4, timber and
  stone until level 7, stone from level 7. Its level will also set the
  strength of its garrison.
- **Fog.** A settlement shows on the map once its band is seen
  ([above](#fog-and-sight)), with its level on a badge in its front's colour.
  Tap its hex for what it is and builds.

### What they build

Every **6 game hours** each settlement that builds does one work, in this
order:

1. **Palisades** on each of its hex's edges (not across a river).
2. **Its road**, one edge at a time, to the nearest older settlement of its
   front (the seat has none). The road goes round walls, and bridges a river
   in its way first. Where the road meets a settlement's wall, that wall
   becomes a **gatehouse**.
3. **A moat** (seat, towns and border forts): river edges round its ring of
   neighbours, one at a time, already bridged where its road runs.
4. **Raising its walls** a tier at a time, the lowest first, as high as its
   level and kind allow.

The enemy's works stand at once. Its roads speed anyone who uses them, and
its bridges carry anyone across. **Its gatehouses don't open for players.**
Its walls stop caravans, scouts, settlers and heroes like any wall
([page 7](07-walls-and-sieges.md#walls-along-the-edges)); an army with
fighters breaks through ([below](#storming-their-walls)). On the map the enemy's walls are outlined
in their front's colour.

## Enemy forces

The enemy guards its lands. Its settlements keep garrisons and scouts, and
send out war bands.

- **Garrisons.** A settlement's garrison is its front's troops:
  10 × (1 + 0.3 × (level − 1)) men, times its kind's factor (seat ×2.5,
  town ×1.6, border fort ×1.4, war camp ×1, monster lair ×1.3), times the
  difficulty title's enemy lands' troops (×1 for a Baron up to ×2 for a
  Duke, [page 1](01-world-and-run.md#difficulty-the-five-titles)). Sallies
  and patrols are shares of it, so they grow alike.
- **Scouts.** A settlement keeps 1 scout, +1 every 3 levels. A sally has 1,
  a patrol 3.

### Champions

A settlement may have a **hero** or a **general** of its front stationed in
it, drawn when the run begins:

| Kind | Hero | General |
|---|---|---|
| Seat | always | never |
| Town | 35% | 45% |
| Border fort | 15% | 50% |
| War camp | never | 30% |
| Monster lair | 20% | never |

- **Names.** A hero bears one of its front's leaders' names. A general
  bears one with a title: *Pack-Leader* (North), *Bey* (East), *Commander*
  (South), *Marshal* (West).
- **What they do.** The garrison fights with them when an army storms the
  settlement's walls ([below](#storming-their-walls)): **+20%** attack and
  defense with a hero, **+10%** with a general.
- **Slain** when the army wins, for good.
- **A hero's Ember.** A slain hero leaves a **Svarog's Ember** to the
  army's owner **half** the time.
- **Blessed gear.** Late in the run an enemy hero may carry one of the
  gods' [blessed items](10-heroes-generals-clans.md#blessed-gear) (never a
  general). From game day **20** each hero has a **25%** chance, **+3%**
  for each day after, at most **80%**, drawn by the world's seed for that
  day. Its garrison then fights **+15%** attack and defense more. Slain, the
  hero leaves the item to the hero leading the army, if it lacks it;
  otherwise it goes to the Holy City's armory
  ([page 4](04-economy-and-logistics.md#gear-by-caravan)) for any player to
  fetch.
- **On the map,** the settlement's sheet names its champion, and the
  blessed item it carries.

### Being spotted

Every game hour the scouts of each settlement and war band within **3
hexes** of a player's army in their front's lands look for it (an army on a
raid beyond the edge isn't there to see).

- **Each scout** spots the army with a **15%** chance.
- **Your scouts cancel theirs, one for one.** An army with as many scouts as
  the most-scouted watcher near it is never spotted.
- **An army already hunted** isn't looked for again until its hunters are
  done.

### Sallies and patrols

A spotted army draws, and its owner hears of it:

- **A sally:** 60% of the garrison of the nearest settlement within **8
  hexes** that hasn't sallied in the last **12 game hours**.
- **Every patrol** of the front within 8 hexes.

They march at **3 hexes an hour** (the players' walls stop them, their own
don't) to where the army was spotted.

- **Caught.** If the army is within 1 hex when they arrive, they fight it
  where it stands: a battle like a raid's ([page 13](13-events-and-raids.md#raids-beyond-the-edge)),
  the army against the band. The army stays on its hex (or falls); what's
  left of the band goes home. A side that breaks is run down as it flees
  ([page 6](06-battles.md#the-rout)): a broken army flees to its owner's
  nearest village, a broken band to its front's nearest standing settlement
  (else another front's).
- **Chase.** An army that moved off is followed up to **3 hexes** further,
  while it is still in the enemy lands. Otherwise the band goes home.
- **Patrols.** Each front keeps up to **2 patrols** marching between its
  settlements, 35% of a garrison each, resting **6 game hours** at each. One more sets out every **8 game
  hours** once a front has two settlements.
- **On the map,** war bands show as pennants in their front's colour with
  their strength, a hunting band's road dotted red. Those deeper than the
  bands you've seen aren't shown, unless they hunt your army.

## Storming their walls

Any army's road with fighters in it may run through the enemy's walls: an
army sent to a hex there, or a raid
([page 13](13-events-and-raids.md#raids-beyond-the-edge)). Battering rams
are no need, only a help.

- **Through or round.** Like a horde at the players' walls, the army weighs
  the hours it takes to break the walls (their tier's, ×1.5 for a gatehouse,
  [page 7](07-walls-and-sieges.md#walls-along-the-edges)) against going
  round, and takes the quicker.
- **Nobody behind them.** It breaks them down as it comes up to them, and
  they are gone.
- **A siege.** With the settlement there (not sacked) or a war band on that
  hex, the army fights them at the walls:
  - the settlement's whole garrison, its champion, and the war bands there;
  - they fight **Defensive** with the home bonus, and the walls give them
    **+3%** defense per level of the wall line the tier makes (levels 3, 6
    and 10: **+9%**, **+18%**, **+30%**), a wall on each bank adding up;
  - battering rams take a quarter of those walls off each, as at a
    stronghold;
  - if the 12 rounds pass with neither side broken, the walls fall and a
    field battle follows with those left
    ([page 7](07-walls-and-sieges.md#when-their-walls-fall)).
- **Won.** Each wall loses **1 tier** (at tier 1, it is gone). The war bands
  there are gone. The settlement is **sacked**: no garrison and no sallies
  for **24 game hours**. Its champion is slain. The front's hatred rises
  as for any battle won, and the army marches on.
- **Broken once the walls fell.** The defenders are run down as they flee
  ([page 6](06-battles.md#the-rout)). Those left join the garrison of their
  front's nearest standing settlement (else another front's), and fight
  with it there. A settlement sacked loses them with its garrison.
- **Lost.** The war bands there keep what is left of them. A raid comes
  home with what it carries. An army on the march stops on the hex before
  the walls and holds there with what is left of it (if nothing is, it
  heads home). An army that broke after the walls fell is run down and
  flees to its owner's nearest village instead.
- **Off a temporary bridge or out of a lake,** it storms weaker
  ([page 2](02-map-and-movement.md#getting-across)): a wall on the bank
  of a river it bridged is stormed at −20%.
- **The report** lists a raid's siege with the campaign's battles; an
  army's siege is a battle report of its own.
