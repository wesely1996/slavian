class_name LocalRaids
extends RefCounted
## Raids beyond the map's edge, as the server has them (sim/raids.ts,
## scheduler/raids.ts): an army marches to the edge on a front's side, then
## fights one stage every stageHours (raid_stage): `depth` field battles,
## then the siege of the front's stronghold, and comes home with what it
## carries.

const MASK := 0xffffffff


## sim/raids.ts raidEdge: the hex on the map's last ring, on the front's
## side, nearest `from` that an army can stand on (Vector2i.MAX: none).
static func raid_edge(data: Dictionary, terrain: Dictionary, radius: int, front: String, from: Vector2i) -> Vector2i:
	var cells: Array = []
	for cell in HexMath.ring(Vector2i.ZERO, radius):
		var type: Variant = terrain.get(LocalLand.key(cell))
		if type == null or type == "holy_city" or data.terrain.terrain[type].moveCost == null or LocalMapgen.front_of(cell) != front:
			continue
		cells.append(cell)
	cells.sort_custom(func(a: Vector2i, b: Vector2i) -> bool:
		var da := HexMath.distance(a, from)
		var db := HexMath.distance(b, from)
		if da != db:
			return da < db
		return a.x < b.x if a.x != b.x else a.y < b.y)
	return cells[0] if not cells.is_empty() else Vector2i.MAX


## sim/raids.ts raidStage: the field (in a seeded order) or, past `depth`,
## the stronghold, and the enemy there.
static func raid_stage(data: Dictionary, front: String, depth: int, stage: int, waves: int, seed_value: int, id: int, players: int) -> Dictionary:
	var rules: Dictionary = data.raids
	var lands: Dictionary = rules.fronts[front]
	var order: Array = range(lands.fields.size())
	var rng := LocalRng.new((seed_value ^ LocalRng.imul(id + 1, 0x5bd1e995) ^ 0x4a1d) & MASK)
	for i in range(order.size() - 1, 0, -1):
		var j := floori(rng.next() * (i + 1))
		var t: int = order[i]
		order[i] = order[j]
		order[j] = t
	var stronghold := stage > depth
	var size := float(rules.enemy.baseUnits) * pow(float(rules.enemy.growthPerStage), stage - 1) * pow(float(rules.enemy.growthPerWave), waves) \
		* (float(rules.stronghold.sizeFactor) if stronghold else 1.0)
	var enemy := LocalWaves.compose_wave(data, front, waves + stage, maxi(1, LocalWaves.js_round(size)), (seed_value ^ LocalRng.imul(id + 7, 0x27d4eb2f) ^ stage) & MASK, players)
	var field: Variant = null if stronghold else lands.fields[order[(stage - 1) % order.size()]]
	return {"stage": stage, "name": String(lands.stronghold) if stronghold else String(field.name), "stronghold": stronghold, "field": field, "enemy": enemy}


