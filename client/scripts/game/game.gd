extends Node
## What the client knows about the current world: the last state the server
## sent, plus the game data (buildings, terrain) it was built from.

signal world_changed
signal village_changed(village_id: int)
signal waves_changed
signal scouting_changed
signal battles_changed
signal raids_changed
signal caravans_changed
signal expeditions_changed
signal research_changed
signal heroes_changed
signal generals_changed
signal orders_changed
signal inbox_changed
signal chat_changed
signal armies_changed
signal forts_changed

## Chat messages the server sends at a time (api/app.ts).
const CHAT_PAGE := 50

var data: Dictionary = {}
var world: Dictionary = {}
var villages: Dictionary[int, Dictionary] = {}
var terrain: Dictionary[Vector2i, String] = {}
## The enemy lands beyond the edge (sim/enemyLands.ts): each hex's band (1..4).
## Those seen are in `terrain` too; the rest lie in fog.
var enemy_bands: Dictionary[Vector2i, int] = {}
## Waves not yet dispersed, oldest first (see server waveView).
var waves: Array = []
## Scout missions with their shared reports, newest first.
var scouting: Array = []
## Ongoing battles first, then the most recent finished ones.
var battles: Array = []
## Outposts burned by passing hordes, newest first.
var raids: Array = []
## Caravan trips on the road, then the latest finished ones.
var caravans: Array = []
## The Holy City vault (see server vaultView).
var vault: Dictionary = {}
# The Market's bounty board: every open bounty in the world.
var bounties: Array = []
## Settlers on the road to found villages, then the latest that ended.
var expeditions: Array = []
## Everyone's research: {accountId, tech, status, completesAt, ...}.
var research: Array = []
## The techs waiting behind the one under way, in order, each already paid.
var research_queue: Array = []
## Svarog's Embers given to techs ahead of their turn: {tech: how many}.
var research_embers: Dictionary = {}
## Your notifications in this world, newest first, and how many are unread.
var inbox: Array = []
var unread := 0
## The group chat (a group's worlds): messages oldest first, how far you
## have read, the unread ones from others, and whether older ones are left.
var chat: Array = []
var chat_last_read := 0
var chat_unread := 0
var chat_more := false
## Armies on the road or abroad, then the latest that came home.
var armies: Array = []
## Forts, built or being built (see server fortView).
var forts: Array = []
## The heartland's radius (null: unbounded), from the world's map.
var map_radius: Variant = null
## Army groups (see server armyGroupView): a name, a home, the troops it
## should hold and the army it fields.
var army_groups: Array = []
## Bandit camps and monster lairs: {id, kind, front, q, r, size}.
var camps: Array = []
## Shipyards (a daily event), and the steps (edge keys) finished boats sail.
var shipyards: Array = []
var lanes: Dictionary = {}
## Ancient sites (see server worldView) and the group's lore scrolls.
var sites: Array = []
var lore: Array = []
## Achievements earned this run: [{accountId, achievement, earnedAt}].
var achievements: Array = []
## Achievements new to the player, not yet shown to them (ids).
var fresh_achievements: Array = []
## The Kalinov Bridge (see server sim/bridge.ts).
var bridge: Dictionary = {}
## Hand-overs still running, and what delegates did lately.
## River edges: [aq, ar, bq, br, crossing] (see RiverText).
var rivers: Array = []
## Roads: [aq, ar, bq, br, status] (see RiverText.roads_at).
var roads: Array = []
## Walls along edges (map.walls: [aq, ar, bq, br, kind, status, tier,
## ownerAccountId, completesAt]; EdgeWallText).
var walls: Array = []
## The enemy's settlements in the bands seen (map.settlements).
var settlements: Array = []
## The enemy's war bands seen (map.bands): sallies and patrols.
var bands: Array = []
## Land being reshaped (field.json terraform): {Vector2i: {action, villageId,
## completesAt}}; a burning forest is the work "burn".
var terraforms: Dictionary = {}
var delegations: Array = []
var delegation_log: Array = []
## How much hordes fear each hex where they were beaten.
var fear: Dictionary[Vector2i, float] = {}
## Standing orders of every village (see server orderView).
var orders: Array = []
## Every player's hero (see server heroView).
var heroes: Array = []
## Every player's generals (see server generalView).
var generals: Array = []
## Enemy leaders, living and fallen, one alive per front (server leaderView).
var leaders: Array = []
## Which of your villages the screens show (0: the first).
var current_village_id := 0

