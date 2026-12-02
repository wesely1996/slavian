class_name LocalServer
extends RefCounted
## The local engine's stand-in for the game server (docs/local-engine.md):
## solo worlds kept on the device, answering the same requests with the same
## JSON. Worlds have negative ids, and so does nothing on the real server.
##
## Starting a world follows server/src/commands/worlds.ts startWorldCommand
## step for step; the views follow server/src/api/views.ts. The client test
## checks a started world against data/fixtures/start-world.json, recorded
## from the real server.

const MASK := 0xffffffff
const DIR := "user://local"

## {world id: world}, loaded from DIR on first use.
var worlds: Dictionary = {}
## Each world's map hexes as world_view sends them, by world id (the map never
## changes once made, so they are built once).
var _hex_views: Dictionary = {}
var data: Dictionary = {}
## Where worlds are saved ("" keeps them in memory only, for tests).
var save_dir := DIR
## The player's language, for what the inbox tells them (accounts.language).
var language := "en"


func _init(game_data: Dictionary = {}, dir := DIR) -> void:
	data = game_data if not game_data.is_empty() else LocalData.load_data()
	save_dir = dir
	_load_all()


# --- Starting a solo world ----------------------------------------------------

## Creates and starts a solo world for `account_id`, at `now` (ms).
## `params`: {name, displayName, speed, difficulty, seed, heroKind?, clan?}.
func start_world(params: Dictionary, account_id: int, now: int) -> Dictionary:
	var id := -1
	while worlds.has(id):
		id -= 1
	var speed := float(params.get("speed", 1))
	var seed_value := int(params.get("seed", randi() & 0x7fffffff))
	var world := {
		"id": id, "name": String(params.get("name", "Solo")), "status": "running", "speed": speed,
		"difficulty": String(params.get("difficulty", "baron")), "seed": seed_value, "maxPlayers": 1,
		"hostAccountId": account_id, "startedAt": now, "embers": 0, "hatred": {}, "ritualAt": null, "endedAt": null,
		"members": [{"accountId": account_id, "displayName": String(params.get("displayName", "You")), "clan": params.get("clan"),
			"heroKind": params.get("heroKind"), "onboarding": {}, "onboardingClaimed": {}, "researchPoints": 0, "researchSettledAt": null, "bought": {}, "rallyVillageId": null, "rallyFortId": null, "merchantReadyAt": null, "smithing": {}, "smithWork": null, "mercyUntil": null, "mercyPower": null, "lastSeenAt": null, "caretakerSince": null, "caretakerLog": {}}],
		"villages": [], "heroes": [], "generals": [], "waves": [], "sites": [], "rivers": [], "roads": [], "walls": [], "terraforms": [], "events": [], "levelScale": LEVEL_SCALE,
		"vault": {"level": 1, "amounts": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "upgradingTo": null, "upgradeCompletesAt": null},
		"leaders": [], "fear": {}, "camps": [], "battles": [], "raids": [], "research": [], "lore": [], "caravans": [], "armies": [], "forts": [], "missions": [], "ruinSearches": [], "shipyards": [], "achievements": [], "expeditions": [], "orders": [], "armyGroups": [], "notifications": [], "quietStart": null, "quietEnd": null, "quietUtcOffset": 0,
		"next": {"village": 1, "wave": 1, "site": 1, "event": 1, "leader": 1, "battle": 1, "camp": 1, "raid": 1, "caravan": 1, "army": 1, "fort": 1, "mission": 1, "expedition": 1, "order": 1, "notification": 1, "general": 1, "ruinSearch": 1, "shipyard": 1, "armyGroup": 1},
	}
	# The map, its rivers and bridges.
	var map := LocalMapgen.generate(data, seed_value, world.members.size())
	# From here on the world carries the seed that made a playable map (the
	# server's markStarted); town names still come from the one it was given.
	world.seed = int(map.seed)
	world.radius = int(map.radius)
	world.activeFronts = map.activeFronts
	world.sanctity = int(data.horde.holyCity.sanctity)
	world.hexes = map.terrain
	for e in map.rivers:
		world.rivers.append({"a": e.a, "b": e.b, "crossing": "standing" if e.bridge else "none", "size": int(e.size), "builtBy": null, "completesAt": null})
	# Every town gets a name of its own.
	var names: Array = []
	var name_rng := LocalRng.new((seed_value ^ 0x7a11) & MASK)
	for i in world.members.size():
		var member: Dictionary = world.members[i]
		var site: Vector2i = map.startSites[i]
		var town := LocalHeroes.town_name(data, names, name_rng)
		names.append(town)
		insert_village(world, member.accountId, town, site, LocalVillage.new_village(data, now, speed))
	_ensure_heroes(world)
	# Each village carries its owner's clan and hero.
	for member in world.members:
		refresh_bonuses(world, int(member.accountId), now)
	_ensure_sites(world)
	_place_starter_camps(world, now)
	world.bridge = {"stage": 0, "donated": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "embers": 0, "quests": {},
		"stageStartedAt": LocalTime.iso(now), "sanctityAtStart": world.sanctity, "status": "open", "raisedAt": null}
	_announce_first_waves(world)
	# The bridge's first stage raises its quest's places.
	LocalBridgeCommands.open_stage(self, world, 0, now)
	LocalInbox.ensure_digests(self, world, now)
	LocalEvents.ensure(self, world, now)
	LocalSeasons.ensure(self, world, now)
	LocalEnemySettlements.ensure(self, world, now)
	LocalPrune.ensure(self, world, now)
	# Seen now; a caretaker steps in for anyone away too long.
	for m in world.members:
		m.lastSeenAt = now
		LocalCaretaker.watch_absence(self, world, int(m.accountId), now)
	world.hexes = _by_row(world.hexes)
	_hex_views.erase(int(world.id))
	worlds[id] = world
	save(world)
	return world


## A small bandit camp near every village, the first one the getting-started
## quest sends an army to clear (scheduler/camps.ts placeStarterCamps).
func _place_starter_camps(world: Dictionary, now: int) -> void:
	var cells: Array = world.villages.map(func(v: Dictionary) -> Vector2i: return Vector2i(v.q, v.r))
	for i in world.villages.size():
		var village: Dictionary = world.villages[i]
		var cell := LocalCamps.starter_site(data, world.hexes, Vector2i(village.q, village.r), cells,
			LocalBattles.occupied_hexes(world), LocalWaves.rng_for(int(world.seed), i, 0x57))
		if cell == Vector2i.MAX:
			continue
		var front := LocalArmies.bandit_front(world, cell)
		var units := LocalWaves.compose_wave(data, front, 0, int(data.camps.starter.units), int(world.seed) ^ (0x5700 + i), world.members.size())
		LocalBattles.create_camp(self, world, {"kind": "bandit", "front": front, "q": cell.x, "r": cell.y, "units": units, "waveId": null}, now)


func insert_village(world: Dictionary, owner: int, name: String, at: Vector2i, state: Dictionary) -> Dictionary:
	var village := {"id": world.next.village, "ownerAccountId": owner, "name": name, "q": at.x, "r": at.y, "state": state,
		"ruin": null, "refuge": false}
	world.next.village += 1
	world.villages.append(village)
	return village


## The map's hexes in the order the server reads them (db/worlds.ts
## loadHexes: by row, then column), which settles ties where code walks it.
static func _by_row(hexes: Dictionary) -> Dictionary:
	var cells: Array = hexes.keys().map(func(k: String) -> Vector2i:
		var parts := k.split(",")
		return Vector2i(int(parts[0]), int(parts[1])))
	cells.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return a.y < b.y or (a.y == b.y and a.x < b.x))
	var out := {}
	for cell in cells:
		out[LocalLand.key(cell)] = hexes[LocalLand.key(cell)]
	return out


## Every member gets a roster hero (the first free one if they didn't pick),
## standing in their first village (db/heroes.ts ensureHeroes).
func _ensure_heroes(world: Dictionary) -> void:
	var kinds: Array = []
	for member in world.members:
		kinds.append(member.heroKind)
	for member in world.members:
		if member.heroKind == null:
			var kind: Variant = LocalHeroes.free_hero_kind(data, kinds)
			if kind != null:
				member.heroKind = kind
				kinds.append(kind)
	for member in world.members:
		var has_hero: bool = world.heroes.any(func(h: Dictionary) -> bool: return int(h.accountId) == int(member.accountId))
		var first: Dictionary = {}
		for v in world.villages:
			if int(v.ownerAccountId) == int(member.accountId) and (first.is_empty() or v.id < first.id):
				first = v
		if has_hero or first.is_empty():
			continue
		var hero := LocalHeroes.new_hero(data, member.heroKind if member.heroKind != null else data.heroes.roster.keys()[0])
		hero.merge({"accountId": member.accountId, "status": "home", "villageId": first.id, "armyId": null, "path": null,
			"departsAt": null, "arrivesAt": null, "woundedUntil": null, "quest": null, "questsDone": []})
		world.heroes.append(hero)


## A player's bonuses: research, the group's scrolls, their clan and hero
## (scheduler/research.ts playerBonuses), given to each of their villages.
## Gives each of the player's villages their current bonuses
## (scheduler/research.ts refreshBonuses).
func refresh_bonuses(world: Dictionary, account_id: int, at: int, changed: Array = []) -> void:
	var bonuses := player_bonuses(world, account_id)
	for village in world.villages:
		if int(village.ownerAccountId) == account_id:
			village.state = LocalVillage.with_bonuses(data, village.state, bonuses, at, world.speed)
			# A ruin's stores still hold what rebuilding it costs.
			if village.ruin != null:
				village.state.ledger.capacity = LocalHorde.ruin_storage(data, village.state.ledger.capacity, village.ruin.plots)
			changed.append(["village", village.id])


## Research, the group's scrolls, the player's clan and hero
## (scheduler/research.ts playerBonuses).
func player_bonuses(world: Dictionary, account_id: int) -> Dictionary:
	var member: Dictionary = {}
	for m in world.members:
		if int(m.accountId) == account_id:
			member = m
	var own := LocalHeroes.combine(LocalVillage.clan_bonuses(data, member.get("clan")), LocalHeroes.roster_bonuses(data, member.get("heroKind")))
	var research := LocalResearch.bonuses_of(data, LocalResearch.known(world, account_id))
	var lore := LocalResearch.lore_bonuses(data, LocalResearch.scrolls(world))
	# The blessings of the bridge's finished stages, for everyone.
	var blessed := LocalHeroes.combine(LocalBridge.bridge_bonuses(data, world.get("bridge")), LocalEvents.mountain_city_bonuses(data, world))
	# The gods of the player's Shrines, from every village of theirs that stands.
	var states: Array = world.villages.filter(func(v: Dictionary) -> bool:
		return v.ownerAccountId != null and int(v.ownerAccountId) == account_id and v.get("ruin") == null).map(func(v: Dictionary) -> Dictionary: return v.state)
	var gods := LocalVillage.shrine_bonuses(data, states)
	# What the player's Blacksmiths forged, for their units.
	var forged := LocalSmithing.smithing_bonuses(data, member.get("smithing", {}))
	# Mokosh's mercy, while it lasts.
	var mercy := LocalMercy.mercy_bonuses(data, member.get("mercyPower") if member.get("mercyUntil") != null else null)
	return LocalHeroes.combine(LocalHeroes.combine(LocalHeroes.combine(LocalHeroes.combine(LocalHeroes.combine(LocalHeroes.combine(research, lore), blessed), own), gods), forged), mercy)


func _ensure_sites(world: Dictionary) -> void:
	if not world.sites.is_empty():
		return
	var starts: Array = []
	for v in world.villages:
		starts.append(Vector2i(v.q, v.r))
	for s in LocalSites.place_sites(data, world.hexes, world.radius, starts, world.seed, world.members.size()):
		world.sites.append({"id": world.next.site, "kind": s.kind, "q": s.q, "r": s.r, "guardians": s.guardians, "guardiansSeen": false,
			"status": "unexplored", "exploredBy": null, "find": null, "exploredAt": null})
		world.next.site += 1


## The first waves, announced at the start (scheduler/waves.ts).
func _announce_first_waves(world: Dictionary) -> void:
	var previous: Variant = null
	for index in int(data.waves.upcoming):
		previous = announce_wave(world, index, previous).spawnAt


