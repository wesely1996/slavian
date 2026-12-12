# Enemy lands: what is still to come

The enemy lands are partly built: the four bands, their terrain, fog and
rivers, the settlements each front founds and grows, its war bands and
scouts, and raids marching a road through them. What plays today is in
[docs/mechanics/18-enemy-lands.md](mechanics/18-enemy-lands.md). This page
keeps the plan for the rest: a plan, not settled design. Once a part plays
it moves into the mechanics docs and out of here.

## 1. What stands there

| Place | Band | Role | Reuses |
|---|---|---|---|
| **War camp** | 1 | A garrison and a little loot; scouts' first sight of the front | bandit camp / lair |
| **Watch post** | 1 | Sees our armies coming: hordes and towns are warned | watchtower rule |
| **Border fort** | 2 | Walls, towers and a strong garrison across the way in; a zone of control | fort (rings, towers, siege) |
| **Town** | 3 | Stores, a garrison that regrows, walls; feeds the front's waves | fort (rings, towers, siege) |
| **Muster ground** | 3 | Where the next horde gathers, visibly, unit by unit | gathering horde, strike |
| **Road** | 1–4 | Hordes and enemy reinforcements move along them faster | our roads |
| **Shrine / forge** | 4 | The front's rare finds (Embers, gear, lore) | North raid finds |
| **Capital** | 4 | The stronghold; sacking it is the deepest blow | raid stronghold |
| **Monster lair** (North) | 1–4 | Every place in the North: more and stronger the deeper | lair |

- **Enemy settlements** stand already (`enemy_settlements`: front, kind,
  hex, band, level); still to come are their stores, garrisons kept between
  fights, and the statuses `besieged`, `sacked` and `rebuilding`.
- **Power.** Garrisons are built like a wave of the front (`composeWave`),
  scaled the way hordes and camps already are (PR5 power scaling):
  - by **the group's power** (army and economy), so a place is a fight
    whatever stage the run is at;
  - by **difficulty** (`difficulty.json` presets), so Baron stays forgiving
    and the hardest presets punish;
  - by **band** (each band clearly harder than the last; the seat far
    beyond: about what a full Ritual Night host is);
  - by the front's **hatred** and its **gods' blessings** (§4).

## 2. Playing there

- **Getting there.** Armies, scouts and expeditions can target any hex in the
  enemy lands. Enemy terrain and zone of control (around towns, like our forts)
  slow them.
- **Supply.**
  - There is no friendly granary beyond the edge: an army lives on what it
    carries.
  - Forts can't be built there, and captured places can't be held.
  - Foraging enemy stores is the other way to eat, and it raises hatred.
- **Scouting.** Enemy lands start in fog.
  - Scouts reveal them band by band, and watch posts may catch them.
  - A scouted town shows its garrison and walls, as a horde report does.
- **Battles.**
  - Field battles use the hex's own terrain, so no field is rolled any more.
  - Camps are fought like camps. Towns and the capital are besieged ring by
    ring, like our forts (PR B), with the front's engines defending.
- **Sacking.** Taking a place brings its stores and a mark on the front:
  - **A war camp:** loot, and sight of band 2.
  - **A border fort:** loot, and the way into band 3 open while it is down.
  - **A town:** loot, and the front's waves are **10% smaller** while it lies
    in ruins (stacking, at most −30%).
  - **A muster ground:** the gathering horde loses what stood there, as a
    strike does today, but on the map.
  - **The seat:** **no horde of that front sets out for 1 game day**: its
    raids stop. It should be **very, very hard** (the strongest host in the
    game behind the strongest walls, after crossing three bands) and **very,
    very rewarding**: the greatest loot of the run, Embers, rare gear and
    lore, an achievement.
- **Rewards fit the risk.** What a sack brings is scaled to:
  - **the place's power** (band, group power, difficulty, hatred): the
    harder it was, the more it gives;
  - **what the expedition spent**: the troops lost and the grain eaten on
    the way. A costly victory pays for itself and more; a cheap raid on a
    weak camp pays little. Loot keeps the 0.23 depth and hatred factors.
- **Repair.** A sacked camp, fort, town or lair **rebuilds after 12 game
  hours** (the seat too), at full strength.