## The server's clock: what it read at a moment of the device's clock.
var _clock_at := 0.0
var _clock_real := 0.0


func server_now() -> float:
	return _clock_at + (Time.get_unix_time_from_system() - _clock_real)


func note_server_time(iso: String) -> void:
	_clock_at = TimeUtil.parse_iso(iso)
	_clock_real = Time.get_unix_time_from_system()


func world_id() -> int:
	return int(world.get("id", 0))


func my_account_id() -> int:
	return int(Session.account.get("id", 0))


## Whether a camp or site is one this player sees: everyone's (no `owner`),
## or this player's own.
func _mine_to_see(place: Dictionary) -> bool:
	return place.get("owner") == null or int(place.owner) == my_account_id()


## A solo world: one player, played on the server like any other.
func is_solo() -> bool:
	return bool(world.get("solo", false))


## Fetches buildings/terrain definitions once per session.
func ensure_data() -> String:
	if not data.is_empty():
		return ""
	var response := await Api.get_json("/v1/data")
	if not response.ok:
		return response.error
	data = response.data
	return ""


func set_world(new_world: Dictionary) -> void:
	world = new_world
	if new_world.has("serverTime"):
		note_server_time(new_world.serverTime)
	var world_map: Variant = new_world.get("map")
	rivers = world_map.get("rivers", []) if world_map is Dictionary else []
	roads = world_map.get("roads", []) if world_map is Dictionary else []
	walls = world_map.get("walls", []) if world_map is Dictionary else []
	settlements = world_map.get("settlements", []) if world_map is Dictionary else []
	bands = world_map.get("bands", []) if world_map is Dictionary else []
	terraforms.clear()
	if world_map is Dictionary:
		for t in world_map.get("terraforms", []):
			terraforms[Vector2i(int(t[0]), int(t[1]))] = {"action": String(t[2]), "villageId": t[3], "completesAt": String(t[4])}
	villages.clear()
	for village in new_world.get("villages", []):
		villages[int(village.id)] = village
	waves = new_world.get("waves", [])
	scouting = new_world.get("scouting", [])
	battles = new_world.get("battles", [])
	raids = new_world.get("raids", [])
	caravans = new_world.get("caravans", [])
	expeditions = new_world.get("expeditions", [])
	research = new_world.get("research", [])
	research_queue = new_world.get("researchQueue", [])
	research_embers = new_world.get("researchEmbers", {}) if new_world.get("researchEmbers") is Dictionary else {}
	heroes = new_world.get("heroes", [])
	generals = new_world.get("generals", [])
	leaders = new_world.get("leaders", [])
	orders = new_world.get("orders", [])
	armies = new_world.get("armies", [])
	forts = new_world.get("forts", [])
	army_groups = new_world.get("armyGroups", [])
	# Another player's private camps and sites (a hero's army quest, a
	# starter camp) are theirs alone to see.
	camps = new_world.get("camps", []).filter(_mine_to_see)
	shipyards = new_world.get("shipyards", [])
	sites = new_world.get("sites", []).filter(_mine_to_see)
	lore = new_world.get("lore", [])
	achievements = new_world.get("achievements", [])
	# Yours are remembered on the device too, across runs; the ones new to
	# the record wait to be shown.
	for id in Session.remember_achievements(achievements.filter(func(a: Dictionary) -> bool: return int(a.accountId) == my_account_id()), world_id()):
		if not id in fresh_achievements:
			fresh_achievements.append(id)
	var new_bridge: Variant = new_world.get("bridge")
	bridge = new_bridge if new_bridge is Dictionary else {}
	delegations = new_world.get("delegations", [])
	delegation_log = new_world.get("delegationLog", [])
	fear.clear()
	for entry in new_world.get("fear", []):
		fear[Vector2i(int(entry[0]), int(entry[1]))] = float(entry[2])
	var new_vault: Variant = new_world.get("vault")
	vault = new_vault if new_vault is Dictionary else {}
	bounties = new_world.get("bounties", []) if new_world.get("bounties") is Array else []
	terrain.clear()
	var map: Variant = new_world.get("map")
	map_radius = map.get("radius") if map is Dictionary else null
	if map is Dictionary:
		for cell in map.hexes:
			terrain[Vector2i(int(cell[0]), int(cell[1]))] = cell[2]
	enemy_bands.clear()
	var enemy: Variant = map.get("enemy") if map is Dictionary else null
	if enemy is Dictionary and map.get("radius") != null and data.has("enemyLands"):
		# Made here as the server makes them (sim/enemyLands.ts); bands past
		# a front's sight lie in fog.
		var sight: Dictionary = enemy.get("sight", {})
		for e in EnemyLandRules.lands(data, int(enemy.seed), int(map.radius), map.activeFronts):
			enemy_bands[e.cell] = int(e.band)
			if int(e.band) <= int(sight.get(e.front, 0)):
				terrain[e.cell] = e.terrain
	lanes = _lanes(rivers)
	world_changed.emit()