## sim/raids.ts raidBattle: the army attacks until one side breaks or the
## last round passes. {won, rounds, armyNow, enemyNow}.
## `champions`: its hero and general fighting in its ranks;
## `stats_without_hero`: its stats once the hero has fallen (the general in
## command). Also returns the champions that fell (fallen).
static func raid_battle(data: Dictionary, army: Dictionary, army_stats: Callable, army_stance: String, stage: Dictionary, front: String, seed_value: int, id: int,
		champions: Array = [], stats_without_hero: Callable = Callable(), lines: Variant = null, season := 1.0) -> Dictionary:
	var rules: Dictionary = data.raids
	var field: Variant = stage.field
	# Battering rams take the stronghold's walls off its defenders, a share each.
	var breach := 0.0
	for unit in army:
		breach += float(data.units.units.get(unit, {}).get("breach", 0.0)) * int(army[unit])
	var walls := 1.0 + float(rules.stronghold.walls) * maxf(0.0, 1.0 - breach) if stage.stronghold else 1.0
	var base := LocalBattle.enemy_stats(data, front)
	# The deeper, the tougher.
	var tough := 1.0 + float(rules.enemy.toughnessPerStage) * maxi(0, int(stage.stage) - 1)
	var enemy_at := func(unit: String) -> Dictionary:
		var s: Dictionary = base.call(unit).duplicate()
		s.attack = float(s.attack) * (float(field.enemy.attack) if field != null else 1.0) * tough
		s.defense = float(s.defense) * (float(field.enemy.defense) if field != null else 1.0) * walls * tough
		return s
	var fallen: Array = []
	var fighting: Array = champions.duplicate()
	var army_at := func(unit: String) -> Dictionary:
		var s: Dictionary = (stats_without_hero if "hero" in fallen and stats_without_hero.is_valid() else army_stats).call(unit).duplicate()
		s.attack = float(s.attack) * (float(field.army.attack) if field != null else 1.0)
		s.defense = float(s.defense) * (float(field.army.defense) if field != null else 1.0)
		return s
	var enemy_stance: String = rules.stronghold.stance if stage.stronghold else rules.fieldStance
	var army_now := army.duplicate()
	var enemy_now: Dictionary = stage.enemy.duplicate()
	var rounds: Array = []
	# Burning and poison carry from round to round.
	var afflictions := LocalBattle.no_afflictions()
	# Fought in lines; nobody maneuvers at a stronghold's walls.
	var line_state: Variant = null
	var setup: Variant = null
	if lines is Dictionary:
		setup = lines.duplicate()
		setup.still = stage.stronghold
	for round in range(1, int(data.battle.maxRounds) + 1):
		var result := LocalBattle.resolve_round(data, {"units": army_now, "stance": army_stance, "stats": army_at, "home": false, "champions": fighting},
			{"units": enemy_now, "stance": enemy_stance, "stats": enemy_at, "home": stage.stronghold}, LocalBattle.battle_rng(seed_value, id + 0x30000, round), afflictions,
			null, LocalLines.lines_for(setup, round, line_state) if setup != null else null, season)
		afflictions = result.afflictions
		line_state = result.lines.state if result.has("lines") else null
		for c in result.attackerFallen[0]:
			fallen.append(c)
		fighting = fighting.filter(func(c: Dictionary) -> bool: return not c.id in fallen)
		army_now = LocalCamps.subtract_units(army_now, result.attackerLosses)
		enemy_now = LocalCamps.subtract_units(enemy_now, result.defenderLosses)
		var entry := LocalLines.lines_log(result.get("lines"))
		entry.merge({"round": round, "attackerLosses": result.attackerLosses, "defenderLosses": result.defenderLosses,
			"attackerLeft": LocalBattle.total(army_now), "defenderLeft": LocalBattle.total(enemy_now)})
		rounds.append(entry)
		var outcome := LocalBattle.battle_outcome(data, {"round": round, "attackerStance": army_stance, "attackerInitial": army, "attackerNow": army_now,
			"defenderStance": enemy_stance, "defenderInitial": stage.enemy, "defenderNow": enemy_now})
		if outcome != "ongoing":
			return {"won": outcome == "raided", "rounds": rounds, "armyNow": army_now, "enemyNow": enemy_now, "fallen": fallen}
	return {"won": false, "rounds": rounds, "armyNow": army_now, "enemyNow": enemy_now, "fallen": fallen}


## sim/raids.ts strikeShare: the share of a scheduled horde gathered at its
## encampment `hours_early` game hours before it sets out.
static func strike_share(data: Dictionary, hours_early: float) -> float:
	var rules: Dictionary = data.raids.strike
	return 1.0 - (1.0 - float(rules.minShare)) * minf(1.0, maxf(0.0, hours_early) / float(rules.gatherHours))


## sim/raids.ts strikeStage: `share` of the horde's troops (at least one),
## behind its walls like a stronghold.
static func strike_stage(data: Dictionary, composition: Dictionary, share: float) -> Dictionary:
	var enemy := {}
	var units: Array = composition.keys()
	units.sort()
	for unit in units:
		var n := LocalWaves.js_round(float(composition[unit]) * share)
		if n > 0:
			enemy[unit] = n
	if LocalBattle.total(enemy) == 0:
		for unit in units:
			if int(composition[unit]) > 0:
				enemy[unit] = 1
				break
	return {"stage": 1, "name": String(data.raids.strike.name), "stronghold": true, "field": null, "enemy": enemy}


## sim/raids.ts raidCapacity: what an army can carry home.
static func capacity(data: Dictionary, units: Dictionary) -> float:
	var carry := 0.0
	for unit in units:
		var def: Dictionary = data.units.units.get(unit, {})
		var n := int(units[unit])
		if def.is_empty() or n <= 0:
			continue
		carry += float(def.carry) * n
	return carry