- **Retaliation.** Each battle a raid wins may call down a **retaliation horde**
  aimed at the village that struck, setting out with the next horde, 50% to
  150% as strong as the raid by the front's hatred
  ([mechanics](mechanics/09-hordes-and-threats.md#retaliation-hordes)).
- **No holding ground.** Nothing beyond the edge can be kept: no villages,
  no forts, no captured camps turned into forts. An army that
  lingers there after its fight (more than 2 game hours on enemy ground
  without striking a place) draws the front's **guardian**: a god's wrath or
  a huge monster that **drives the army home** (it is teleported back to its
  village, losing a share of its men if it stands to fight). Expeditions
  strike and leave.
- **Hatred hardens the land.** A front's hatred raises the garrisons **and
  the walls** of its camps, forts, towns, lairs and seat, as it raises its
  hordes.
- **Striking the seat** adds a **lasting +3% hatred** to that front, win or
  lose: the attack alone is remembered.

## 3. The hordes, made visible

- **Muster.** A wave no longer appears on the edge. It gathers at a muster
  ground over its countdown, visibly (the gathering share that `strike` uses
  today), then marches out along the front's roads.
- **Why it matters.**
  - Players can see where the next horde will come from, cut its road (a fort
    on it), or hit it while it gathers.
  - Towns sacked along its road slow it or shrink it.
- **Wave strength** gains one more input: the front's standing towns (those
  not sacked). Group power, difficulty and bridge stages still apply.
- **Several at once.** A front may have several hordes out at the same time
  (as the bridge-stage hordes already are): its muster grounds each gather
  their own.

## 4. The enemy's gods

The enemy has gods too, and they answer as ours do (§ "Blessings of the
gods" on page 13 of the mechanics docs).

- **Earned by the enemy's anger and our deeds:**
  - **hatred:** each time a front's hatred passes a threshold (e.g. 200%,
    400%);
  - **the bridge:** each stage the group raises draws a blessing for every
    active front (Nav fights the bridge);
  - **events:** a burned forest's Leshen felled, the Avatar of Černobog
    risen, a seat sacked, a river god's or forge god's blessing won by the
    players.
- **What a blessing gives:** a lasting bonus for that front, such as:
  - stronger garrisons in a band;
  - faster repair of sacked places;
  - a new unit in its hordes;
  - walls of its forts and towns made tougher.

  Each front has its own gods and blessings: the Order's saints, the
  nomads' sky-father, the North's Černobog and the old things under the
  ice.
- **Shown to the players:** each front's blessings sit on its panel, so the
  cost of provoking it is visible.
- **Events reuse the ground.**
  - The Avatar's cultists, the Leshen and mountain cities keep their own
    rules.
  - A front's capital becomes the natural stage for its endgame host on
    Ritual Night.

## 5. What changes for today's systems

| System | Change |
|---|---|
| Raids (`raids.json`) | **Replaced** by planned campaigns: before setting out, the player picks the target place (its band is the depth), the route through the bands and the places struck on the way. The Raid tab becomes a "Campaign" tab listing known enemy places by band, with the planner |
| Strike | Becomes an attack on a muster ground: same share-gathered rule, now with a march |
| Hatred | Unchanged in kind. Sacks, foraging and capital strikes add to it; regrowth speed reads it |
| Waves | Spawn at muster grounds; size reads standing towns |
| Map gen (`mapgen`) | Generates the outer bands, seams, enemy terrain and places, all seeded |
| Fog | Enemy lands start hidden; scouting reveals them band by band |
| Achievements | New ones for sacking each kind of place and each capital |
| Bridge quests | The "artifact" quest (raid the North to full depth) becomes "sack the Monster Lair". Every raised stage also blesses the enemy (§4) |

## 6. Phases

Each phase is one or two PRs, playable on its own, behind no flag.

1. **The land itself** (done): bands, seams, terrain, fog, rivers.
2. **Places** (begun). Done: settlements founded deepest band first, growing
   a level a game day, building walls, roads, moats and bridges; garrisons
   by level that sally, patrols, scouts; raids marching a road through the
   bands. Still to do:
   - watch posts, border forts and the capital as places on the map;
   - scouting reports on a settlement; sieges that reuse fort rules;
     sacking with risk-scaled loot; 12-hour repair.
3. **Muster grounds.** Waves gather and set out from them; strike becomes a
   march; towns standing feed wave size.
4. **Consequences.**
   - Wave reductions for sacked towns; the seat's day without raids.
   - Retaliation hordes at the village that struck; achievements.
   - Planned campaigns (target, depth, route) replace the old raid; the
     Campaign tab replaces the Raid tab.
   - The guardian that drives lingering armies home; +3% lasting hatred
     for striking the seat.
5. **The enemy's gods** (§4): blessings from hatred, bridge stages and
   events, shown on each front's panel.
6. **Balance pass.** `runsim` gets bots that campaign. Hatred, regrowth and
   wave reductions are tuned so that pushing out pays, but sitting at home
   still works on Baron difficulty.

## 7. Settled

- **Four bands** (march, forts, heartland, seat); the North all monster
  lairs, more and stronger to the north.
- **The seat:** sacking it stops that front's hordes for 1 game day; very,
  very hard and very, very rewarding.
- **Repair:** any sacked place rebuilds in 12 game hours.
- **Scaling:** place power by group power and difficulty; rewards by the
  risk and by what the expedition spent.
- **Several hordes per front** may be out at once.
- **The enemy's gods** bless their fronts, from hatred, the bridge and
  events.
- **No holding ground:** a guardian (a god or a huge monster) drives armies
  that linger beyond the edge back home.
- **Retaliation:** one horde aimed at the village that struck, with the next horde.
- **Raids:** the old abstract raid is replaced by planned campaigns (target,
  depth and route chosen before setting out).
- **Hatred** also raises the defences of enemy places, not only hordes.
- **The seat:** attacking it adds a lasting +3% hatred, whatever the result.
- **Inactive fronts** stay empty: no enemy lands beyond them (the edge belt
  stays the map's edge there).