## Waves, and the enemy leaders with them when the server sends those.
func set_waves(world_id_: int, new_waves: Array, new_leaders: Variant = null) -> void:
	if world_id_ != world_id():
		return
	waves = new_waves
	if new_leaders is Array:
		leaders = new_leaders
	waves_changed.emit()


func set_scouting(world_id_: int, missions: Array) -> void:
	if world_id_ != world_id():
		return
	scouting = missions
	scouting_changed.emit()


func set_battles(world_id_: int, new_battles: Array) -> void:
	if world_id_ != world_id():
		return
	battles = new_battles
	battles_changed.emit()


func set_raids(world_id_: int, new_raids: Array) -> void:
	if world_id_ != world_id():
		return
	raids = new_raids
	raids_changed.emit()


func set_armies(world_id_: int, new_armies: Array) -> void:
	if world_id_ != world_id():
		return
	armies = new_armies
	armies_changed.emit()


func set_army_groups(world_id_: int, groups: Array) -> void:
	if world_id_ != world_id():
		return
	army_groups = groups
	armies_changed.emit()


func set_forts(world_id_: int, new_forts: Array) -> void:
	if world_id_ != world_id():
		return
	forts = new_forts
	forts_changed.emit()


## The ancient site still waiting on `cell`; one explored is gone from the
## land.
func site_at(cell: Vector2i) -> Dictionary:
	for site in sites:
		if Vector2i(int(site.q), int(site.r)) == cell and site.status == "unexplored":
			return site
	return {}


## Scrolls the group has, as a set.
func scrolls() -> Dictionary:
	var found := {}
	for entry in lore:
		found[entry.scroll] = true
	return found


func shipyard_at(cell: Vector2i) -> Dictionary:
	for yard in shipyards:
		if Vector2i(int(yard.q), int(yard.r)) == cell:
			return yard
	return {}


## The steps finished boats sail (sim/land.ts riverLanes), from the map's
## rivers ([aq, ar, bq, br, …]).
func _lanes(world_rivers: Array) -> Dictionary:
	var edges: Array = world_rivers.map(func(e: Array) -> Dictionary: return {"a": Vector2i(int(e[0]), int(e[1])), "b": Vector2i(int(e[2]), int(e[3]))})
	var out := {}
	# Lakes on a boat's river are sailed too.
	var land := {}
	for cell in terrain:
		land[LandRules.key(cell)] = terrain[cell]
	for yard in shipyards:
		if yard.get("kind", "boat") == "boat" and yard.status == "done":
			var e: Array = yard.edge
			for k in LandRules.river_lanes(edges, Vector2i(int(e[0]), int(e[1])), Vector2i(int(e[2]), int(e[3])), land):
				out[k] = true
	return out


func camp_at(cell: Vector2i) -> Dictionary:
	for camp in camps:
		if Vector2i(int(camp.q), int(camp.r)) == cell:
			return camp
	return {}


## A fort by id ({} once it is gone).
func fort_at_id(id: int) -> Dictionary:
	for fort in forts:
		if int(fort.id) == id:
			return fort
	return {}


## The fort on a hex ({} with none there).
func fort_at(cell: Vector2i) -> Dictionary:
	for fort in forts:
		if Vector2i(int(fort.q), int(fort.r)) == cell:
			return fort
	return {}