## sim/raids.ts raidLoot: what a battle won yields, more the deeper the
## battle (`stage`) and the more the front hates (`hatred`).
static func loot(data: Dictionary, front: String, kills: int, stronghold: bool, stage := 1, hatred := 0.0) -> Dictionary:
	var rules: Dictionary = data.raids
	var factor := float(data.enemies.fronts[front].personality.lootFactor) * (float(rules.north.resourceShare) if front == "north" else 1.0) \
		* (1.0 + float(rules.loot.perStage) * maxi(0, stage - 1)) * (1.0 + float(rules.loot.perHatred) * maxf(0.0, hatred))
	return LocalVillage.resources(func(k: String) -> int:
		return LocalWaves.js_round((float(rules.loot.perKill[k]) * kills + (float(rules.loot.stronghold[k]) if stronghold else 0.0)) * factor))


## sim/raids.ts carryHome: `gain` added to `carried` as far as `room` allows.
## The grain a battle won adds to the army's supply (sim/raids.ts
## raidSupplies): a share of its full supply, never past full.
static func supplies(data: Dictionary, army: Dictionary, stronghold: bool, at: int, world_speed: float) -> int:
	var share := float(data.raids.supplies.stronghold if stronghold else data.raids.supplies.field)
	return int(minf(LocalWaves.js_round(LocalSupply.full_supply(data, army.units) * share), LocalSupply.room(data, army, at, world_speed)))


static func carry_home(carried: Dictionary, gain: Dictionary, cap: float) -> Dictionary:
	var room := maxf(0.0, cap - LocalLogistics.total(carried))
	var out := {}
	for k in ["wood", "stone", "grain", "iron"]:
		var take := minf(room, float(gain[k]))
		room -= take
		out[k] = float(carried.get(k, 0)) + take
	return out


## sim/raids.ts northFinds: the kinds of rare find a battle won in the North
## turns up, by their chances.
static func north_finds(data: Dictionary, stronghold: bool, seed_value: int, id: int, stage: int) -> Array:
	var rules: Dictionary = data.raids.north
	var rng := LocalRng.new((seed_value ^ LocalRng.imul(id + 3, 0x1b873593) ^ LocalRng.imul(stage + 1, 0x85ebca6b)) & MASK)
	var factor := float(rules.strongholdFactor) if stronghold else 1.0
	var out: Array = []
	for type in ["gear", "scroll", "ember"]:
		if rng.next() < minf(1.0, float(rules.finds[type]) * factor):
			out.append(type)
	return out


