# 19. Front maps (experiment)

A world can be made with **front maps** instead of the enemy lands drawn
beyond the edge ([page 18](18-enemy-lands.md)). It is an option when a
world is made (**Front maps (experiment)** on the new-world form), off
unless ticked. The numbers are in `data/enemy-lands.json` (`frontMap`).

In a world of front maps:

- **No enemy lands beyond the edge.** The rings of enemy lands, their
  settlements, war bands and patrols are not there; the map ends at the
  edge belt. The hordes still gather and march as always
  ([page 9](09-hordes-and-threats.md)).
- **Raids become expeditions.** An army goes into a front along a route
  picked on that front's map. The old raid (fields, then the stronghold) and
  the strike on a gathering horde are not offered
  ([page 13](13-events-and-raids.md#raids-beyond-the-edge)); a horde
  gathering is struck at its **muster ground** on the map instead.
- **Tapping the map just beyond the edge** on an active front's side opens
  that front's expedition from the village you are looking at.

## The map of a front

Each expedition gets a map of its front, made for it and dropped when it is
over. The same front, day and expedition number always give the same map;
the next expedition on that front gets a new one.

- **Lanes and rows.** The map is **3 to 5 lanes** across and a number of
  rows deep: **6**, one more every **7 game days** of the run, one more for
  every whole **100%** of the front's hatred, at most **12**.
- **Bands.** Row 0 is nearest our edge. The last row is **the Seat**. The
  rows before it are split between **the March**, **the Forts** and **the
  Heartland** in shares **3 : 2 : 3** (rounded, at least one row each).

| Rows | The March | The Forts | The Heartland | The Seat |
|---|---|---|---|---|
| 6 | 2 | 1 | 2 | 1 |
| 9 | 3 | 2 | 3 | 1 |
| 12 | 4 | 3 | 4 | 1 |

- **Roads.** **5** roads are laid from the first row to the seat, a row at
  a time, each step straight on or one lane to a side, never crossing a road
  laid before (they start from the lanes in a shuffled turn, so roads meet
  and part). A cell no road passes is **off the map**: nothing is there and
  nobody goes there.
- **Places.** Each cell on a road holds a place with a **55%** chance, else
  open land:

| Band | Place |
|---|---|
| The March | a **war camp**, or a **watch post** 30% of the time |
| The Forts | a **border fort** |
| The Heartland | a **town**, and exactly one **muster ground** |
| The Seat | the front's **seat**, alone in the middle lane |

  The North has **monster lairs** throughout instead (its muster ground and
  its seat, the *Great Lair*, too).
- **A way round.** In a row with two or more cells on roads, all of them
  places, one (never the muster ground) is left as open land.
- **The seat** has a **shrine** or a **forge**.
- **Towns in ruins.** A town an expedition sacked stays in ruins for a while
  ([below](#what-sacking-a-place-does)). While it does, the front's next
  maps show that many towns as ruins: nobody in them, nothing to fight.

## Places and their defenders

- **Level.** A place's level is **1**, +1 every **2 game days** of the run,
  +1 for each row deeper, at most **10**.
- **Garrison.** The front's troops, as many as a settlement of the enemy
  lands would keep ([page 18](18-enemy-lands.md#enemy-forces)): 10 × (1 +
  0.3 × (level − 1)) men, times the kind's factor, times the difficulty
  title's enemy lands' troops.

| Place | Garrison factor | Scouts | Walls (at most) |
|---|---|---|---|
| War camp | ×1 | 1 | tier 1 |
| Watch post | ×0.6 | 3 | tier 1 |
| Border fort | ×1.4 | 1 | tier 2 |
| Town | ×1.6 | 1 | tier 3 |
| Muster ground | the gathering horde | 2 | tier 1 |
| Seat | ×2.5 | 2 | tier 3 |
| Monster lair | ×1.3 | 1 | none |

- **Scouts** +1 every **3 levels**.
- **Walls** no higher than 1 + (level − 1) / 3 tiers, as in the enemy lands.
- **The muster ground** holds what has gathered of the front's next horde
  so far: the share a strike would meet
  ([page 13](13-events-and-raids.md#strikes-on-a-gathering-horde)). With
  no horde gathering, it stands empty.
- **Champions** as in the enemy lands
  ([page 18](18-enemy-lands.md#champions)); watch posts and muster grounds
  have none.

## Paths and patrols

- **Paths** are the roads' steps: each joins a cell to one in the next row,
  straight ahead or one lane to a side. An expedition goes along them only
  deeper, never back a row.
- **Each path** takes **2 to 4 game hours** (in half hours) at a pace of
  **1.5 hexes an hour**. A faster army takes less, a slower one more (its
  pace as on the map, [page 2](02-map-and-movement.md)).
- **Fords.** A path has a ford **20%** of the time: **1 game hour** more.
- **Gates.** A leg into a walled place takes its gate's breaking time more:
  the wall tier's break hours (2, 4, 7) × **1.5**, as for a gatehouse
  ([page 7](07-walls-and-sieges.md)). Not on the way back out: they are
  broken.
- **From the edge** into the first row: **2 game hours**.
- **Patrols.** **1 or 2** patrols wait on paths of the map, never two on
  one: **35%** of a garrison of that row each, with **3 scouts**.

## Fog

- **Seen at first:** the first row, and **one more row for every scout**
  in the army.
- **On the way:** the rows seen move in with the army: one past the deepest
  it reached, plus one for every scout. Every cell beside a place it stood on
  is seen too.
- **In fog** a cell shows only that it is there (and whether a road passes
  it); a path into fog has no hours, and its patrol (if any) isn't shown.

## An expedition

1. **Plan.** On the **Raid** tab of a village (or the orders of an army
   out in the field), pick the front. Its map shows as far as the scouts
   picked see. Tap a place in the first row, then each next place a road
   leads to (the places lit on the map); tap a place on the route to cut it
   back there. Each place shows
   its defenders, walls, champion and what sacking it does; the route shows
   the places to sack, the patrols on it, and its hours in and back out.
   **Press on past the route's end** (on unless unticked) lets it go on by
   itself when the route runs out ([below](#orders-on-the-way)).
2. **Send.** The army marches to the map's edge on that front's side
   nearest to it (a field army from where it stands), as a raid does. If
   the front's map changed since you looked at it (another expedition went,
   or a day passed), it is refused: look again.
3. **In.** From the edge it goes along its route, leg by leg:
   - **A patrol** on the path fights it first (none beyond a sacked border
     fort).
   - **Spotted?** Every game hour of the leg, places within **1 cell** of
     where it is going look for it: each of their scouts **15%**, the
     army's scouts cancelling theirs one for one, as in the enemy lands
     ([page 18](18-enemy-lands.md#being-spotted)). Spotted, the nearest
     place within **2 cells** that hasn't sallied yet sends **60%** of its
     garrison against it. Those who live go back.
   - **The place.** A place with defenders is stormed: a siege at its
     walls, its champion fighting with it
     ([page 18](18-enemy-lands.md#storming-their-walls)); the seat as a
     stronghold. An empty place (a muster ground with no horde, or one
     whose garrison all sallied and fell) is sacked without a fight. A
     ruin, or open land, is passed.
4. **Home.** A battle lost turns the army home from there, as does the
   route's end (unless it presses on). It goes back the way it came (no
   gates to break), out at the edge, then home with what it carries.

- **Loot and grain** are a raid's: resources for each enemy killed, more
  the deeper the band, the seat's stores if it falls, as much as the army
  can carry; battles won refill its grain
  ([page 13](13-events-and-raids.md#raids-beyond-the-edge)).
- **Hatred.** Every battle won makes the front hate you **+5%** more; the
  seat **+15%** more again.
- **Its own tab.** Each of your expeditions out from a village has a tab of
  its own on the village's **Troops**, next to the Raid tab, while it is out;
  its army's sheet shows the same. It shows the map (its route, how far it
  got, the places it sacked), how it goes, its battles and what it carries,
  and your orders to it.

## Orders on the way

While an expedition is under way (not yet turned home), its owner can:

- **Change its way on.** Tap the places ahead on its map: the places it has
  been and the one it is heading to stay, the rest of the route is yours to
  tap out again (before it reaches the edge, all of it), then **Take this
  way**.
- **Press on** past the route's end, or not. Pressing on, at the end of its
  route it goes on by itself, each time down the road to the place with the
  fewest defenders still there (open land, ruins and places it sacked count
  as none; then the one straight ahead; then the lower lane), until it
  reaches the seat or loses a battle. Not pressing on, it turns home there.
- **Turn back now.** Beyond the edge it turns home from the last place it
  reached, the way it came (the leg it was on is given up); before the edge
  it is called home like any army.

## What sacking a place does

Each of these can be turned off in the data (`effects`):

| Place | Sacked |
|---|---|
| War camp | Its maps show **1 row** more for the rest of the expedition |
| Watch post | Word comes to every player of the front's next horde: how many it is, and when it sets out |
| Border fort | Paths deeper than it are open for the rest of the expedition: no patrols, no gates to break |
| Town | In ruins for **12 game hours**: while it is, the front's hordes set out **10%** smaller for each town in ruins, at most **30%** |
| Muster ground | Those of the gathering horde killed there are gone from it |
| Seat | Its shrine (a Svarog's Ember and a lore scroll) or forge (hero gear and an Ember) is taken; no horde of the front sets out for **24 game hours**; every later horde of the front hates you **3%** more, for good |

- **The North's seat** sacked counts for the bridge quest's artifact, as the
  Monster Lair's does ([page 14](14-bridge-and-endgame.md)).
- **A slain hero** may leave a Svarog's Ember, as in the enemy lands.
- **Retaliation.** Each battle an expedition wins may call down a
  [retaliation horde](09-hordes-and-threats.md#retaliation-hordes), as a
  raid's does; sacking the seat always does.

## What a front remembers

Between expeditions a front keeps only: how many expeditions it has seen,
until when each sacked town lies in ruins, when its seat was last sacked,
and the hatred its hordes keep for good.