## Where a battle is fought: the village, or the hex of a field battle.
func battle_place(battle: Dictionary) -> String:
	var setup: Variant = battle.get("setup")
	if setup is Dictionary and setup.get("holyCity", false):
		return tr("the Holy City")
	if battle.get("villageId") == null and battle.has("q"):
		return "(%d, %d)" % [int(battle.q), int(battle.r)]
	return village_name(battle.villageId)


func set_inbox(world_id_: int, notifications: Array, unread_count: int) -> void:
	if world_id_ != world_id():
		return
	inbox = notifications
	unread = unread_count
	inbox_changed.emit()


## The latest chat messages (GET /v1/worlds/:id/chat).
func set_chat(world_id_: int, messages: Array, last_read: int, unread_count: int) -> void:
	if world_id_ != world_id():
		return
	chat = messages
	chat_last_read = last_read
	chat_unread = unread_count
	chat_more = messages.size() >= CHAT_PAGE
	chat_changed.emit()


## Older messages, fetched by scrolling back.
func add_older_chat(world_id_: int, messages: Array) -> void:
	if world_id_ != world_id():
		return
	chat = messages + chat
	chat_more = messages.size() >= CHAT_PAGE
	chat_changed.emit()


## A new message (live, or the one you just sent): another's is unread.
func add_chat(world_id_: int, message: Dictionary) -> void:
	if world_id_ != world_id() or chat.any(func(m: Dictionary) -> bool: return int(m.id) == int(message.id)):
		return
	chat.append(message)
	var mine: bool = message.get("accountId") != null and int(message.accountId) == my_account_id()
	if mine:
		chat_last_read = maxi(chat_last_read, int(message.id))
	elif int(message.id) > chat_last_read:
		chat_unread += 1
	chat_changed.emit()


## Everything up to the newest message read.
func read_chat(last_read: int) -> void:
	chat_last_read = maxi(chat_last_read, last_read)
	chat_unread = 0
	chat_changed.emit()


func set_orders(world_id_: int, new_orders: Array) -> void:
	if world_id_ != world_id():
		return
	orders = new_orders
	orders_changed.emit()


func orders_of(village_id: int, kind: String) -> Array:
	return orders.filter(func(o: Dictionary) -> bool: return int(o.villageId) == village_id and o.kind == kind)


func set_heroes(world_id_: int, new_heroes: Array) -> void:
	if world_id_ != world_id():
		return
	heroes = new_heroes
	heroes_changed.emit()


func set_generals(world_id_: int, new_generals: Array) -> void:
	if world_id_ != world_id():
		return
	generals = new_generals
	generals_changed.emit()


func my_generals() -> Array:
	return generals_of(my_account_id())


## An army by its id ({} if gone).
func army_by_id(army_id: int) -> Dictionary:
	for army in armies:
		if int(army.id) == army_id:
			return army
	return {}


## A player's generals (a teammate's, for the village or army they handed you).
func generals_of(account_id: int) -> Array:
	return generals.filter(func(g: Dictionary) -> bool: return int(g.accountId) == account_id)


## The hero and generals that go with what `owner` owns: theirs.
func owner_id(place: Dictionary) -> int:
	return -1 if place.get("ownerAccountId") == null else int(place.ownerAccountId)


## The general commanding a village's garrison: the best at home there.
func general_at(village_id: int) -> Dictionary:
	var best: Dictionary = {}
	for g in generals:
		if g.status != "home" or g.villageId == null or int(g.villageId) != village_id:
			continue
		if best.is_empty() or int(g.level) > int(best.level) or (int(g.level) == int(best.level) and int(g.id) < int(best.id)):
			best = g
	return best


func my_hero() -> Dictionary:
	return hero_of(my_account_id())


func hero_of(account_id: int) -> Dictionary:
	for hero in heroes:
		if int(hero.accountId) == account_id:
			return hero
	return {}


## The hero standing in a village (home or wounded), if any.
func hero_at(village_id: int) -> Dictionary:
	for hero in heroes:
		if hero.villageId != null and int(hero.villageId) == village_id and hero.status != "traveling":
			return hero
	return {}


## A village's bonuses with its hero's skills and gear added while the hero
## is at home there (effectiveBonuses on the server): caravan load and speed,
## scout speed and the like.
func village_bonuses(village: Dictionary) -> Dictionary:
	var out: Dictionary = village.get("bonuses", {}).duplicate()
	for hero in heroes:
		if hero.villageId == null or int(hero.villageId) != int(village.get("id", -1)) or hero.status != "home":
			continue
		var extra: Dictionary = hero.get("bonuses", {})
		for key in extra:
			out[key] = float(out.get(key, 0.0)) + float(extra[key])
	return out