## Plans wave `index` after the one spawning at `previous_spawn_at` (ms, or
## null for the first), and schedules its spawn (announceWave).
func announce_wave(world: Dictionary, index: int, previous_spawn_at: Variant) -> Dictionary:
	var ctx := {"seed": world.seed, "activeFronts": world.activeFronts, "playerCount": world.members.size(), "startedAt": world.startedAt,
		"worldSpeed": world.speed, "bridgeStages": int(world.bridge.stage) if world.has("bridge") and world.bridge != null else 0,
		"alongside": _setting_out(world, previous_spawn_at) if previous_spawn_at != null else []}
	var level := LocalWaves.wave_level(data, int(world.startedAt), float(world.speed), LocalWaves.spawn_time(data, ctx, index, previous_spawn_at))
	ctx.sizeFactor = LocalWaves.wave_factor(data, world.difficulty, _group_power(world, level))
	var planned := LocalWaves.plan_wave(data, ctx, index, previous_spawn_at)
	var wave := {"id": world.next.wave, "index": planned.index, "front": planned.front, "status": "scheduled", "threat": planned.threat,
		"stance": planned.stance, "composition": planned.composition, "initial": planned.composition.duplicate(), "spawnAt": planned.spawnAt,
		"spawn": null, "targetVillageId": null, "path": null, "arrivesAt": null, "endsAt": null, "rampageEndsAt": null, "struck": [],
		"ritual": false, "leaderId": null}
	world.next.wave += 1
	world.waves.append(wave)
	schedule(world, planned.spawnAt, "wave_spawn", {"waveId": wave.id})
	return wave


## The fronts of the hordes (not bands, not Ritual Night's) setting out at
## `at`, by index (scheduler/waves.ts wavesSettingOut).
func _setting_out(world: Dictionary, at: int) -> Array:
	var found: Array = world.waves.filter(func(w: Dictionary) -> bool: return w.get("bandOf") == null and not w.get("ritual", false) and int(w.spawnAt) == at)
	found.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.index) < int(b.index))
	return found.map(func(w: Dictionary) -> String: return String(w.front))


func find_wave(world: Dictionary, id: int) -> Dictionary:
	for w in world.waves:
		if int(w.id) == id:
			return w
	return {}


## What the group has built up, for wave sizes (difficulty.ts GroupPower).
func _group_power(world: Dictionary, index: int) -> Dictionary:
	var villages: Array = world.villages.filter(func(v: Dictionary) -> bool: return v.ruin == null)
	var power := 0.0
	for village in villages:
		var fed := LocalVillage.units_fed(village.state)
		for unit in fed:
			var def: Dictionary = data.units.units.get(unit, {})
			if def.get("family") in ["infantry", "archers", "cavalry"] and unit != "settler" and int(fed[unit]) > 0:
				power += int(fed[unit]) * LocalWaves.unit_power(data, unit)
	# Armies out on the map count too.
	var field: Array = world.armies.filter(func(a: Dictionary) -> bool: return a.status != "done" and LocalArmies.supplied(a))
	field.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.id) < int(b.id))
	for army in field:
		for unit in army.units:
			var def: Dictionary = data.units.units.get(unit, {})
			if def.get("family") in ["infantry", "archers", "cavalry"] and unit != "settler" and int(army.units[unit]) > 0:
				power += int(army.units[unit]) * LocalWaves.unit_power(data, unit)
	return {"players": world.members.size(), "villages": villages.size(), "armyPower": power, "waveIndex": index,
		"bridgeStages": int(world.bridge.stage) if world.has("bridge") else 0}


func schedule(world: Dictionary, due_at: int, type: String, payload: Dictionary) -> void:
	world.events.append({"id": world.next.event, "dueAt": due_at, "type": type, "payload": payload, "status": "pending"})
	world.next.event += 1


## Whether a pending event of `type` carries all of `payload` (jsonb @>).
func pending(world: Dictionary, type: String, payload: Dictionary) -> bool:
	for e in world.events:
		if e.type != type or e.status != "pending":
			continue
		var all := true
		for key in payload:
			if not e.payload.has(key) or not _same(e.payload[key], payload[key]):
				all = false
				break
		if all:
			return true
	return false


static func _same(a: Variant, b: Variant) -> bool:
	if (a is int or a is float) and (b is int or b is float):
		return float(a) == float(b)
	return typeof(a) == typeof(b) and a == b


# --- Requests (api/app.ts) ----------------------------------------------------

## Answers a request for a solo world as the server's routes do: {status,
## data}. Due events run first (withWorld), and `changed` lists what to tell
## the screens: ["village", id] or ["world"].
## A GET that marked the player seen and wants the save written.
var _seen_save := false


func handle(world_id: int, method: String, path: String, body: Variant, now: int) -> Dictionary:
	var world: Dictionary = worlds.get(world_id, {})
	if world.is_empty():
		return _fail(404, "not_found", "No such solo world")
	var parts := path.split("?")[0].split("/", false)
	var changed: Array = []
	var next_event := int(world.next.event)
	var processed := drain(world, now, changed)
	as_stored(world)
	# A finished run stays readable, but nothing more can be done in it
	# (withWorld); the grain kept from armies is set outside it.
	var answer: Dictionary
	if world.status in ["won", "lost"] and method == "POST" and parts.size() == 4 and parts[1] == "caravans" and LocalLogistics.find_caravan(world, int(parts[2])).is_empty():
		# The server looks the caravan up before the run (rerouteCaravanCommand).
		answer = _fail(404, "not_found", "No such caravan")
	elif world.status in ["won", "lost"] and method != "GET" and not (method == "PUT" and path.split("?")[0].ends_with("/army-floor")):
		answer = _fail(400, "rule", "This run is over")
	else:
		answer = _route(world, method, parts, body if body is Dictionary else {}, now, changed)
	answer.changed = changed
	# A read that ran nothing due and scheduled nothing leaves the save as it
	# was: no need to write it again.
	if method != "GET" or processed > 0 or not changed.is_empty() or int(world.next.event) != next_event or _seen_save:
		save(world)
	_seen_save = false
	return answer