## scheduler/raids.ts startRaid: an army from `village` off to raid a front.
static func start(server: LocalServer, world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var data := server.data
	var front := String(body.get("front", ""))
	var depth := int(body.get("depth", 0))
	if not front in world.activeFronts:
		return LocalVillage.rule("No enemy comes from that side in this world")
	if depth < 1 or depth > int(data.raids.maxDepth):
		return LocalVillage.rule("A raid goes 1 to %d fields deep" % int(data.raids.maxDepth))
	var edge := raid_edge(data, world.hexes, int(world.radius), front, Vector2i(village.q, village.r))
	if edge == Vector2i.MAX:
		return LocalVillage.rule("There is no way out to that side of the map")
	var army := LocalArmies.dispatch_army(server, world, {"homeVillageId": village.id, "targetVillageId": null, "targetHex": edge,
		"units": body.get("units", {}), "orders": "raid", "withHero": body.get("withHero", false), "generalId": body.get("generalId"),
		"stance": body.get("stance"), "at": now})
	if army.has("error") or army.has("missing"):
		return army
	army.raid = {"front": front, "depth": depth, "stage": 0, "battles": [], "finds": []}
	army.loot = {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	return army


## scheduler/raids.ts startStrike: an army from `village` off to strike a
## horde still gathering beyond the map's edge.
static func start_strike(server: LocalServer, world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var data := server.data
	var wave := server.find_wave(world, int(body.get("waveId", 0)))
	if wave.is_empty() or wave.get("bandOf") != null:
		return LocalVillage.rule("No such horde")
	if wave.status != "scheduled":
		return LocalVillage.rule("That horde has already set out")
	var front := String(wave.front)
	var edge := raid_edge(data, world.hexes, int(world.radius), front, Vector2i(village.q, village.r))
	if edge == Vector2i.MAX:
		return LocalVillage.rule("There is no way out to that side of the map")
	var army := LocalArmies.dispatch_army(server, world, {"homeVillageId": village.id, "targetVillageId": null, "targetHex": edge,
		"units": body.get("units", {}), "orders": "raid", "withHero": body.get("withHero", false), "generalId": body.get("generalId"),
		"stance": body.get("stance"), "at": now})
	if army.has("error") or army.has("missing"):
		return army
	army.raid = {"front": front, "depth": 0, "stage": 0, "battles": [], "finds": [], "waveId": wave.id}
	army.loot = {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	return army


## scheduler/raids.ts expedition: an army out in the field (or in a fort)
## sets out on a raid (`body` front, depth) or a strike (`body` waveId) from
## where it stands, to the map's edge on that side nearest to it.
static func expedition(server: LocalServer, world: Dictionary, army: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var data := server.data
	if army.status != "stationed" or army.targetVillageId != null:
		return LocalVillage.rule("Only an army standing out in the field or in a fort sets out from where it stands")
	if army.get("raid") != null:
		return LocalVillage.rule("They are on a raid already")
	if LocalBattle.total(LocalScouting.combatants(data, army.units)) == 0:
		return LocalVillage.rule("Scouts alone don't raid")
	var raid: Dictionary
	if body.has("waveId"):
		var wave := server.find_wave(world, int(body.waveId))
		if wave.is_empty() or wave.get("bandOf") != null:
			return LocalVillage.rule("No such horde")
		if wave.status != "scheduled":
			return LocalVillage.rule("That horde has already set out")
		raid = {"front": String(wave.front), "depth": 0, "stage": 0, "battles": [], "finds": [], "waveId": wave.id}
	else:
		var front := String(body.get("front", ""))
		var depth := int(body.get("depth", 0))
		if not front in world.activeFronts:
			return LocalVillage.rule("No enemy comes from that side in this world")
		if depth < 1 or depth > int(data.raids.maxDepth):
			return LocalVillage.rule("A raid goes 1 to %d fields deep" % int(data.raids.maxDepth))
		raid = {"front": front, "depth": depth, "stage": 0, "battles": [], "finds": []}
	var edge := raid_edge(data, world.hexes, int(world.radius), String(raid.front), Vector2i(int(army.targetQ), int(army.targetR)))
	if edge == Vector2i.MAX:
		return LocalVillage.rule("There is no way out to that side of the map")
	var moved := LocalArmies.move(server, world, army, {"target": {"q": edge.x, "r": edge.y}, "orders": "raid"}, now)
	if moved.has("error"):
		return moved
	moved.raid = raid
	moved.loot = {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	return moved


## scheduler/raids.ts reachEdge: it stands at the edge (beyond it) and the
## first battle comes one stage later (a strike's at once).
static func reach_edge(server: LocalServer, world: Dictionary, army: Dictionary, at: int) -> void:
	if army.get("raid") == null:
		LocalArmies.send_home(server, world, army, at)
		return
	var data := server.data
	# Its road into the front's lands: straight deeper, slower in fog.
	if army.raid.get("waveId") == null:
		var home := server.find_village(world, int(army.homeVillageId))
		var road: Variant = raid_road(data, LocalEnemyLands.army_land(data, world), world, Vector2i(int(army.targetQ), int(army.targetR)), String(army.raid.front),
			mini(int(army.raid.depth) + 1, data.enemyLands.bands.size()), LocalEnemyLands.sight_of(data, world, String(army.raid.front)),
			LocalEnemyForces.scouts_in(data, army.units), LocalArmies.army_speed(data, army.units, LocalVillage.village_bonuses(data, home.state)), float(world.speed))
		if road != null:
			var raid: Dictionary = army.raid.duplicate()
			raid.road = road
			raid.edgeAt = LocalTime.iso(at)
			raid.stageAt = stage_times(data, world, road, int(raid.depth))
			army.raid = raid
	army.status = "stationed"
	var delay: int = 0 if army.raid.get("waveId") != null else (int(army.raid.stageAt[0]) if army.raid.has("stageAt") else _stage_ms(data, world.speed))
	server.schedule(world, at + delay, "raid_stage", {"armyId": army.id, "stage": int(army.raid.stage) + 1})


## sim/raids.ts fogFactor.
static func fog_factor(data: Dictionary, scouts: int) -> float:
	var road: Dictionary = data.raids.road
	return 1.0 + (float(road.fogFactor) - 1.0) * maxf(0.0, 1.0 - float(road.scoutCut) * scouts)


## sim/raids.ts raidRoad: straight deeper into the front's lands, slower in fog (null: none).
static func raid_road(data: Dictionary, land: Dictionary, world: Dictionary, from: Vector2i, front: String, to_band: int, sight: int, scouts: int, hexes_per_hour: float, world_speed: float) -> Variant:
	if world.get("radius") == null:
		return null
	var lands: Array = LocalEnemyLands.of_world(data, world)
	var band_at := {}
	for e in lands:
		band_at[LocalLand.key(e.cell)] = int(e.band)
	var move_cost := LocalLand.move_cost_on(data, land)
	var fog := fog_factor(data, scouts)
	var cost := func(p: Vector2i, q: Vector2i) -> float:
		var c: float = move_cost.call(p, q)
		if c < 0.0:
			return -1.0
		return c * fog if int(band_at.get(LocalLand.key(q), 0)) > sight else c
	var goals: Array = []
	for i in lands.size():
		var e: Dictionary = lands[i]
		if e.front == front and int(e.band) == to_band and data.terrain.terrain[e.terrain].moveCost != null:
			goals.append({"cell": e.cell, "i": i, "d": HexMath.distance(e.cell, from)})
	goals.sort_custom(func(x: Dictionary, y: Dictionary) -> bool: return int(x.d) < int(y.d) or (int(x.d) == int(y.d) and int(x.i) < int(y.i)))
	for g in goals.slice(0, 8):
		var path: Variant = LocalLand.find_path(from, g.cell, cost, LocalLand.fastest_step(data, land))
		if path == null:
			continue
		var ms_per_cost := LocalTime.MS_PER_HOUR / hexes_per_hour / world_speed
		var at_ms := 0.0
		var steps: Array = []
		for i in path.size():
			if i > 0:
				at_ms += float(cost.call(path[i - 1], path[i])) * ms_per_cost
			steps.append({"q": path[i].x, "r": path[i].y, "atMs": maxi(i, LocalWaves.js_round(at_ms))})
		return steps
	return null


## sim/raids.ts raidStageTimes: battle i entering band i, the stronghold at the road's end.
static func stage_times(data: Dictionary, world: Dictionary, road: Array, depth: int) -> Array:
	var times: Array = []
	for stage in range(1, depth + 1):
		var at_ms := int(road[-1].atMs)
		for s in road:
			var band := LocalEnemyLands.band_of(data, Vector2i(int(s.q), int(s.r)), int(world.radius))
			if band >= stage:
				at_ms = int(s.atMs)
				break
		times.append(at_ms)
	times.append(int(road[-1].atMs))
	return times


static func _stage_ms(data: Dictionary, world_speed: float) -> int:
	return LocalWaves.js_round((float(data.raids.stageHours) * LocalTime.MS_PER_HOUR) / world_speed)


static func _waves_so_far(data: Dictionary, world: Dictionary, at: int) -> int:
	var last := -1
	for w in world.waves:
		if w.get("bandOf") == null and int(w.spawnAt) <= at:
			last = maxi(last, int(w.spawnAt))
	if last < 0:
		return 0
	return LocalWaves.wave_level(data, int(world.startedAt), float(world.speed), last) + 1


## A North find made concrete (scheduler/raids.ts pickFind): {} for none.
static func _pick_find(data: Dictionary, type: String, owned: Array, found: Array, seed_value: int) -> Dictionary:
	var rng := LocalRng.new(seed_value & MASK)
	if type == "ember":
		return {"kind": "ember"}
	if type == "gear":
		var items: Array = data.heroes.items.keys().filter(func(i: String) -> bool: return not i in owned)
		items.sort()
		return {"kind": "gear", "item": items[floori(rng.next() * items.size())]} if not items.is_empty() else {}
	var scrolls: Array = data.lore.scrolls.keys().filter(func(s: String) -> bool: return not s in found)
	scrolls.sort()
	return {"kind": "scroll", "scroll": scrolls[floori(rng.next() * scrolls.size())]} if not scrolls.is_empty() else {}


## scheduler/raids.ts raid_stage: the next battle of a raid.
static func on_raid_stage(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var data := server.data
	var p: Dictionary = event.payload
	var army := LocalArmies.find_army(world, int(p.armyId))
	if army.is_empty() or army.status != "stationed" or army.orders != "raid" or army.get("raid") == null or int(army.raid.stage) + 1 != int(p.stage):
		return
	var at := int(event.dueAt)
	changed.append(["world"])
	if army.raid.get("waveId") != null:
		_strike_battle(server, world, army, at)
		return
	var raid: Dictionary = army.raid
	var front := String(raid.front)
	var stage_no := int(p.stage)
	# Marching its road it sees a band past where it fights.
	if raid.has("stageAt"):
		var bands: int = data.enemyLands.bands.size()
		var seen := mini(bands, mini(stage_no, bands) + 1)
		var sight: Dictionary = world.get("enemySight", {})
		if int(sight.get(front, 0)) < seen:
			sight[front] = seen
			world.enemySight = sight
	var stage := raid_stage(data, front, int(raid.depth), stage_no, _waves_so_far(data, world, at), int(world.seed), int(army.id), world.members.size())
	var home := server.find_village(world, int(army.homeVillageId))
	var hero := LocalArmies.hero_with_army(world, int(army.id))
	var general := LocalGenerals.general_with_army(world, int(army.id))
	var bonuses := LocalArmies._led_bonuses(data, LocalVillage.village_bonuses(data, home.state), hero, general)
	var initial: Dictionary = army.units.duplicate()
	var fighters := LocalScouting.combatants(data, army.units)
	var succession := LocalArmies._led_bonuses(data, LocalVillage.village_bonuses(data, home.state), {}, general)
	var result := raid_battle(data, fighters, LocalScouting.with_intel(data, army.units, LocalBattle.player_stats(data, bonuses, false)),
		army.get("stance", "balanced"), stage, front, int(world.seed), int(army.id) * 8 + stage_no,
		LocalChampions.champions_of(data, hero, general, LocalVillage.village_bonuses(data, home.state)), LocalScouting.with_intel(data, army.units, LocalBattle.player_stats(data, succession, false)),
		{"attacker": LocalLines.command_of(data, String(army.get("maneuver", "encircle")), [{"hero": hero, "general": general}]), "defender": LocalLines.no_command()}, LocalSeasons.defense_at(data, world, at))
	var kills := LocalBattle.total(stage.enemy) - LocalBattle.total(result.enemyNow)
	var lost := LocalArmies._losses({"units": fighters}, result.armyNow)
	var after := LocalArmies.army_losses(server, world, army, lost, at)
	var carried: Dictionary = after.loot if after.get("loot") != null else {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	# The more the front hates (and the North, what the blessings set for good), the richer.
	var hatred := LocalHordes.front_hatred(world, front) + LocalBlessings.lasting_hatred(data, world, front)
	var taken := carry_home(carried, loot(data, front, kills, stage.stronghold, stage_no, hatred), capacity(data, after.units)) if result.won else carried
	# The enemy's stores feed it too.
	var fed := 0
	if result.won and LocalArmies.supplied(after):
		fed = supplies(data, after, stage.stronghold, at, world.speed)
		if fed > 0:
			LocalSupply.add(data, after, fed, at, world.speed)
	var battle := LocalArmies._assault_battle(world, {"waveId": null, "villageId": null, "q": army.targetQ, "r": army.targetR,
		"setup": {"raid": {"front": front, "name": stage.name, "stronghold": stage.stronghold, "stage": stage_no}},
		"attackerStance": data.raids.stronghold.stance if stage.stronghold else data.raids.fieldStance,
		"attackerInitial": stage.enemy, "defenderInitial": initial, "startedAt": at},
		{"rounds": result.rounds}, at, "cleared" if result.won else "repelled", taken if result.won else null)
	# Champions struck down fell; the others share the outcome.
	LocalChampions.fall(server, world, result.fallen, hero, general, army.homeVillageId, {"kills": kills, "battleId": battle.id, "at": at})
	if not hero.is_empty() and not "hero" in result.fallen:
		if not result.won:
			hero.villageId = army.homeVillageId
			hero.armyId = null
		LocalBattles.hero_after_battle(server, world, hero, {"kills": kills, "won": result.won, "battleId": battle.id, "at": at})
	if not general.is_empty() and not "general" in result.fallen:
		LocalGenerals.after_battle(server, world, general, {"kills": kills, "won": result.won, "at": at})
	var finds: Array = []
	if result.won:
		var amount := float(data.raids.hatred.perBattle) + (float(data.raids.hatred.stronghold) if stage.stronghold else 0.0)
		LocalHordes.anger_front(server, world, String(front), amount, at)
		# The North's stronghold sacked at the full depth: the Eye of Veles (a bridge quest).
		if front == "north" and stage.stronghold and int(army.raid.depth) == int(data.raids.maxDepth):
			LocalBattles.bridge_quest(server, world, "artifact", at)
		if stage.stronghold:
			LocalAchievements.achieve(server, world, army.ownerAccountId, "stronghold_sacked", at)
		if front == "north":
			var owner_hero: Dictionary = hero if not hero.is_empty() else (LocalArmies.hero_of(world, int(army.ownerAccountId)) if army.ownerAccountId != null else {})
			var kinds := north_finds(data, stage.stronghold, int(world.seed), int(army.id), stage_no)
			for i in kinds.size():
				var owned: Array = owner_hero.inventory + owner_hero.gear.values() if not owner_hero.is_empty() else []
				var picked := _pick_find(data, kinds[i], owned, LocalResearch.scrolls(world),
					int(world.seed) ^ LocalRng.imul(int(army.id) + 1, 0x9e3779b1) ^ (stage_no * 16 + i))
				if picked.is_empty():
					continue
				match String(picked.kind):
					"ember":
						world.embers = int(world.embers) + 1
						finds.append("a Svarog's Ember")
					"gear":
						if owner_hero.is_empty():
							continue
						owner_hero.inventory = owner_hero.inventory + [picked.item]
						finds.append(String(data.heroes.items.get(picked.item, {}).get("name", picked.item)))
					"scroll":
						world.lore.append({"scroll": picked.scroll, "accountId": army.ownerAccountId, "siteId": null, "foundAt": at})
						for member in world.members:
							server.refresh_bonuses(world, int(member.accountId), at, changed)
						finds.append("the scroll \"%s\"" % data.lore.scrolls.get(picked.scroll, {}).get("name", picked.scroll))
	var entry := {"stage": stage_no, "name": stage.name, "stronghold": stage.stronghold, "won": result.won, "battleId": battle.id, "kills": kills, "lost": LocalBattle.total(lost),
		"army": LocalBattle.total(fighters), "enemy": LocalBattle.total(stage.enemy), "rounds": result.rounds.size(),
		"loot": LocalVillage.resources(func(kind: String) -> float: return float(taken[kind]) - float(carried[kind])), "supplies": fed}
	var next_raid: Dictionary = raid.duplicate()
	next_raid.stage = stage_no
	next_raid.battles = raid.battles + [entry]
	next_raid.finds = raid.finds + finds
	after.raid = next_raid
	after.loot = taken
	var done: bool = not result.won or stage.stronghold or LocalBattle.total(LocalScouting.combatants(data, after.units)) == 0
	if done:
		LocalArmies.send_home(server, world, after, at)
	else:
		# Fed again: hunger comes at another time.
		if fed > 0:
			LocalArmies.plan_hunger(server, world, after, at)
		# Along its road: when it gets to the next band (or the stronghold).
		var due := at + _stage_ms(data, world.speed)
		if raid.has("stageAt") and raid.has("edgeAt"):
			due = maxi(at, LocalTime.parse(String(raid.edgeAt)) + int(raid.stageAt[stage_no]))
		server.schedule(world, due, "raid_stage", {"armyId": army.id, "stage": stage_no + 1})
	var found := " and %s" % ", ".join(finds) if not finds.is_empty() else ""
	var title := "Your raid was beaten at the {name}"
	var body := "It turns for home with {loot} resources; {lost} of its men fell."
	if result.won:
		title = "Your raid sacked the {name}" if stage.stronghold else "Your raid won the battle of the {name}"
		body = "It comes home with {loot} resources{found}." if stage.stronghold else "{kills} of the enemy fell; it carries {loot} resources{found} and marches on."
	LocalInbox.tell(server, world, army.ownerAccountId, {"kind": "battle_result", "tier": "push" if done else "digest", "title": title, "body": body,
		"vars": {"name": stage.name, "kills": kills, "loot": int(LocalLogistics.total(taken)), "found": found, "lost": LocalBattle.total(lost)}}, at)


## scheduler/raids.ts strikeBattle: the share of a gathering horde there by
## now, behind its walls. Its dead are gone from the horde; win or lose, the
## front's next horde hates the more. Then the army comes home.
static func _strike_battle(server: LocalServer, world: Dictionary, army: Dictionary, at: int) -> void:
	var data := server.data
	var raid: Dictionary = army.raid
	var wave := server.find_wave(world, int(raid.waveId))
	if wave.status != "scheduled":
		LocalArmies.send_home(server, world, army, at)
		LocalInbox.tell(server, world, army.ownerAccountId, {"kind": "battle_result", "tier": "push", "title": "The horde had already set out",
			"body": "Your army found its encampment empty and turns for home.", "vars": {}}, at)
		return
	var front := String(wave.front)
	var stage := strike_stage(data, wave.composition, strike_share(data, float(int(wave.spawnAt) - at) / LocalTime.MS_PER_HOUR * float(world.speed)))
	var home := server.find_village(world, int(army.homeVillageId))
	var hero := LocalArmies.hero_with_army(world, int(army.id))
	var general := LocalGenerals.general_with_army(world, int(army.id))
	var bonuses := LocalArmies._led_bonuses(data, LocalVillage.village_bonuses(data, home.state), hero, general)
	var initial: Dictionary = army.units.duplicate()
	var fighters := LocalScouting.combatants(data, army.units)
	var succession := LocalArmies._led_bonuses(data, LocalVillage.village_bonuses(data, home.state), {}, general)
	var result := raid_battle(data, fighters, LocalScouting.with_intel(data, army.units, LocalBattle.player_stats(data, bonuses, false)),
		army.get("stance", "balanced"), stage, front, int(world.seed), int(army.id) * 8 + 1,
		LocalChampions.champions_of(data, hero, general, LocalVillage.village_bonuses(data, home.state)), LocalScouting.with_intel(data, army.units, LocalBattle.player_stats(data, succession, false)),
		{"attacker": LocalLines.command_of(data, String(army.get("maneuver", "encircle")), [{"hero": hero, "general": general}]), "defender": LocalLines.no_command()}, LocalSeasons.defense_at(data, world, at))
	var kills := LocalBattle.total(stage.enemy) - LocalBattle.total(result.enemyNow)
	var lost := LocalArmies._losses({"units": fighters}, result.armyNow)
	var after := LocalArmies.army_losses(server, world, army, lost, at)
	var battle := LocalArmies._assault_battle(world, {"waveId": null, "villageId": null, "q": army.targetQ, "r": army.targetR,
		"setup": {"raid": {"front": front, "name": stage.name, "stronghold": true, "stage": 1, "strike": true}},
		"attackerStance": data.raids.stronghold.stance, "attackerInitial": stage.enemy, "defenderInitial": initial, "startedAt": at},
		{"rounds": result.rounds}, at, "cleared" if result.won else "repelled", null)
	# Champions struck down fell; the others share the outcome.
	LocalChampions.fall(server, world, result.fallen, hero, general, army.homeVillageId, {"kills": kills, "battleId": battle.id, "at": at})
	if not hero.is_empty() and not "hero" in result.fallen:
		if not result.won:
			hero.villageId = army.homeVillageId
			hero.armyId = null
		LocalBattles.hero_after_battle(server, world, hero, {"kills": kills, "won": result.won, "battleId": battle.id, "at": at})
	if not general.is_empty() and not "general" in result.fallen:
		LocalGenerals.after_battle(server, world, general, {"kills": kills, "won": result.won, "at": at})
	# Its dead are gone from the horde.
	var left := {}
	for unit in wave.composition:
		var now := int(wave.composition[unit]) - maxi(0, int(stage.enemy.get(unit, 0)) - int(result.enemyNow.get(unit, 0)))
		if now > 0:
			left[unit] = now
	if LocalBattle.total(left) == 0:
		wave.status = "dispersed"
		wave.endsAt = at
		_announce_next(server, world)
	else:
		wave.composition = left
	# Its front hates the more.
	LocalHordes.anger_front(server, world, String(front), float(data.raids.strike.hatred), at)
	var entry := {"stage": 1, "name": stage.name, "stronghold": true, "won": result.won, "battleId": battle.id, "kills": kills, "lost": LocalBattle.total(lost),
		"army": LocalBattle.total(fighters), "enemy": LocalBattle.total(stage.enemy), "rounds": result.rounds.size(), "loot": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}}
	var next_raid: Dictionary = raid.duplicate()
	next_raid.stage = 1
	next_raid.battles = [entry]
	after.raid = next_raid
	LocalArmies.send_home(server, world, after, at)
	LocalInbox.tell(server, world, army.ownerAccountId, {"kind": "battle_result", "tier": "push",
		"title": "Your army broke the horde in its encampment" if result.won else "Your army was thrown back from the horde's encampment",
		"body": "{kills} of the horde fell before it set out, {lost} of ours. The next horde hates us the more for it.",
		"vars": {"kills": kills, "lost": LocalBattle.total(lost)}}, at)


## scheduler/waves.ts announceNext: a horde wiped out before it set out has
## the next one announced in its place.
static func _announce_next(server: LocalServer, world: Dictionary) -> void:
	if world.ritualAt != null:
		return
	var last: Dictionary = {}
	for w in world.waves:
		if w.get("bandOf") == null and (last.is_empty() or int(w.index) > int(last.index)):
			last = w
	if last.is_empty() or last.ritual:
		return
	server.announce_wave(world, int(last.index) + 1, int(last.spawnAt))