func set_research(world_id_: int, new_research: Array, new_queue: Array = [], new_embers: Variant = null) -> void:
	if world_id_ != world_id():
		return
	research = new_research
	research_queue = new_queue
	if new_embers is Dictionary:
		research_embers = new_embers
	research_changed.emit()


## Every member's research goal: [{accountId, tech, name}] (none: []).
func research_goals() -> Array:
	var out: Array = []
	for member in world.get("members", []):
		if member.get("researchGoal") != null:
			out.append({"accountId": int(member.accountId), "tech": String(member.researchGoal), "name": String(member.get("displayName", ""))})
	return out


func set_expeditions(world_id_: int, new_expeditions: Array) -> void:
	if world_id_ != world_id():
		return
	expeditions = new_expeditions
	expeditions_changed.emit()


## The villages you command (yours, and any a teammate handed you), oldest first.
func my_villages() -> Array:
	var mine := villages.values().filter(func(v: Dictionary) -> bool: return commands(v))
	mine.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.id) < int(b.id))
	return mine


## How many villages `owner` has (costs and garrisons scale with it).
func villages_owned(owner: int) -> int:
	return villages.values().filter(func(v: Dictionary) -> bool: return v.get("ownerAccountId") != null and int(v.ownerAccountId) == owner).size()


## The village the screens show: the one picked, else your first.
func current_village() -> Dictionary:
	var mine := my_villages()
	for village in mine:
		if int(village.id) == current_village_id:
			return village
	return mine[0] if not mine.is_empty() else {}


## A caravan a request just sent or turned, in place of the one it was (the
## live update follows, but the screens needn't wait for it).
func put_caravan(caravan: Dictionary) -> void:
	var next := caravans.filter(func(c: Dictionary) -> bool: return int(c.id) != int(caravan.id))
	next.push_front(caravan)
	caravans = next
	caravans_changed.emit()


func set_logistics(world_id_: int, new_caravans: Array, new_vault: Dictionary, new_bounties: Array = []) -> void:
	if world_id_ != world_id():
		return
	caravans = new_caravans
	vault = new_vault
	bounties = new_bounties
	caravans_changed.emit()


## The village whose outpost stands on `cell`, if any.
func outpost_owner(cell: Vector2i) -> Dictionary:
	var plot := Rules.outpost_plot(cell)
	for village in villages.values():
		if village.get("plots", {}).has(plot):
			return village
	return {}


func leader(leader_id: Variant) -> Dictionary:
	if leader_id == null:
		return {}
	for entry in leaders:
		if int(entry.id) == int(leader_id):
			return entry
	return {}


## The horde's battle: the one going on, else its latest.
func battle_for(wave_id: int) -> Dictionary:
	var found := {}
	for battle in battles:
		if WaveMath.fights_in(battle, wave_id):
			if battle.status == "ongoing":
				return battle
			if found.is_empty() or int(battle.id) > int(found.id):
				found = battle
	return found


func missions_for(wave_id: int) -> Array:
	return scouting.filter(func(m: Dictionary) -> bool: return int(m.waveId) == wave_id)


func village_name(village_id: Variant) -> String:
	if village_id == null:
		return tr("the Holy City")
	return villages.get(int(village_id), {}).get("name", tr("a village"))


## The band of the enemy lands a hex lies in (0: the heartland).
func enemy_band(cell: Vector2i) -> int:
	return enemy_bands.get(cell, 0)


## Whether a hex of the enemy lands still lies in fog.
func in_fog(cell: Vector2i) -> bool:
	return enemy_bands.has(cell) and not terrain.has(cell)


func front_faction(front: String) -> String:
	return data.get("enemies", {}).get("fronts", {}).get(front, {}).get("faction", front.capitalize())


func update_village(village: Dictionary) -> void:
	villages[int(village.id)] = village
	village_changed.emit(int(village.id))


func village_at(cell: Vector2i) -> Dictionary:
	for village in villages.values():
		if int(village.q) == cell.x and int(village.r) == cell.y:
			return village
	return {}