func _route(world: Dictionary, method: String, parts: PackedStringArray, body: Dictionary, now: int, changed: Array) -> Dictionary:
	if method == "GET" and parts.size() == 3 and parts[1] == "worlds":
		# Opening a run under way: seen now (scheduler/caretaker.ts markSeen).
		if world.status == "running" and LocalCaretaker.mark_seen(self, world, int(world.hostAccountId), now):
			_seen_save = true
		return {"status": 200, "data": world_view(world, now)}
	# Quiet hours: no horde arrives in them (commands/worlds.ts setQuietHoursCommand).
	# A rally point: one of the player's own settlements, or none
	# (commands/worlds.ts setRallyCommand).
	if method == "PUT" and parts.size() == 4 and parts[1] == "worlds" and parts[3] == "rally":
		var to: Variant = body.get("villageId")
		var to_fort: Variant = body.get("fortId")
		var whole := func(v: Variant) -> bool: return v == null or ((v is int or v is float) and float(v) == floorf(float(v)) and float(v) > 0)
		if not body.has("villageId") or not whole.call(to) or not whole.call(to_fort):
			return _fail(400, "invalid_request", "Invalid request")
		if to != null:
			to_fort = null
			var rallied := find_village(world, int(to))
			if rallied.is_empty() or rallied.ownerAccountId == null or int(rallied.ownerAccountId) != int(world.hostAccountId) or rallied.ruin != null:
				return _rule_answer(LocalVillage.rule("The rally point is one of your own settlements"))
		if to_fort != null:
			var held := LocalArmies.find_fort(world, int(to_fort))
			if held.is_empty() or held.ownerAccountId == null or int(held.ownerAccountId) != int(world.hostAccountId) or held.get("kind", "fort") != "fort":
				return _rule_answer(LocalVillage.rule("The rally point is one of your own settlements or forts"))
		for m in world.members:
			if int(m.accountId) == int(world.hostAccountId):
				m.rallyVillageId = null if to == null else int(to)
				m.rallyFortId = null if to_fort == null else int(to_fort)
		changed.append(["world"])
		return {"status": 200, "data": world_view(world, now)}
	if method == "PUT" and parts.size() == 4 and parts[1] == "worlds" and parts[3] == "quiet":
		var start: Variant = body.get("start")
		var end: Variant = body.get("end")
		var none: bool = start == null or end == null or int(start) == int(end)
		world.quietStart = null if none else int(start)
		world.quietEnd = null if none else int(end)
		world.quietUtcOffset = 0 if none else int(body.get("utcOffsetMinutes", 0))
		changed.append(["world"])
		return {"status": 200, "data": world_view(world, now)}
	if parts.size() >= 4 and parts[1] == "worlds" and parts[3] == "notifications":
		if method == "GET" and parts.size() == 4:
			var inbox := LocalInbox.inbox_view(world, int(world.hostAccountId))
			inbox.serverTime = LocalTime.iso(now)
			return {"status": 200, "data": inbox}
		if method == "POST" and parts.size() == 5 and parts[4] == "read":
			LocalInbox.mark_all_read(world, int(world.hostAccountId), now)
			changed.append(["inbox"])
			return {"status": 200, "data": {"ok": true}}
	if method == "POST" and parts.size() == 5 and parts[1] == "worlds" and parts[3] == "onboarding" and parts[4] == "skip":
		if world.status != "running":
			return _fail(400, "rule", "The run is not under way")
		var skipped := _skip_onboarding(world, now, changed)
		if skipped.has("error"):
			return _rule_answer(skipped)
		var skipped_view := world_view(world, now)
		skipped_view.skipped = skipped
		return {"status": 200, "data": skipped_view}
	if method == "POST" and parts.size() == 5 and parts[1] == "worlds" and parts[3] == "onboarding" and parts[4] == "claim":
		var claimed := _claim_onboarding(world, String(body.get("step", "")), now, changed)
		if claimed.has("error"):
			return _rule_answer(claimed)
		var view := world_view(world, now)
		view.claimed = claimed
		return {"status": 200, "data": view}
	if method == "POST" and parts.size() in [5, 6] and parts[1] == "worlds" and parts[3] == "hero":
		var hero := LocalHeroCommands.command(self, world, int(world.hostAccountId), "/".join(parts.slice(4)), body, now)
		if hero.has("error"):
			return _rule_answer(hero)
		changed.append(["world"])
		return {"status": 200, "data": {"hero": _hero_view(world, hero, now), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 5 and parts[1] == "worlds" and parts[3] == "bridge":
		var bridge: Dictionary
		match parts[4]:
			"donate":
				bridge = LocalBridgeCommands.donate_command(self, world, body, now)
			"ritual":
				bridge = LocalBridgeCommands.ritual_command(self, world, now)
			_:
				return _fail(404, "not_found", "No such route")
		if bridge.has("error"):
			return _rule_answer(bridge)
		changed.append(["world"])
		return {"status": 200, "data": world_view(world, now)}
	if method == "POST" and parts.size() == 5 and parts[1] == "worlds" and parts[3] == "vault" and parts[4] == "upgrade":
		var vault := LocalLogistics.upgrade_vault(self, world, now)
		if vault.has("error"):
			return _rule_answer(vault)
		changed.append(["world"])
		return {"status": 200, "data": {"vault": LocalLogistics.vault_view(data, vault), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "generals":
		var general := LocalGenerals.command(self, world, int(world.hostAccountId), int(parts[2]), parts[3], body, now)
		if general.has("notFound"):
			return _fail(404, "not_found", "No such route")
		if general.has("error"):
			return _rule_answer(general)
		changed.append(["world"])
		if general.has("ok"):
			return {"status": 200, "data": {"ok": true, "serverTime": LocalTime.iso(now)}}
		return {"status": 200, "data": {"general": LocalGenerals.view(data, general), "serverTime": LocalTime.iso(now)}}
	# Army groups (commands/armyGroups.ts).
	if method == "POST" and parts.size() == 4 and parts[1] == "worlds" and parts[3] == "army-groups":
		var made := LocalArmyGroups.create(self, world, body, now)
		if made.has("error"):
			return _rule_answer(made)
		changed.append(["world"])
		return {"status": 200, "data": {"armyGroup": LocalArmyGroups.view(made), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() in [3, 4] and parts[1] == "army-groups" and (parts.size() == 3 or parts[3] == "disband"):
		var result := LocalArmyGroups.update(self, world, int(parts[2]), body, now) if parts.size() == 3 else LocalArmyGroups.disband(world, int(parts[2]))
		if result.has("error"):
			return _rule_answer(result)
		changed.append(["world"])
		if parts.size() == 4:
			return {"status": 200, "data": {"ok": true, "serverTime": LocalTime.iso(now)}}
		return {"status": 200, "data": {"armyGroup": LocalArmyGroups.view(result), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] in ["move", "disband", "resupply", "store", "wagon-fort"]:
		var found := LocalArmies.find_army(world, int(parts[2]))
		if found.is_empty():
			return _fail(404, "not_found", "No such army")
		var moved: Dictionary
		match parts[3]:
			"move":
				# Only where it goes, and whether it joins a garrison there.
				var asked := {}
				for key in ["target", "villageId", "join", "crossIce"]:
					if body is Dictionary and body.has(key):
						asked[key] = body[key]
				moved = LocalArmies.move(self, world, found, asked, now)
			"disband":
				moved = LocalArmies.disband(self, world, found, now)
			"store":
				moved = LocalArmies.store_command(self, world, found, body, now)
			"wagon-fort":
				moved = LocalArmies.circle_wagons(self, world, found, now)
			_:
				moved = LocalArmies.resupply_command(self, world, found, now)
		if moved.has("error"):
			return _rule_answer(moved)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(moved), "serverTime": LocalTime.iso(now)}}
	# An army out in the field sets out on a raid or a strike (commands/
	# armies.ts armyExpeditionCommand).
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] in ["raid", "strike"]:
		var b: Dictionary = body if body is Dictionary else {}
		var valid: bool = (b.get("front") in ["north", "east", "south", "west"] and (b.get("depth") is int or b.get("depth") is float) and float(b.depth) == floorf(float(b.depth)) and float(b.depth) >= 1 and float(b.depth) <= 10) \
			if parts[3] == "raid" else ((b.get("waveId") is int or b.get("waveId") is float) and float(b.waveId) == floorf(float(b.waveId)) and float(b.waveId) > 0)
		if not valid:
			return _fail(400, "invalid_request", "Invalid request")
		var found := LocalArmies.find_army(world, int(parts[2]))
		if found.is_empty():
			return _fail(404, "not_found", "No such army")
		if found.ownerAccountId == null or int(found.ownerAccountId) != int(world.hostAccountId):
			return _fail(403, "forbidden", "Not your army")
		var sent := LocalRaids.expedition(self, world, found, {"waveId": int(b.waveId)} if parts[3] == "strike" else {"front": String(b.front), "depth": int(b.depth)}, now)
		if sent.has("error"):
			return _rule_answer(sent)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(sent), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "caravans" and parts[3] == "reroute":
		var caravan := LocalLogistics.find_caravan(world, int(parts[2]))
		if caravan.is_empty():
			return _fail(404, "not_found", "No such caravan")
		var turned := LocalLogistics.reroute(self, world, caravan, body if body is Dictionary else {}, now)
		if turned.has("error"):
			return _rule_answer(turned)
		changed.append(["world"])
		return {"status": 200, "data": {"caravan": LocalLogistics.caravan_view(turned), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] == "return-home":
		if not body is Dictionary or not body.get("returnHome") is bool:
			return _fail(400, "invalid_request", "Say whether they come home")
		var army := LocalArmies.set_return_home(self, world, int(parts[2]), bool(body.returnHome), now)
		if army.has("error"):
			return _rule_answer(army)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(army), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] == "maneuver":
		if not String(body.get("maneuver", "")) in LocalLines.ORDER:
			return _fail(400, "invalid_request", "Unknown maneuver")
		var army := LocalArmies.set_maneuver(world, int(parts[2]), String(body.maneuver))
		if army.has("error"):
			return _rule_answer(army)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(army), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] == "stance":
		if not String(body.get("stance", "")) in data.battle.stances:
			return _fail(400, "invalid_request", "Unknown stance")
		var army := LocalArmies.set_stance(world, int(parts[2]), String(body.stance))
		if army.has("error"):
			return _rule_answer(army)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(army), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] == "recall":
		var army := LocalArmies.recall(self, world, int(parts[2]), now)
		if army.has("error"):
			return _rule_answer(army)
		changed.append(["world"])
		return {"status": 200, "data": {"army": LocalArmies.army_view(army), "serverTime": LocalTime.iso(now)}}
	# A fort's buildings and tearing one down (commands/armies.ts
	# buildInFortCommand, tearDownFortCommand).
	if (method == "POST" and parts.size() == 4 and parts[1] == "forts" and parts[3] == "build") or (method == "DELETE" and parts.size() == 3 and parts[1] == "forts"):
		var plot: Variant = body.get("plot") if body is Dictionary else null
		var kind: Variant = body.get("kind") if body is Dictionary else null
		if method == "POST" and not (plot is String and kind is String and plot.length() >= 1 and plot.length() <= 16 and kind.length() >= 1 and kind.length() <= 40):
			return _fail(400, "invalid_request", "Invalid request")
		var fort := LocalArmies.find_fort(world, int(parts[2]))
		if fort.is_empty():
			return _fail(404, "not_found", "No such fort")
		if fort.ownerAccountId == null or int(fort.ownerAccountId) != int(world.hostAccountId):
			return _fail(403, "forbidden", "Not your fort")
		var done := LocalForts.tear_down(world, fort) if method == "DELETE" else LocalForts.build(self, world, fort, plot, kind, now)
		if done.has("error") or done.has("missing"):
			return _rule_answer(done)
		changed.append(["world"])
		if method == "DELETE":
			return {"status": 200, "data": {"serverTime": LocalTime.iso(now)}}
		changed.append(["village", fort.villageId])
		return {"status": 200, "data": {"fort": LocalArmies.fort_view(fort), "serverTime": LocalTime.iso(now)}}
	if method == "PUT" and parts.size() == 4 and parts[1] in ["villages", "forts"] and parts[3] == "army-floor":
		# How low its grain may fall for armies (null: the default).
		var grain: Variant = body.get("grain", 0) if body is Dictionary and body.has("grain") else -1
		if not (grain == null or ((grain is int or grain is float) and float(grain) >= 0 and float(grain) <= 10000000)):
			return _fail(400, "invalid_request", "Say how much grain to keep")
		var floor_value: Variant = null if grain == null else floori(float(grain))
		if parts[1] == "villages":
			var target := find_village(world, int(parts[2]))
			if target.is_empty():
				return _fail(404, "not_found", "Village %s not found" % parts[2])
			if target.ownerAccountId == null or int(target.ownerAccountId) != int(world.hostAccountId):
				return _fail(403, "forbidden", "Not your village")
			target.state.armyFloor = floor_value
			changed.append(["village", target.id])
			return {"status": 200, "data": {"armyFloor": floor_value, "serverTime": LocalTime.iso(now)}}
		var fort := LocalArmies.find_fort(world, int(parts[2]))
		if fort.is_empty():
			return _fail(404, "not_found", "No such fort")
		if fort.ownerAccountId == null or int(fort.ownerAccountId) != int(world.hostAccountId):
			return _fail(403, "forbidden", "Not your fort")
		fort.armyFloor = floor_value
		changed.append(["world"])
		return {"status": 200, "data": {"fort": LocalArmies.fort_view(fort), "serverTime": LocalTime.iso(now)}}
	if method == "POST" and parts.size() == 4 and parts[1] == "armies" and parts[3] in ["home", "respond", "hero", "general", "merge", "split"]:
		var army := LocalArmies.find_army(world, int(parts[2]))
		if army.is_empty():
			return _fail(404, "not_found", "No such army")
		var b: Dictionary = body if body is Dictionary else {}
		var done: Dictionary
		match parts[3]:
			"home":
				if not (b.get("villageId") is int or b.get("villageId") is float) or float(b.villageId) < 1:
					return _fail(400, "invalid_request", "Say which settlement")
				done = LocalArmies.set_home(self, world, army, int(b.villageId))
			"respond":
				if not b.get("respond") is bool:
					return _fail(400, "invalid_request", "Say whether they answer battles")
				done = LocalArmies.set_respond(army, bool(b.respond))
			"hero":
				if not b.get("join") is bool:
					return _fail(400, "invalid_request", "Say whether the hero joins")
				done = LocalArmies.army_hero(self, world, army, bool(b.join), now)
			"general":
				var gid: Variant = b.get("generalId", -1) if b.has("generalId") else -1
				if not (gid == null or ((gid is int or gid is float) and float(gid) >= 1)):
					return _fail(400, "invalid_request", "Say which general")
				done = LocalArmies.army_general(self, world, army, null if gid == null else int(gid), now)
			"merge":
				if not (b.get("armyId") is int or b.get("armyId") is float) or float(b.armyId) < 1:
					return _fail(400, "invalid_request", "Say which army")
				done = LocalArmies.merge_armies(self, world, army, int(b.armyId), now)
			_:
				if not b.get("units") is Dictionary:
					return _fail(400, "invalid_request", "Say who goes")
				done = LocalArmies.split_army(self, world, army, b, now)
		if done.has("error"):
			return _rule_answer(done)
		changed.append(["world"])
		if parts[3] == "split":
			return {"status": 200, "data": {"army": LocalArmies.army_view(done.army), "split": LocalArmies.army_view(done.split), "serverTime": LocalTime.iso(now)}}
		return {"status": 200, "data": {"army": LocalArmies.army_view(done), "serverTime": LocalTime.iso(now)}}
	if parts.size() >= 4 and parts[1] == "villages" and method == "POST":
		var village := find_village(world, int(parts[2]))
		if village.is_empty():
			return _fail(404, "not_found", "Village %s not found" % parts[2])
		if int(village.ownerAccountId) != int(world.hostAccountId):
			return _fail(403, "forbidden", "Not your village")
		var action := "/".join(parts.slice(3))
		if action == "orders" or action.begins_with("orders/"):
			return _order_command(world, village, parts, body, now, changed)
		if parts.size() == 5 and parts[3] == "shipyards":
			var yard := LocalEvents.pay(self, world, village, int(parts[4]), now)
			if yard.has("error"):
				return _rule_answer(yard)
			changed.append(["village", village.id])
			changed.append(["world"])
			return {"status": 200, "data": world_view(world, now)}
		if action == "abandon":
			var gone := LocalLogistics.abandon_village(self, world, village, now)
			if gone.has("error"):
				return _rule_answer(gone)
			changed.append(["world"])
			return {"status": 200, "data": world_view(world, now)}
		# Only the village commands refuse ruins (ownVillageCommand); armies,
		# forts, roads and bridges go out from them all the same.
		if village.ruin != null and not action in ["rebuild", "armies", "raids", "strike", "forts", "supply-points", "crossings", "roads", "walls", "walls/tear", "terraform"]:
			return _fail(400, "rule", "%s lies in ruins; rebuild it first" % village.name)
		var result: Dictionary
		var step := ""
		# What the answer carries besides the village: [key, value].
		var extra: Array = []
		match action:
			"build":
				result = _queue_build(world, village, body, now)
				step = "build"
			"train":
				result = _train(world, village, body, now)
				step = "train"
			"train/cancel":
				var index: Variant = body.get("index")
				if not (index is float or index is int) or float(index) != floorf(float(index)) or float(index) < 0 or float(index) > 99:
					return _fail(400, "invalid_request", "Say which training to call off")
				result = _cancel_training(world, village, int(index), now)
				if result.has("refund"):
					extra = ["refund", result.refund]
			"outposts":
				result = _claim_outpost(world, village, body, now)
				step = "outpost"
			"outposts/abandon":
				result = LocalVillage.abandon_outpost(data, village.state, LocalVillage.outpost_plot(Vector2i(int(body.get("q", 0)), int(body.get("r", 0)))), now, world.speed)
				if not result.has("error"):
					result = {"state": result}
			"maneuver":
				if not String(body.get("maneuver", "")) in LocalLines.ORDER:
					return _fail(400, "invalid_request", "Unknown maneuver")
				var moved: Dictionary = village.state.duplicate(true)
				moved.maneuver = String(body.maneuver)
				result = {"state": moved}
			"stance":
				if not String(body.get("stance", "")) in data.battle.stances:
					return _fail(400, "invalid_request", "Unknown stance")
				var stanced: Dictionary = village.state.duplicate(true)
				stanced.stance = String(body.stance)
				result = {"state": stanced}
			"sally":
				# Out of the walls for the battle under way (commands/village.ts sallyCommand).
				var fought: Variant = null
				for b in world.battles:
					if fought == null and b.status == "ongoing" and b.get("waveId") != null and b.get("villageId") != null and int(b.villageId) == int(village.id):
						fought = b
				if fought == null:
					return _fail(400, "rule", "No horde is fighting at this village")
				if fought.setup.get("wall") == null or int(fought.setup.wall.integrity) <= 0:
					return _fail(400, "rule", "No walls stand between you and the horde")
				if fought.setup.get("sally", false):
					return _fail(400, "rule", "The garrison is already outside the walls")
				var out: Dictionary = fought.setup.duplicate(true)
				out.sally = true
				fought.setup = out
				result = {"state": village.state}
			"rename":
				var name := String(body.get("name", "")).strip_edges()
				if name == "" or name.length() > 32:
					return _fail(400, "invalid_request", "Give the town a name of 1 to 32 letters")
				village.name = name
				result = {"state": village.state}
			"research":
				result = LocalResearch.start_research(self, world, village, String(body.get("tech", "")), now)
				if result.has("research"):
					extra = ["research", LocalResearch.research_view(result.research)]
			"research/fund":
				result = LocalResearch.fund(self, world, village, now)
				if result.has("research"):
					extra = ["research", LocalResearch.research_view(result.research)]
			"rebuild":
				result = LocalResearch.rebuild(self, world, village, now)
			"build/cancel":
				var target: Variant = body.get("targetLevel")
				if not body.get("plot") is String or not (target is float or target is int) or float(target) != floorf(float(target)) or float(target) < 1:
					return _fail(400, "invalid_request", "Give a plot and a level")
				result = LocalVillage.cancel_build(data, village.state, String(body.plot), int(target), now)
				if result.has("refund"):
					extra = ["refund", result.refund]
					# The Embers its levels took come back in full.
					var kept := {}
					for item in result.state.queue:
						kept["%s:%d" % [item.plot, int(item.targetLevel)]] = true
					for item in village.state.queue:
						if not kept.has("%s:%d" % [item.plot, int(item.targetLevel)]):
							var back := int(data.buildings.buildings.get(item.building, {}).get("embers", 0))
							world.embers = int(world.embers) + back
							if back > 0:
								result.embersChanged = true
					for item in result.moved:
						schedule(world, int(item.completesAt), "build_complete", {"villageId": village.id, "plot": item.plot, "building": item.building, "targetLevel": item.targetLevel})
			"demolish":
				var plot := String(body.get("plot", ""))
				if not RegEx.create_from_string("^([fc]\\d{1,2}|w|t\\d{1,2})$").search(plot):
					return _fail(400, "invalid_request", "Give a plot")
				var standing: Variant = village.state.plots.get(plot, {}).get("building")
				result = LocalVillage.demolish(data, village.state, plot, now, world.speed)
				if result.has("refund"):
					extra = ["refund", result.refund]
					# Settled before the village changes (an Academy torn down).
					if data.buildings.buildings.get(standing, {}).get("research") != null:
						LocalResearch.settle_points(self, world, int(village.ownerAccountId), now)
					# A Shrine torn down: its god's blessing goes.
					if data.buildings.buildings.get(standing, {}).get("deities") != null and village.ownerAccountId != null:
						village.state = result.state
						refresh_bonuses(world, int(village.ownerAccountId), now, changed)
						result = {"state": village.state, "refund": result.refund}
			"deity":
				var picked := LocalVillage.pick_deity(data, village.state, String(body.get("deity", "")))
				if picked.has("error"):
					return _rule_answer(picked)
				# Turning to another god takes the group's Embers.
				var cost := int(picked.embers)
				if cost > 0:
					if int(world.embers) < cost:
						return _rule_answer(LocalVillage.rule("Turning to another god takes %d Svarog's Ember; you have %d" % [cost, int(world.embers)]))
					world.embers = int(world.embers) - cost
					changed.append(["world"])
				village.state = picked.state
				if village.ownerAccountId != null:
					refresh_bonuses(world, int(village.ownerAccountId), now, changed)
				result = {"state": village.state}
			"market/trade":
				var give := String(body.get("give", ""))
				var get_ := String(body.get("get", ""))
				var amount: Variant = body.get("amount")
				if not give in LocalVillage.KINDS or not get_ in LocalVillage.KINDS or not (amount is float or amount is int) or float(amount) != floorf(float(amount)) or float(amount) < 1:
					return _fail(400, "invalid_request", "Give two resources and an amount")
				# Villages joined to it by roads trade the better (commands/village.ts tradeCommand).
				var others: Array = world.villages.filter(func(v: Dictionary) -> bool: return v.get("ruin") == null and v.get("refuge") != true and v.ownerAccountId != null) \
					.map(func(v: Dictionary) -> Vector2i: return Vector2i(int(v.q), int(v.r)))
				var connected := LocalLand.road_connected(LocalHordes.land_of(world).roads.keys(), Vector2i(int(village.q), int(village.r)), others)
				result = LocalVillage.trade(data, village.state, give, get_, int(amount), now, connected)
				if result.has("got"):
					extra = ["got", result.got]
			"market/sell":
				result = LocalHeroCommands.sell_gear(self, world, village, String(body.get("item", "")), now)
			"dismiss":
				var units: Variant = body.get("units")
				if not units is Dictionary:
					return _fail(400, "invalid_request", "Say who to dismiss")
				var picked := {}
				for unit in units:
					if int(units[unit]) > 0:
						picked[unit] = int(units[unit])
				if picked.is_empty():
					return _fail(400, "rule", "Say who to dismiss")
				for unit in picked:
					if not data.units.units.has(unit):
						return _fail(400, "rule", "Unknown unit \"%s\"" % unit)
				result = {"state": LocalVillage.leave_garrison(data, village.state, picked, now, world.speed)}
				if result.state.has("error"):
					return _rule_answer(result.state)
			"generals":
				var given := String(body.get("name", "")) if body is Dictionary and body.get("name") is String else ""
				if given.strip_edges().length() > 32:
					return _fail(400, "invalid_request", "A general's name is at most 32 letters")
				result = LocalGenerals.recruit(self, world, village, now, given)
				if result.has("general"):
					extra = ["general", LocalGenerals.view(data, result.general)]
			"scout":
				result = LocalScouting.send_scouts(self, world, village, body, now)
				if result.has("mission"):
					extra = ["mission", LocalScouting.mission_view(result.mission)]
					step = "scout"
			"scout/ruins":
				result = LocalScouting.search_ruins(self, world, village, body, now)
				if result.has("search"):
					extra = ["search", LocalScouting.ruin_search_view(result.search)]
			"found":
				result = LocalScouting.found_village(self, world, village, body, now)
				if result.has("expedition"):
					extra = ["expedition", LocalScouting.expeditions_view({"expeditions": [result.expedition]})[0]]
			"armies", "raids", "strike", "forts", "supply-points", "crossings", "roads", "walls", "walls/tear", "terraform":
				return _field_command(world, village, action, body, now, changed)
			"smith":
				result = LocalSmithing.start(self, world, village, body if body is Dictionary else {}, now)
				if result.has("work"):
					extra = ["smithWork", result.work]
			"caravans", "caravans/fetch", "caravans/merchant":
				if action == "caravans/merchant":
					result = LocalLogistics.merchant_caravan(self, world, village, body if body is Dictionary else {}, now)
				else:
					result = LocalLogistics.send_caravan(self, world, village, body, now) if action == "caravans" else LocalLogistics.fetch_from_vault(self, world, village, body, now)
				if result.has("caravan"):
					extra = ["caravan", LocalLogistics.caravan_view(result.caravan)]
					step = result.get("onboarding", "")
			_:
				return _fail(501, "local", "Not in single player yet")
		if result.has("error") or result.has("missing"):
			return _rule_answer(result)
		village.state = result.state
		changed.append(["village", village.id])
		# The group's Embers changed (a Shrine's level queued or called off).
		if result.get("embersChanged", false):
			changed.append(["world"])
		if action in ["research", "research/fund", "rebuild", "caravans", "caravans/fetch", "caravans/merchant", "scout", "scout/ruins", "found", "market/sell", "generals", "smith"]:
			changed.append(["world"])
		if step != "":
			onboarding_step(world, int(village.ownerAccountId), step, now, changed)
		var answer := {"village": village_view(world, village), "serverTime": LocalTime.iso(now)}
		if not extra.is_empty():
			answer[extra[0]] = extra[1]
		return {"status": 200, "data": answer}
	return _fail(501, "local", "Not in single player yet")


## Standing orders: place one (answering the village and the order after
## its first run), or cancel one.
func _order_command(world: Dictionary, village: Dictionary, parts: PackedStringArray, body: Dictionary, now: int, changed: Array) -> Dictionary:
	changed.append(["village", village.id])
	changed.append(["world"])
	if parts.size() == 4:
		var order := LocalOrders.place(self, world, village, body, now)
		if order.has("error"):
			return _rule_answer(order)
		return {"status": 200, "data": {"village": village_view(world, village), "order": LocalOrders.order_view(order), "serverTime": LocalTime.iso(now)}}
	if parts.size() == 6 and parts[5] == "cancel":
		var done := LocalOrders.cancel(world, village, int(parts[4]))
		if done.has("error"):
			return _rule_answer(done)
		return {"status": 200, "data": {"ok": true, "serverTime": LocalTime.iso(now)}}
	return _fail(404, "not_found", "No such route")


## Commands that answer with what they made rather than the village
## (commands/armies.ts): an army, a fort, or the world for a road or bridge.
func _field_command(world: Dictionary, village: Dictionary, action: String, body: Dictionary, now: int, changed: Array) -> Dictionary:
	var result: Dictionary
	match action:
		"armies":
			result = LocalArmies.send_army(self, world, village, body, now)
		"raids":
			if not body is Dictionary or not String(body.get("front", "")) in ["north", "east", "south", "west"] or not body.get("units") is Dictionary:
				return _fail(400, "invalid_request", "Say where the raid goes and who goes")
			if body.get("stance") != null and not String(body.stance) in data.battle.stances:
				return _fail(400, "invalid_request", "Unknown stance")
			result = LocalRaids.start(self, world, village, body, now)
		"strike":
			if not body is Dictionary or not body.get("waveId") is float and not body.get("waveId") is int or not body.get("units") is Dictionary:
				return _fail(400, "invalid_request", "Say which horde to strike and who goes")
			if body.get("stance") != null and not String(body.stance) in data.battle.stances:
				return _fail(400, "invalid_request", "Unknown stance")
			result = LocalRaids.start_strike(self, world, village, body, now)
		"forts", "supply-points":
			result = LocalArmies.build_fort(self, world, village, Vector2i(int(body.get("q", 0)), int(body.get("r", 0))), now, "supply" if action == "supply-points" else "fort")
		"crossings", "roads":
			var a: Dictionary = body.get("a", {})
			var b: Dictionary = body.get("b", {})
			var from := Vector2i(int(a.get("q", 0)), int(a.get("r", 0)))
			var to := Vector2i(int(b.get("q", 0)), int(b.get("r", 0)))
			result = LocalArmies.build_crossing(self, world, village, from, to, now) if action == "crossings" else LocalArmies.build_road(self, world, village, from, to, now)
		"walls", "walls/tear":
			var a: Dictionary = body.get("a", {})
			var b: Dictionary = body.get("b", {})
			var from := Vector2i(int(a.get("q", 0)), int(a.get("r", 0)))
			var to := Vector2i(int(b.get("q", 0)), int(b.get("r", 0)))
			var bank: Variant = Vector2i(int(body.bank.get("q", 0)), int(body.bank.get("r", 0))) if body.get("bank") is Dictionary else null
			if action == "walls/tear":
				result = LocalEdgeWalls.tear_down(world, village, from, to, bank)
			elif not String(body.get("kind", "")) in ["wall", "gate"]:
				return _fail(400, "invalid_request", "Say which: a wall or a gatehouse")
			else:
				result = LocalEdgeWalls.build(self, world, village, from, to, String(body.kind), now, bank)
		"terraform":
			if not body is Dictionary or not (body.get("q") is float or body.get("q") is int) or not (body.get("r") is float or body.get("r") is int) or not body.get("action") is String:
				return _fail(400, "invalid_request", "Say where and what")
			var toward: Variant = null
			if body.get("toward") is Dictionary:
				toward = Vector2i(int(body.toward.get("q", 0)), int(body.toward.get("r", 0)))
			result = LocalTerraform.start(self, world, village, Vector2i(int(body.q), int(body.r)), String(body.action), now, toward)
	if result.has("error") or result.has("missing"):
		return _rule_answer(result)
	changed.append(["village", village.id])
	changed.append(["world"])
	match action:
		"armies", "raids", "strike":
			return {"status": 200, "data": {"army": LocalArmies.army_view(result), "serverTime": LocalTime.iso(now)}}
		"forts", "supply-points":
			return {"status": 200, "data": {"fort": LocalArmies.fort_view(result), "serverTime": LocalTime.iso(now)}}
	return {"status": 200, "data": world_view(world, now)}


func _queue_build(world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var order := {}
	if body.get("plot"):
		order.plot = String(body.plot)
	if body.get("building"):
		order.building = String(body.building)
	# What the land allows: water beside the village, hills under it.
	var site := LocalVillage.village_site(world.hexes, world.rivers, Vector2i(int(village.q), int(village.r)))
	var result := LocalVillage.queue_build(data, village.state, order, now, world.speed, site)
	# Some levels take the group's Svarog's Embers too (the Shrine).
	if result.has("state"):
		var def: Dictionary = data.buildings.buildings.get(result.queued.building, {})
		var embers := int(def.get("embers", 0))
		if embers > 0:
			if int(world.embers) < embers:
				return LocalVillage.rule("Every level of the %s takes %d Svarog's Ember; you have %d" % [def.name, embers, int(world.embers)])
			world.embers = int(world.embers) - embers
			result.embersChanged = true
	if result.has("state"):
		var q: Dictionary = result.queued
		schedule(world, int(q.completesAt), "build_complete", {"villageId": village.id, "plot": q.plot, "building": q.building, "targetLevel": q.targetLevel})
	return result


func _train(world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var owned: int = world.villages.filter(func(v: Dictionary) -> bool: return int(v.ownerAccountId) == int(village.ownerAccountId)).size()
	var unit := String(body.get("unit", ""))
	var full := LocalSlots.check(data, LocalSlots.of(data, world, int(village.ownerAccountId)), unit, int(body.get("count", 0)))
	if not full.is_empty():
		return full
	var member := member_of(world, int(village.ownerAccountId))
	var result := LocalVillage.queue_training(data, village.state, unit, int(body.get("count", 0)), now, world.speed, owned, int(member.get("bought", {}).get(unit, 0)))
	if result.has("state") and data.units.units.get(unit, {}).get("costStep") != null:
		add_bought(member, unit, int(result.batch.count))
	if result.has("state"):
		schedule(world, LocalVillage.batch_completes_at(result.batch), "training_complete", {"villageId": village.id})
	return result


## commands/village.ts cancelTrainingCommand.
func _cancel_training(world: Dictionary, village: Dictionary, index: int, now: int) -> Dictionary:
	var owned: int = world.villages.filter(func(v: Dictionary) -> bool: return int(v.ownerAccountId) == int(village.ownerAccountId)).size()
	var member := member_of(world, int(village.ownerAccountId))
	var settled := LocalVillage.complete_training(village.state, now)
	var unit := String(settled.training[index].unit) if index < settled.training.size() else ""
	var result := LocalVillage.cancel_training(data, village.state, index, now, world.speed, owned, int(member.get("bought", {}).get(unit, 0)))
	if result.has("state"):
		if data.units.units.get(unit, {}).get("costStep") != null:
			add_bought(member, unit, -int(result.batch.count))
		for item in result.moved:
			schedule(world, LocalVillage.batch_completes_at(item), "training_complete", {"villageId": village.id})
	return result


func _claim_outpost(world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var cell := Vector2i(int(body.get("q", 0)), int(body.get("r", 0)))
	var terrain: Variant = world.hexes.get(LocalLand.key(cell))
	if terrain == null:
		return LocalVillage.rule("That hex is not on the map")
	if LocalArmies.site_at(world, cell).get("status") == "unexplored":
		return LocalVillage.rule("An ancient site lies there")
	var taken := {}
	for other in world.villages:
		taken[LocalLand.key(Vector2i(other.q, other.r))] = true
		for plot in LocalVillage.outpost_plots(other.state.plots):
			taken[LocalLand.key(LocalVillage.outpost_hex(plot))] = true
	var home := Vector2i(village.q, village.r)
	var site := {"cell": cell, "terrain": terrain, "home": home, "taken": taken,
		"road": LocalLand.road_link(data, LocalHordes.land_of(world).roads, cell, home, LocalHordes.land_of(world).damaged, world.hexes)}
	var result := LocalVillage.claim_outpost(data, village.state, site, now, world.speed)
	if result.has("state"):
		var q: Dictionary = result.queued
		schedule(world, int(q.completesAt), "build_complete", {"villageId": village.id, "plot": q.plot, "building": q.building, "targetLevel": q.targetLevel})
	return result


## A player of the world (world_members).
func member_of(world: Dictionary, account_id: int) -> Dictionary:
	for m in world.members:
		if int(m.accountId) == account_id:
			return m
	return {}


## db/worlds.ts addBought: a unit bought that grows dearer.
func add_bought(member: Dictionary, unit: String, count: int) -> void:
	if member.is_empty():
		return
	if not member.has("bought"):
		member.bought = {}
	# (A negative count: some died; it never falls below 0.)
	member.bought[unit] = maxi(0, int(member.bought.get(unit, 0)) + count)


func find_village(world: Dictionary, id: int) -> Dictionary:
	for v in world.villages:
		if int(v.id) == id:
			return v
	return {}


## The first time a player does a getting-started step (scheduler/onboarding.ts).
func onboarding_step(world: Dictionary, account_id: int, step: String, now: int, changed: Array) -> void:
	if world.status != "running":
		return
	for member in world.members:
		if int(member.accountId) == account_id and not member.onboarding.has(step):
			for s in data.onboarding.steps:
				if s.id == step:
					member.onboarding[step] = LocalTime.iso(now)
					LocalInbox.tell(self, world, account_id, {"kind": "onboarding", "tier": "digest", "title": "Done: {step}",
						"body": "Claim its reward from the quest card.", "vars": {"step": s.title}}, now)
					changed.append(["world"])


func _claim_onboarding(world: Dictionary, step: String, now: int, changed: Array) -> Dictionary:
	var member: Dictionary = world.members[0]
	var def: Dictionary = {}
	for s in data.onboarding.steps:
		if s.id == step:
			def = s
	if def.is_empty():
		return LocalVillage.rule("Unknown step \"%s\"" % step)
	if not member.onboarding.has(step):
		return LocalVillage.rule("\"%s\" is not done yet" % def.title)
	if member.onboardingClaimed.has(step):
		return LocalVillage.rule("That reward is already claimed")
	member.onboardingClaimed[step] = LocalTime.iso(now)
	var village_id: Variant = reward(world, int(member.accountId), def.reward, now, changed)
	var finale := false
	var all_claimed: bool = data.onboarding.steps.all(func(s: Dictionary) -> bool: return member.onboardingClaimed.has(s.id))
	if all_claimed and not member.onboardingClaimed.has("finale"):
		member.onboardingClaimed["finale"] = LocalTime.iso(now)
		reward(world, int(member.accountId), data.onboarding.finale.reward, now, changed)
		finale = true
	changed.append(["world"])
	return {"villageId": village_id, "finale": finale}


## scheduler/onboarding.ts skipOnboarding: every step and the finale done
## and claimed; a share of what was unclaimed now, and a building to hold it.
func _skip_onboarding(world: Dictionary, now: int, changed: Array) -> Dictionary:
	var member: Dictionary = world.members[0]
	var sum := {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	var any := false
	var defs: Array = data.onboarding.steps.map(func(s: Dictionary) -> Dictionary: return {"id": s.id, "reward": s.reward})
	defs.append({"id": "finale", "reward": data.onboarding.finale.reward})
	for def in defs:
		if def.id != "finale" and not member.onboarding.has(def.id):
			member.onboarding[def.id] = LocalTime.iso(now)
		if member.onboardingClaimed.has(def.id):
			continue
		member.onboardingClaimed[def.id] = LocalTime.iso(now)
		any = true
		for kind in sum:
			sum[kind] += int(def.reward[kind])
	if not any:
		return LocalVillage.rule("There is nothing left of the tutorial to skip")
	var amounts := {}
	for kind in sum:
		amounts[kind] = floori(float(sum[kind]) * float(data.onboarding.skip.share))
	# The building first, so the stores are bigger when the reward lands.
	var building: Variant = null
	var home: Dictionary = {}
	for v in world.villages:
		if int(v.ownerAccountId) == int(member.accountId) and v.ruin == null and (home.is_empty() or v.id < home.id):
			home = v
	if not home.is_empty():
		var raised := LocalVillage.grant_building(data, home.state, String(data.onboarding.skip.building), int(data.onboarding.skip.level), now, world.speed)
		if not raised.is_empty():
			home.state = raised
			building = data.onboarding.skip.building
	var village_id: Variant = reward(world, int(member.accountId), amounts, now, changed)
	changed.append(["world"])
	return {"villageId": village_id, "reward": amounts, "building": building}


func _iso_or_null(at: Variant) -> Variant:
	return LocalTime.iso(int(at)) if at != null else null


## A reward, all of it, to the player's first standing village.
func reward(world: Dictionary, account_id: int, amounts: Dictionary, now: int, changed: Array) -> Variant:
	var home: Dictionary = {}
	for v in world.villages:
		if int(v.ownerAccountId) == account_id and v.ruin == null and (home.is_empty() or v.id < home.id):
			home = v
	if home.is_empty():
		return null
	var ledger := LocalLedger.settle(home.state.ledger, now)
	for kind in LocalLedger.KINDS:
		ledger.amounts[kind] = float(ledger.amounts[kind]) + float(amounts[kind])
	home.state.ledger = ledger
	changed.append(["village", home.id])
	return home.id


static func _fail(status: int, error: String, message: String) -> Dictionary:
	return {"status": status, "data": {"error": error, "message": message}}


## A rule broken, or resources short, as the server answers them.
static func _rule_answer(result: Dictionary) -> Dictionary:
	if result.has("missing"):
		var parts: PackedStringArray = []
		for kind in LocalLedger.KINDS:
			parts.append("\"%s\":%s" % [kind, _js_number(result.missing[kind])])
		return {"status": 400, "data": {"error": "insufficient_resources", "message": "Insufficient resources: missing {%s}" % ",".join(parts), "missing": result.missing}}
	match String(result.get("kind", "rule")):
		"not_found":
			return _fail(404, "not_found", String(result.error))
		"invalid":
			return _fail(400, "invalid_request", String(result.error))
		"local":
			return _fail(501, "local", String(result.error))
	return _fail(400, "rule", String(result.error))


## A number as JavaScript prints it: whole numbers bare, others in the
## shortest form that reads back as the same number.
static func _js_number(value: Variant) -> String:
	var f := float(value)
	if f == floorf(f) and absf(f) < 1e15:
		return str(int(f))
	return String.num_scientific(f)


# --- Scheduler (scheduler/world.ts drainWorld) ---------------------------------

## Runs the world's pending events due by `until`, oldest first, one at a
## time (a handler may schedule an earlier one).
func drain(world: Dictionary, until: int, changed: Array) -> int:
	var processed := 0
	# Worlds saved before daily map events: the next day's planned.
	LocalEvents.ensure(self, world, until)
	LocalSeasons.ensure(self, world, until)
	LocalEnemySettlements.ensure(self, world, until)
	LocalPrune.ensure(self, world, until)
	# A finished run (won or lost) stands still.
	while processed < 10000 and not world.status in ["won", "lost"]:
		var next: Dictionary = {}
		for e in world.events:
			if e.status == "pending" and int(e.dueAt) <= until and (next.is_empty() or int(e.dueAt) < int(next.dueAt) or (int(e.dueAt) == int(next.dueAt) and e.id < next.id)):
				next = e
		if next.is_empty():
			break
		var handler := Callable(self, "_on_" + String(next.type))
		# Not ported yet (no handler, or a handler that answers false): the
		# server would run it; here it waits, and the world stops at it.
		if not handler.is_valid():
			break
		as_stored(world)
		var ran: Variant = handler.call(world, next, changed)
		if ran is bool and not ran:
			break
		next.status = "done"
		processed += 1
	world.events = world.events.filter(func(e: Dictionary) -> bool: return e.status == "pending")
	return processed


func _on_build_complete(world: Dictionary, event: Dictionary, changed: Array) -> void:
	var p: Dictionary = event.payload
	var village := find_village(world, int(p.villageId))
	if village.is_empty() or village.ruin != null:
		return
	var plot: String = p.get("plot", "")
	var shrine: bool = data.buildings.buildings.get(p.building, {}).get("deities") != null
	# Cancelled, or moved up (a later event of its own finishes it).
	if not village.state.queue.any(func(item: Dictionary) -> bool: return item.plot == plot and int(item.targetLevel) == int(p.targetLevel) and int(item.completesAt) == int(event.dueAt)):
		return
	# An Academy's level changes what research comes in from now on.
	if data.buildings.buildings.get(p.building, {}).get("research") != null and village.ownerAccountId != null:
		LocalResearch.settle_points(self, world, int(village.ownerAccountId), int(event.dueAt))
	var done := LocalVillage.complete_build(data, village.state, plot, int(p.targetLevel), int(event.dueAt), world.speed)
	if done.has("error"):
		return
	village.state = done
	# A Shrine's new level: its god's blessing grows in all the owner's villages.
	if shrine and village.ownerAccountId != null:
		refresh_bonuses(world, int(village.ownerAccountId), int(event.dueAt), changed)
	var def: Variant = data.buildings.buildings.get(p.building)
	var big: bool = p.building == "elder_hall" or int(p.targetLevel) >= int(data.notifications.bigBuildLevel)
	LocalInbox.tell(self, world, village.ownerAccountId, {"kind": "build_done", "tier": "push" if big else "digest",
		"title": "{building} level {level} in {village}", "body": "Finished. Your build queue may have room for more." if big else "Finished.",
		"vars": {"building": def.name if def != null else p.building, "level": int(p.targetLevel), "village": village.name}}, int(event.dueAt))
	var cell := LocalVillage.outpost_hex(plot)
	if cell != Vector2i.MAX and int(p.targetLevel) == 1:
		LocalHordes.outpost_standing(self, world, {"villageId": village.id, "plot": plot, "cell": cell}, int(event.dueAt))
	changed.append(["village", village.id])


## What the server keeps as jsonb, in the order it reads back in
## (LocalStore): run before each event and request, as the server loads
## its rows afresh for each.
func as_stored(world: Dictionary) -> void:
	for v in world.villages:
		v.state = LocalStore.stored(v.state)
		v.ruin = LocalStore.stored(v.ruin)
	for w in world.waves:
		w.composition = LocalStore.stored(w.composition)
		w.initial = LocalStore.stored(w.initial)
	for b in world.battles:
		for key in ["setup", "attackerInitial", "defenderInitial", "rounds", "loot", "decision"]:
			b[key] = LocalStore.stored(b[key])
	for c in world.camps:
		c.units = LocalStore.stored(c.units)
		c.reward = LocalStore.stored(c.get("reward"))
	for c in world.caravans:
		for key in ["cargo", "carriedBack", "escort", "ambush"]:
			c[key] = LocalStore.stored(c[key])
	for a in world.armies:
		a.units = LocalStore.stored(a.units)
		a.loot = LocalStore.stored(a.loot)
	for s in world.sites:
		s.guardians = LocalStore.stored(s.guardians)
	for l in world.leaders:
		l.skills = LocalStore.stored(l.skills)
	for h in world.heroes:
		h.skills = LocalStore.stored(h.skills)
		h.gear = LocalStore.stored(h.gear)
	world.bridge = LocalStore.stored(world.bridge)
	for y in world.get("shipyards", []):
		y.raiders = LocalStore.stored(y.raiders)
	for o in world.orders:
		o.spec = LocalStore.stored(o.spec)


func _on_wave_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_wave_arrive(self, world, event, changed)


func _on_wave_disperse(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_wave_disperse(self, world, event, changed)


func _on_battle_round(world: Dictionary, event: Dictionary, changed: Array) -> bool:
	return LocalBattles.on_battle_round(self, world, event, changed)


func _on_wave_raze(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_wave_raze(self, world, event, changed)


func _on_village_rebuilt(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_village_rebuilt(self, world, event, changed)


func _on_outpost_raid(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_outpost_raid(self, world, event, changed)


func _on_supply_raid(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_supply_raid(self, world, event, changed)


func _on_camp_grow(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_camp_grow(self, world, event, changed)


func _on_research_complete(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalResearch.on_research_complete(self, world, event, changed)


func _on_smith_done(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalSmithing.on_smith_done(self, world, event, changed)


func _on_caravan_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalLogistics.on_caravan_arrive(self, world, event, changed)


func _on_caravan_return(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalLogistics.on_caravan_return(self, world, event, changed)


func _on_caravan_ambush(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalLogistics.on_caravan_ambush(self, world, event, changed)


func _on_vault_upgrade(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalLogistics.on_vault_upgrade(self, world, event, changed)


func _on_hero_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalHeroCommands.on_hero_arrive(self, world, event, changed)


func _on_general_ready(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalGenerals.on_general_ready(self, world, event, changed)


func _on_general_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalGenerals.on_general_arrive(self, world, event, changed)



func _on_army_hunger(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_army_hunger(self, world, event, changed)


func _on_army_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	var army := LocalArmies.find_army(world, int(event.payload.armyId))
	var due: bool = not army.is_empty() and army.status == "marching" and int(army.arrivesAt) == int(event.dueAt)
	var group: Variant = army.get("groupId") if due else null
	LocalArmies.on_army_arrive(self, world, event, changed)
	# An army marching to join an army group joins it once it stands.
	if group != null:
		LocalArmyGroups.join_group(self, world, army, int(event.dueAt))


func _on_season_turn(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalSeasons.on_season_turn(self, world, event, changed)


func _on_group_check(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmyGroups.on_group_check(self, world, event, changed)


func _on_army_return(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_army_return(self, world, event, changed)


func _on_field_intercept(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_field_intercept(self, world, event, changed)


func _on_fort_work_done(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalForts.on_work_done(self, world, event, changed)


func _on_fort_complete(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_fort_complete(self, world, event, changed)


func _on_fort_check(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_fort_check(self, world, event, changed)


func _on_road_built(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_road_built(self, world, event, changed)


func _on_enemy_found(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEnemySettlements.on_enemy_found(self, world, event, changed)


func _on_enemy_works(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEnemySettlements.on_enemy_works(self, world, event, changed)


func _on_enemy_watch(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEnemyForces.on_enemy_watch(self, world, event, changed)


func _on_enemy_patrol(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEnemyForces.on_enemy_patrol(self, world, event, changed)


func _on_band_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEnemyForces.on_band_arrive(self, world, event, changed)


func _on_edge_wall_built(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEdgeWalls.on_edge_wall_built(self, world, event, changed)


func _on_wall_breach(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEdgeWalls.on_wall_breach(self, world, event, changed)


func _on_terraform_done(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalTerraform.on_done(self, world, event, changed)


func _on_fire_spread(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalTerraform.on_fire_spread(self, world, event, changed)


func _on_crossing_built(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_crossing_built(self, world, event, changed)


func _on_raid_stage(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalRaids.on_raid_stage(self, world, event, changed)


func _on_site_explored(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalArmies.on_site_explored(self, world, event, changed)


func _on_scout_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalScouting.on_scout_arrive(self, world, event, changed)


func _on_scout_return(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalScouting.on_scout_return(self, world, event, changed)


func _on_map_event(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEvents.on_map_event(self, world, event, changed)


func _on_world_prune(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalPrune.on_world_prune(self, world, event, changed)


func _on_map_event_end(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEvents.on_map_event_end(self, world, event, changed)


func _on_shipyard_raid(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEvents.on_shipyard_raid(self, world, event, changed)


func _on_shipyard_done(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalEvents.on_shipyard_done(self, world, event, changed)


func _on_ruin_search(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalScouting.on_ruin_search(self, world, event, changed)


func _on_settlers_arrive(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalScouting.on_settlers_arrive(self, world, event, changed)


func _on_settlers_return(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalScouting.on_settlers_return(self, world, event, changed)


func _on_hero_quest(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalHeroCommands.on_hero_quest(self, world, event, changed)


func _on_orders_check(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalOrders.on_orders_check(self, world, event, changed)


func _on_order_march(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalOrders.on_order_march(self, world, event, changed)


func _on_bridge_raised(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBridgeCommands.on_bridge_raised(self, world, event, changed)


func _on_ritual_check(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBridgeCommands.on_ritual_check(self, world, event, changed)


func _on_hero_recover(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalBattles.on_hero_recover(self, world, event, changed)


func _on_wave_spawn(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalHordes.on_wave_spawn(self, world, event, changed)


func _on_wave_warning(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalInbox.on_wave_warning(self, world, event, changed)


func _on_daily_digest(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalInbox.on_daily_digest(self, world, event, changed)


func _on_training_complete(world: Dictionary, event: Dictionary, changed: Array) -> void:
	var village := find_village(world, int(event.payload.villageId))
	if village.is_empty():
		return
	var done: Array = village.state.training.filter(func(b: Dictionary) -> bool: return LocalVillage.batch_completes_at(b) <= int(event.dueAt))
	village.state = LocalVillage.complete_training(village.state, int(event.dueAt))
	# Those trained for an army group march to it; the others on to the
	# owner's rally point, if one is set.
	LocalArmyGroups.group_trained(self, world, village, done, int(event.dueAt))
	LocalArmies.rally_trained(self, world, village, done.filter(func(b: Dictionary) -> bool: return b.get("group") == null), int(event.dueAt))
	changed.append(["village", village.id])
	changed.append(["world"])


# --- Views (api/views.ts) -----------------------------------------------------

func world_view(world: Dictionary, now: int) -> Dictionary:
	var waves: Array = []
	var forecasts := _forecasts(world)
	for w in world.waves:
		if not w.status in ["dispersed", "defeated", "settled"]:
			waves.append(_wave_view(w, forecasts.get(w.id, {})))
	waves.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.index < b.index or (a.index == b.index and a.id < b.id))
	var heroes: Array = []
	for h in world.heroes:
		heroes.append(_hero_view(world, h, now))
	var sites: Array = []
	for s in world.sites:
		sites.append({"id": s.id, "kind": s.kind, "q": s.q, "r": s.r, "status": s.status,
			"guardians": _total(s.guardians) if s.guardiansSeen else null, "exploredBy": s.exploredBy, "find": s.find,
			"exploredAt": LocalTime.iso(s.exploredAt) if s.exploredAt != null else null,
			"hard": s.get("hard", false), "endsAt": LocalTime.iso(s.endsAt) if s.get("endsAt") != null else null, "quest": s.get("quest")})
	var members: Array = []
	for m in world.members:
		var settled: Variant = m.get("researchSettledAt")
		members.append({"accountId": m.accountId, "displayName": m.displayName, "clan": m.clan, "heroKind": m.heroKind,
			"onboarding": m.onboarding, "onboardingClaimed": m.onboardingClaimed, "bought": m.get("bought", {}),
			"rallyVillageId": m.get("rallyVillageId"), "rallyFortId": m.get("rallyFortId"), "merchantReadyAt": _iso_or_null(m.get("merchantReadyAt")), "smithing": m.get("smithing", {}), "smithWork": m.get("smithWork"), "mercyUntil": _iso_or_null(m.get("mercyUntil")), "mercyPower": m.get("mercyPower"), "caretakerSince": _iso_or_null(m.get("caretakerSince")), "embers": int(world.embers), "armySlots": LocalSlots.of(data, world, int(m.accountId)), "ruinSearchReadyAt": _iso_or_null(LocalScouting.ruin_search_ready_at(self, world, m.accountId)), "research": {"points": m.get("researchPoints", 0), "perHour": LocalResearch.research_rate(self, world, int(m.accountId)),
				"settledAt": LocalTime.iso(settled) if settled != null else null}})
	var villages: Array = []
	for v in world.villages:
		villages.append(village_view(world, v))
	var hexes: Array = _hexes_view(world)
	var rivers: Array = []
	for e in world.rivers:
		var ab := _ordered(e.a, e.b)
		rivers.append([ab[0].x, ab[0].y, ab[1].x, ab[1].y, e.crossing, e.size])
	var by_ends := func(a: Array, b: Array) -> bool:
		for i in 4:
			if a[i] != b[i]:
				return a[i] < b[i]
		return false
	rivers.sort_custom(by_ends)
	var roads: Array = []
	for e in world.roads:
		var ab := _ordered(e.a, e.b)
		var row: Array = [ab[0].x, ab[0].y, ab[1].x, ab[1].y, e.status, int(e.get("level", 1))]
		if e.get("damaged", false):
			row.append(true)
		roads.append(row)
	roads.sort_custom(by_ends)
	return {
		"id": world.id, "name": world.name, "status": world.status, "inviteCode": null, "speed": world.speed,
		"maxPlayers": world.maxPlayers, "hostAccountId": world.hostAccountId, "startedAt": LocalTime.iso(world.startedAt),
		"sanctity": world.sanctity, "embers": world.embers, "hatred": world.get("hatred", {}).duplicate(), "blessings": LocalBlessings.view(world), "difficulty": world.difficulty, "pvp": false, "quietHours": _quiet_window(world),
		"ritualAt": LocalTime.iso(world.ritualAt) if world.ritualAt != null else null,
		"endedAt": LocalTime.iso(world.endedAt) if world.endedAt != null else null,
		"members": members, "villages": villages, "waves": waves, "scouting": LocalScouting.missions_view(self, world), "ruinSearches": LocalScouting.ruin_searches_view(world), "battles": _battles_view(world), "raids": _raids_view(world),
		"expeditions": LocalScouting.expeditions_view(world),
		"research": LocalResearch.entries(world).map(LocalResearch.research_view), "heroes": heroes, "generals": world.generals.map(func(g: Dictionary) -> Dictionary: return LocalGenerals.view(data, g)), "leaders": LocalHordes.leaders_view(data, world), "orders": world.orders.map(LocalOrders.order_view), "armies": LocalArmies.armies_view(world), "armyGroups": LocalArmyGroups.views(world), "forts": world.forts.map(LocalArmies.fort_view), "camps": _camps_view(world), "sites": sites,
		"lore": world.lore.map(func(l: Dictionary) -> Dictionary:
			return {"scroll": l.scroll, "accountId": l.accountId, "siteId": l.siteId, "foundAt": LocalTime.iso(l.foundAt)}),
		"achievements": LocalAchievements.view(world),
		"shipyards": world.get("shipyards", []).map(LocalEvents.shipyard_view),
		"bridge": world.bridge, "fear": _fear_view(world), "delegations": [], "delegationLog": [], "run": LocalBridgeCommands.run_summary(world),
		"caravans": LocalLogistics.caravans_view(world), "vault": LocalLogistics.vault_view(data, world.vault),
		"bounties": [],
		"map": {"radius": world.radius, "activeFronts": world.activeFronts, "hexes": hexes, "rivers": rivers, "roads": roads, "walls": LocalEdgeWalls.view(world), "terraforms": LocalTerraform.view(world), "enemy": LocalEnemyLands.view(data, world), "settlements": LocalEnemySettlements.view(data, world, now), "bands": LocalEnemyForces.view(data, world, now)},
		"serverTime": LocalTime.iso(now),
	}


func village_view(world: Dictionary, village: Dictionary) -> Dictionary:
	var s: Dictionary = village.state
	var queue: Array = []
	for item in s.queue:
		queue.append({"plot": item.plot, "building": item.building, "targetLevel": item.targetLevel,
			"startsAt": LocalTime.iso(item.startsAt), "completesAt": LocalTime.iso(item.completesAt)})
	var training: Array = []
	for b in s.training:
		training.append({"unit": b.unit, "count": b.count, "startsAt": LocalTime.iso(b.startsAt), "perUnitMs": b.perUnitMs,
			"completesAt": LocalTime.iso(int(b.startsAt) + int(b.count) * int(b.perUnitMs)), "group": b.get("group")})
	return {
		"id": village.id, "worldId": world.id, "ownerAccountId": village.ownerAccountId, "name": village.name, "q": village.q, "r": village.r,
		"plots": s.plots.duplicate(true), "levels": s.levels.duplicate(), "queue": queue, "garrison": s.garrison.duplicate(),
		"away": s.away.duplicate(), "stance": s.stance, "maneuver": s.get("maneuver", "encircle"), "besieged": s.besieged, "adminUpkeep": s.adminUpkeep,
		"bonuses": s.bonuses.duplicate(), "armyFloor": s.get("armyFloor"), "ruin": village.ruin, "refuge": village.refuge == true,
		"training": training,
		"resources": {"amounts": s.ledger.amounts, "ratesPerHour": s.ledger.ratesPerHour, "capacity": s.ledger.capacity,
			"settledAt": LocalTime.iso(s.ledger.settledAt)},
	}


## The quiet hours as the server shows them (db/worlds.ts quietWindow), or
## null for none.
static func _quiet_window(world: Dictionary) -> Variant:
	var start: Variant = world.get("quietStart")
	var end: Variant = world.get("quietEnd")
	if start == null or end == null or int(start) == int(end):
		return null
	return {"start": int(start), "end": int(end), "utcOffsetMinutes": int(world.get("quietUtcOffset", 0))}


## Where each scheduled wave is expected to go, by wave id: its march
## planned as at spawn from today's villages and fear (scheduler/waves.ts
## forecastMarches).
func _forecasts(world: Dictionary) -> Dictionary:
	var out := {}
	var scheduled: Array = world.waves.filter(func(w: Dictionary) -> bool: return w.status == "scheduled")
	if scheduled.is_empty():
		return out
	var land := LocalHordes.land_of(world)
	var villages: Array = []
	for v in world.villages:
		if v.ruin == null:
			villages.append({"id": v.id, "q": v.q, "r": v.r})
	var fear := LocalHordes.fear_of(self, world)
	for w in scheduled:
		var march := LocalHordes.plan_march(data, LocalLand.frozen_land(land, LocalIce.ice_until(data, world, int(w.spawnAt))), w, villages, int(world.seed), int(w.spawnAt), world.speed, fear, null, LocalHordes.outpost_sites(world))
		if not march.is_empty():
			out[w.id] = LocalHordes.hold_for_quiet(world, int(w.spawnAt), march)
	return out


func _wave_view(w: Dictionary, forecast := {}) -> Dictionary:
	var path: Variant = null
	if w.path != null:
		path = []
		for step in w.path:
			path.append([step.q, step.r, step.atMs])
	return {"id": w.id, "index": w.index, "front": w.front, "status": w.status, "threat": w.threat, "spawnAt": LocalTime.iso(w.spawnAt),
		"spawn": w.spawn, "targetVillageId": w.targetVillageId, "path": path,
		"arrivesAt": LocalTime.iso(w.arrivesAt) if w.arrivesAt != null else null,
		"endsAt": LocalTime.iso(w.endsAt) if w.endsAt != null else null,
		"rampageEndsAt": LocalTime.iso(w.rampageEndsAt) if w.rampageEndsAt != null else null,
		"struck": w.struck, "ritual": w.ritual, "leaderId": w.leaderId, "hatred": float(w.get("hatred", 0.0)), "bandOf": w.get("bandOf"), "errand": w.get("errand"),
		"forecast": null if forecast.is_empty() else {
			"spawn": {"q": forecast.spawn.x, "r": forecast.spawn.y}, "targetVillageId": forecast.targetVillageId,
			"path": forecast.path.map(func(step: Dictionary) -> Array: return [step.q, step.r, step.atMs]),
			"arrivesAt": LocalTime.iso(int(forecast.arrivesAt))}}


func _hero_view(world: Dictionary, h: Dictionary, now: int) -> Dictionary:
	return {
		"accountId": h.accountId, "kind": h.kind, "name": h.name, "status": h.status, "villageId": h.villageId, "armyId": h.armyId,
		"level": h.level, "xp": h.xp, "xpToNext": null if int(h.level) >= int(data.heroes.maxLevel) else LocalHeroes.xp_to_next(data, int(h.level)),
		"skillPoints": h.skillPoints, "skills": h.skills, "gear": h.gear, "inventory": h.inventory, "bonuses": LocalHeroes.hero_bonuses(data, h),
		"path": h.path.map(func(st: Dictionary) -> Array: return [st.q, st.r, st.atMs]) if h.path != null else null,
		"departsAt": h.departsAt, "arrivesAt": h.arrivesAt, "woundedUntil": h.woundedUntil, "quest": h.quest,
		"offers": quest_offers(world, h, now),
		"armyQuest": LocalHeroCommands.army_quest_of(world, int(h.accountId)),
	}


## The quests a hero is offered now (scheduler/quests.ts heroQuestOffers).
func quest_offers(world: Dictionary, hero: Dictionary, now: int) -> Array:
	if world.status != "running":
		return []
	# Leading an army standing in the field, with no army quest on: army quests.
	if hero.status == "with_army":
		if hero.armyId == null or LocalArmies.find_army(world, int(hero.armyId)).status != "stationed":
			return []
		if LocalHeroCommands.army_quest_of(world, int(hero.accountId)) != null:
			return []
		return LocalHeroes.army_quest_offers(data, world, hero, now, hero.questsDone)
	if hero.villageId == null:
		return []
	var home: Dictionary = {}
	for v in world.villages:
		if v.id == hero.villageId:
			home = v
	var fronts: Array = []
	# Each front with a horde yet to set out, and how much the front hates already.
	var next_of := {}
	for w in world.waves:
		if w.status != "scheduled" or w.get("bandOf") != null:
			continue
		if not w.front in fronts:
			fronts.append(w.front)
		var first: Variant = next_of.get(w.front)
		if first == null or int(w.spawnAt) < int(first.spawnAt) or (int(w.spawnAt) == int(first.spawnAt) and int(w.id) < int(first.id)):
			next_of[w.front] = w
	fronts.sort()
	var hatred := {}
	for front in next_of:
		hatred[front] = LocalHordes.front_hatred(world, String(front))
	var sites: Array = []
	for s in world.sites:
		if s.status == "unexplored" and _total(s.guardians) == 0:
			sites.append({"id": s.id, "q": s.q, "r": s.r})
	var owned: Array = hero.inventory + hero.gear.values()
	var gear_left: bool = data.heroes.items.keys().any(func(item: String) -> bool: return not item in owned)
	var quest_world := {"seed": world.seed, "speed": world.speed, "startedAt": world.startedAt, "fronts": fronts, "hatred": hatred, "sites": sites, "gearLeft": gear_left}
	return LocalHeroes.quest_offers(data, quest_world, hero, Vector2i(home.q, home.r), now, hero.questsDone)


## [q, r, terrain] for every map hex, in the order the server reads them
## (db/worlds.ts loadHexes), built once per world (again after terraforming).
func forget_hexes_view(world: Dictionary) -> void:
	_hex_views.erase(int(world.id))


func _hexes_view(world: Dictionary) -> Array:
	var id := int(world.id)
	if _hex_views.has(id) and _hex_views[id].size() == world.hexes.size():
		return _hex_views[id]
	var hexes: Array = []
	for key in world.hexes:
		var parts: PackedStringArray = key.split(",")
		hexes.append([int(parts[0]), int(parts[1]), world.hexes[key]])
	hexes.sort_custom(func(a: Array, b: Array) -> bool: return a[1] < b[1] or (a[1] == b[1] and a[0] < b[0]))
	_hex_views[id] = hexes
	return hexes


## Ongoing battles and the ten latest, newest first (api/views.ts).
func _battles_view(world: Dictionary) -> Array:
	var battles: Array = world.battles.duplicate()
	battles.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		if (a.status == "ongoing") != (b.status == "ongoing"):
			return a.status == "ongoing"
		if int(a.startedAt) != int(b.startedAt):
			return int(a.startedAt) > int(b.startedAt)
		return int(a.id) > int(b.id))
	var out: Array = []
	for battle in battles.slice(0, 10):
		var wave: Dictionary = find_wave(world, int(battle.waveId)) if battle.waveId != null else {}
		var now: Dictionary
		if wave.is_empty():
			# A camp's numbers after the assault: its start minus what fell.
			var left: Dictionary = battle.attackerInitial.duplicate()
			for r in battle.rounds:
				for unit in r.attackerLosses:
					left[unit] = int(left.get(unit, 0)) - int(r.attackerLosses[unit])
			now = {}
			for unit in left:
				if int(left[unit]) > 0:
					now[unit] = left[unit]
		else:
			now = wave.composition
		var front: Variant = wave.front if not wave.is_empty() else null
		if battle.campId != null:
			for c in world.camps:
				if int(c.id) == int(battle.campId):
					front = c.front
		out.append({"id": battle.id, "front": front, "leaderId": wave.get("leaderId"), "waveId": battle.waveId, "campId": battle.campId,
			"siteId": battle.siteId, "villageId": battle.villageId, "q": battle.q, "r": battle.r, "setup": battle.setup, "status": battle.status,
			"round": battle.round, "attackerStance": battle.attackerStance, "attackerInitial": battle.attackerInitial, "attackerNow": now,
			"defenderInitial": battle.defenderInitial, "rounds": battle.rounds, "loot": battle.loot, "decision": battle.decision,
			"startedAt": LocalTime.iso(battle.startedAt), "endedAt": LocalTime.iso(battle.endedAt) if battle.endedAt != null else null})
	return out


func _raids_view(world: Dictionary) -> Array:
	var raids: Array = world.raids.duplicate()
	raids.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.at) > int(b.at) or (int(a.at) == int(b.at) and int(a.id) > int(b.id)))
	return raids.slice(0, 10).map(func(r: Dictionary) -> Dictionary:
		return {"id": r.id, "waveId": r.waveId, "villageId": r.villageId, "q": r.q, "r": r.r, "levelAfter": r.levelAfter, "at": LocalTime.iso(r.at)})


func _camps_view(world: Dictionary) -> Array:
	var out: Array = []
	for c in world.camps:
		if c.status == "active":
			out.append({"id": c.id, "kind": c.kind, "front": c.front, "q": c.q, "r": c.r, "size": _total(c.units), "waveId": c.waveId,
				"reward": c.get("reward"), "endsAt": LocalTime.iso(c.endsAt) if c.get("endsAt") != null else null, "quest": c.get("quest")})
	return out


## [q, r, fear], to a tenth.
func _fear_view(world: Dictionary) -> Array:
	var out: Array = []
	for key in world.fear:
		var parts: PackedStringArray = key.split(",")
		out.append([int(parts[0]), int(parts[1]), LocalWaves.js_round(float(world.fear[key]) * 10) / 10.0])
	out.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0] or (a[0] == b[0] and a[1] < b[1]))
	return out


static func _total(units: Dictionary) -> int:
	var n := 0
	for count in units.values():
		n += int(count)
	return n


## An edge's ends in the server's stored order (db/rivers.ts ordered).
static func _ordered(a: Vector2i, b: Vector2i) -> Array:
	return [a, b] if LocalLand.edge_key(a, b).begins_with(LocalLand.key(a) + "|") else [b, a]


# --- Saving -------------------------------------------------------------------

## Writes a world to the device (nothing when save_dir is "").
func save(world: Dictionary) -> void:
	if save_dir == "":
		return
	DirAccess.make_dir_recursive_absolute(save_dir)
	var file := FileAccess.open("%s/%d.json" % [save_dir, -int(world.id)], FileAccess.WRITE)
	if file:
		file.store_string(JSON.stringify(_encode(world)))


## Forgets a world and removes its save.
func delete_world(id: int) -> void:
	worlds.erase(id)
	_hex_views.erase(id)
	if save_dir != "":
		DirAccess.remove_absolute("%s/%d.json" % [save_dir, -id])


func _load_all() -> void:
	if save_dir == "" or not DirAccess.dir_exists_absolute(save_dir):
		return
	for file in DirAccess.get_files_at(save_dir):
		if not file.ends_with(".json"):
			continue
		var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string("%s/%s" % [save_dir, file]))
		if parsed is Dictionary:
			var world: Dictionary = _decode(parsed)
			# Worlds saved before part 4.
			world.merge({"leaders": [], "fear": {}, "camps": [], "battles": [], "raids": [], "research": [], "lore": [], "caravans": [],
				"armies": [], "forts": [], "missions": [], "expeditions": [], "orders": [], "notifications": [], "quietStart": null, "quietEnd": null, "quietUtcOffset": 0})
			world.next.merge({"leader": 1, "battle": 1, "camp": 1, "raid": 1, "caravan": 1, "army": 1, "fort": 1, "mission": 1, "expedition": 1, "order": 1,
				"notification": 1, "general": 1})
			# Worlds saved before army groups.
			world.merge({"armyGroups": []})
			world.next.merge({"armyGroup": 1})
			# Worlds saved before players counted what they bought.
			for m in world.members:
				m.merge({"bought": {}})
				# Worlds saved before rally points.
				m.merge({"rallyVillageId": null})
				# Worlds saved before rally forts.
				m.merge({"rallyFortId": null})
				# Worlds saved before merchant caravans.
				m.merge({"merchantReadyAt": null})
				# Worlds saved before the Blacksmith (migration 076).
				m.merge({"smithing": {}, "smithWork": null})
				# Worlds saved before Mokosh's mercy (migration 096).
				m.merge({"mercyUntil": null, "mercyPower": null})
				# Worlds saved before the caretaker (migration 097).
				m.merge({"lastSeenAt": null, "caretakerSince": null, "caretakerLog": {}})
			# Worlds saved before the difficulty titles (migration 075).
			world.difficulty = {"story": "baron", "normal": "baron", "hard": "viscount", "nightmare": "count"}.get(String(world.get("difficulty", "baron")), String(world.get("difficulty", "baron")))
			# Worlds saved before generals.
			world.merge({"generals": []})
			# Worlds saved before ruin searches.
			world.merge({"ruinSearches": []})
			world.next.merge({"ruinSearch": 1})
			# Worlds saved before shipyards.
			world.merge({"shipyards": []})
			# Worlds saved before terraforming.
			world.merge({"terraforms": []})
			world.next.merge({"shipyard": 1})
			for a in world.armies:
				# Armies from before their own stances: their village's.
				var home_village := find_village(world, int(a.homeVillageId))
				a.merge({"generalId": null, "stance": home_village.state.get("stance", "balanced") if not home_village.is_empty() else "balanced", "engagedUnits": null})
				# Armies from before supplies: fed by their home village.
				a.merge({"supply": null, "supplyAt": null, "hungrySince": null, "hungerAt": null})
				# Armies saved before wagon forts.
				a.merge({"wagonFortAt": null})
				# Armies saved before coming home once done, and before raids.
				a.merge({"returnHome": false, "raid": null})
			for e in world.rivers:
				e.merge({"builtBy": null, "completesAt": null})
			# Ruins from before their stores held the rebuild cost.
			for v in world.villages:
				if v.get("ruin") != null:
					v.state.ledger.capacity = LocalHorde.ruin_storage(data, v.state.ledger.capacity, v.ruin.plots)
			# Roads from before road levels: level 1, as fast as they were.
			for e in world.roads:
				e.merge({"level": 1})
			# Worlds saved before supply points and grain in forts.
			for f in world.forts:
				f.merge({"kind": "fort", "grain": 0.0})
				# Worlds saved before forts had buildings (migration 081).
				f.merge({"plots": LocalForts.starting_plots() if f.kind == "fort" else {}, "work": null})
				# Worlds saved before Fort Garrisons.
				f.merge({"defenders": {}})
			for c in world.caravans:
				c.merge({"destinationFortId": null})
			world.hexes = _by_row(world.hexes)
			for w in world.waves:
				w.merge({"initial": w.composition.duplicate()})
			# Worlds saved before hatred belonged to the front (migration
			# 058): what the hordes yet to set out hated moves to their front.
			if not world.has("hatred"):
				world.hatred = {}
				for w in world.waves:
					if w.status == "scheduled" and w.get("bandOf") == null and float(w.get("hatred", 0.0)) > 0:
						world.hatred[w.front] = float(world.hatred.get(w.front, 0.0)) + float(w.hatred)
						w.hatred = 0.0
			# Worlds saved on an older level scale (migrations 086 and 089).
			if int(world.get("levelScale", 1)) < LEVEL_SCALE:
				_rescale_levels(world)
			worlds[int(world.id)] = world


## db/upgrades.ts LEVEL_SCALE: 1 before the 20 levels became 10 (0.23), 2
## with each level two of the old ones, 3 with the levels giving what the
## first ten did again (0.24).
const LEVEL_SCALE := 3


## db/upgrades.ts upgradeLevelScale: a world saved on an older scale. From 1,
## its buildings, queued builds (and their events) and what its ruins held on
## ten levels; then, from 1 or 2, its rates and stores as the levels now give
## them.
func _rescale_levels(world: Dictionary) -> void:
	if int(world.get("levelScale", 1)) == 1:
		var compress := func(plots: Dictionary) -> void:
			for id in plots:
				plots[id].level = compressed_level(plots[id].get("building"), int(plots[id].level))
		for v in world.villages:
			compress.call(v.state.plots)
			v.state.levels = LocalVillage.levels_of(v.state.plots)
			for item in v.state.queue:
				item.targetLevel = compressed_level(item.building, int(item.targetLevel))
			if v.get("ruin") != null:
				compress.call(v.ruin.plots)
		for e in world.events:
			if e.status == "pending" and e.type == "build_complete":
				e.payload.targetLevel = compressed_level(e.payload.building, int(e.payload.targetLevel))
	world.levelScale = LEVEL_SCALE
	# Rates and stores as the levels now give them, from when each was last
	# settled (what came in before then came at the old rates).
	for v in world.villages:
		v.state = LocalVillage.with_bonuses(data, v.state, v.state.bonuses, int(v.state.ledger.settledAt), world.speed)
		# A ruin's stores still hold what rebuilding it costs.
		if v.get("ruin") != null:
			v.state.ledger.capacity = LocalHorde.ruin_storage(data, v.state.ledger.capacity, v.ruin.plots)


## The buildings whose 20 levels became 10 (db/upgrades.ts COMPRESSED_BUILDINGS).
const COMPRESSED_BUILDINGS := ["elder_hall", "woodcutter", "quarry", "farm", "iron_mine", "storehouse", "barracks", "stables", "shooting_range", "heroes_hall",
	"scout_lodge", "caravan_yard", "granary_temple", "stone_redoubt", "longhouse_hall", "wall", "archer_tower", "gate_tower", "ballista",
	"murder_holes", "ditch", "watchtower", "hospital", "masons_guild", "workers_huts", "grain_silo", "fisherman_hut", "blacksmith", "market"]


## An old level of `building` on the new scale (half, rounded up).
static func compressed_level(building: Variant, level: int) -> int:
	return ceili(level / 2.0) if building != null and String(building) in COMPRESSED_BUILDINGS else level


## Vector2i doesn't survive JSON: hexes are written as {"@hex": [q, r]}.
static func _encode(value: Variant) -> Variant:
	if value is Vector2i:
		return {"@hex": [value.x, value.y]}
	if value is Dictionary:
		var out := {}
		for k in value:
			out[k] = _encode(value[k])
		return out
	if value is Array:
		return value.map(_encode)
	return value


## JSON numbers come back as floats: whole ones become ints again.
static func _decode(value: Variant) -> Variant:
	if value is Dictionary:
		if value.size() == 1 and value.has("@hex"):
			return Vector2i(int(value["@hex"][0]), int(value["@hex"][1]))
		var out := {}
		for k in value:
			out[k] = _decode(value[k])
		return out
	if value is Array:
		return value.map(_decode)
	if value is float and value == floorf(value) and absf(value) < 9.0e15:
		return int(value)
	return value


func _on_caretaker_check(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalCaretaker.on_caretaker_check(self, world, event, changed)


func _on_caretaker_turn(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalCaretaker.on_caretaker_turn(self, world, event, changed)


func _on_mercy_end(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalMercy.on_mercy_end(self, world, event, changed)


func _on_army_ice(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalIce.on_army_ice(self, world, event, changed)


func _on_wave_ice(world: Dictionary, event: Dictionary, changed: Array) -> void:
	LocalIce.on_wave_ice(self, world, event, changed)