## Whether a hero or general can be sent to an army standing at `cell`:
## friendly ground (HeroRules.friendly_ground).
func friendly_ground(cell: Vector2i) -> bool:
	var holds: Array = []
	for v in villages.values():
		if v.get("ownerAccountId") != null and v.get("ruin") == null:
			holds.append(Vector2i(int(v.q), int(v.r)))
	for f in forts:
		if f.get("ownerAccountId") != null and f.get("status") == "standing":
			holds.append(Vector2i(int(f.q), int(f.r)))
	return HeroRules.friendly_ground(data, cell, -1 if map_radius == null else int(map_radius), holds)


func is_mine(village: Dictionary) -> bool:
	return int(village.get("ownerAccountId", -1)) == my_account_id()


## Yours, or handed to you by a teammate for now.
func commands(village: Dictionary) -> bool:
	return commands_owner(village.get("ownerAccountId"))


## Whether you command what `owner` owns (an army, a fort, a village): your
## own, or a teammate's who handed theirs to you for now.
func commands_owner(owner: Variant) -> bool:
	if owner == null:
		return false
	return DelegationText.commands(delegations, int(owner), my_account_id(), server_now())


## The player's research: what their Academies have brought in by now, and
## what comes in per hour.
## What the land around a village allows (sim/village.ts villageSite):
## water beside it (a lake next to it, or a river along one of its edges),
## hills or plains under it, a mountain next to it.
func village_site(village: Dictionary) -> Dictionary:
	var cell := Vector2i(int(village.q), int(village.r))
	var water := false
	var mountain := false
	for n in HexMath.neighbors(cell):
		if terrain.get(n, "") == "lake":
			water = true
		elif terrain.get(n, "") == "mountain":
			mountain = true
	for e in rivers:
		if (int(e[0]) == cell.x and int(e[1]) == cell.y) or (int(e[2]) == cell.x and int(e[3]) == cell.y):
			water = true
	return {"water": water, "hills": terrain.get(cell, "") in ["hills", "wooded_hills"], "plains": terrain.get(cell, "") == "plains", "mountain": mountain}


## The group's research pool: every member's Academies, all together.
func group_research() -> Dictionary:
	var points := 0.0
	var per_hour := 0.0
	for member in world.get("members", []):
		points += ResearchRules.points(member, server_now())
		per_hour += float(member.get("research", {}).get("perHour", 0))
	return {"points": points, "perHour": per_hour}


func my_research() -> Dictionary:
	for member in world.get("members", []):
		if int(member.accountId) == my_account_id():
			return {"points": ResearchRules.points(member, server_now()), "perHour": float(member.get("research", {}).get("perHour", 0))}
	return {"points": 0.0, "perHour": 0.0}


## The player's rally point: the village their newly trained troops march to
## (0: none).
## The fort that is the player's rally point (0: none).
func rally_fort(account_id: int = -1) -> int:
	var who := my_account_id() if account_id < 0 else account_id
	for member in world.get("members", []):
		if int(member.accountId) == who:
			var id: Variant = member.get("rallyFortId")
			return int(id) if id != null else 0
	return 0


func rally_village(account_id: int = -1) -> int:
	var who := my_account_id() if account_id < 0 else account_id
	for member in world.get("members", []):
		if int(member.accountId) == who:
			var id: Variant = member.get("rallyVillageId")
			return int(id) if id != null else 0
	return 0


## The player's own entry among the world's members ({} if none).
func my_member() -> Dictionary:
	for member in world.get("members", []):
		if int(member.accountId) == my_account_id():
			return member
	return {}


## The player's own Svarog's Embers.
func my_embers() -> int:
	return int(my_member().get("embers", world.get("embers", 0)))


## How many of `unit` a player has bought (units that grow dearer: costStep).
func bought(account_id: int, unit: String) -> int:
	for member in world.get("members", []):
		if int(member.accountId) == account_id:
			return int(member.get("bought", {}).get(unit, 0))
	return 0


func member_name(account_id: int) -> String:
	for member in world.get("members", []):
		if int(member.accountId) == account_id:
			return member.displayName
	return "?"


## The enemy settlement on `cell` ({} if none is seen there).
func settlement_at(cell: Vector2i) -> Dictionary:
	for s in settlements:
		if int(s.q) == cell.x and int(s.r) == cell.y:
			return s
	return {}
