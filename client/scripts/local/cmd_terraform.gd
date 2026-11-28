class_name LocalTerraform
extends RefCounted
## Terraforming (scheduler/terraform.ts, field.json terraform): a village
## reshapes the land near it. A forest cleared (its timber brought home),
## trees planted, a swamp drained: paid at once, the hex's terrain changes
## when the work is done.


## A change for good (a lake made, a river dug): what is on its road plans
## its way again, as round a fire that never goes out.
const FOR_GOOD_MS := 10 * 365 * 24 * 3600000


## terraformProblem: why `action` can't be done ("" when it can).
static func problem(data: Dictionary, action: String, terrain: Variant, distance: int, taken: bool, busy: bool, held := false, in_zone := false) -> String:
	var rules: Dictionary = data.field.terraform
	var def: Dictionary = rules.actions.get(action, {})
	if def.is_empty():
		return "No such work"
	# A river runs along the hex's edge: whatever stands there may stay.
	if taken and not def.get("river", false):
		return "Something stands there"
	if def.has("fire") and held:
		return "An army stands there"
	# A river may run along the village's own hex too.
	if not in_zone and (distance < (0 if def.get("river", false) else 1) or distance > int(rules.range)):
		return "Land is reshaped within %d hexes of the village or in its forts' zones" % int(rules.range)
	if busy:
		return "Work is already under way there"
	# A river may be dug from a mountain's edge too (the other bank open land).
	if terrain == null or (not def.from.has(terrain) and not terrain in def.get("alongside", [])):
		return "That work cannot be done on this land"
	return ""


## Whether a road can run into land of `terrain` (terraform.ts roadsCross).
static func roads_cross(data: Dictionary, terrain: String) -> bool:
	var def: Dictionary = data.terrain.terrain[terrain]
	return def.moveCost != null or def.has("roadMoveCost")


## What a work under way would make of land of `terrain` (terraform.ts becomes; "" for nothing).
static func becomes(data: Dictionary, action: String, terrain: Variant) -> String:
	var def: Dictionary = data.field.terraform.actions.get(action, {})
	if def.is_empty() or def.get("river", false) or terrain == null:
		return ""
	return String(def.from.get(terrain, ""))


static func work_at(world: Dictionary, cell: Vector2i) -> Dictionary:
	for w in world.get("terraforms", []):
		if w.cell == cell:
			return w
	return {}


## reshapeProblem: why a river can't be dug along cell|toward, or a lake
## made at `cell` ("" when it can).
static func reshape_problem(data: Dictionary, world: Dictionary, action: String, cell: Vector2i, toward: Variant, bridged := false) -> String:
	var def: Dictionary = data.field.terraform.actions.get(action, {})
	if def.is_empty():
		return ""
	var land := LocalHordes.land_of(world)
	var after: Variant = null
	if def.get("river", false):
		if not (toward is Vector2i) or not HexMath.neighbors(cell).has(toward):
			return "Choose a neighbouring hex for the river to run toward"
		var there: Variant = land.terrain.get(LocalLand.key(toward))
		var here: Variant = land.terrain.get(LocalLand.key(cell))
		if there == null or (not def.from.has(there) and not there in def.get("alongside", [])):
			return "A river runs between land"
		# Beside a mountain, the other bank must be open land.
		if not (here != null and def.from.has(here)) and not def.from.has(there):
			return "A river needs open land on one bank"
		var key := LocalLand.edge_key(cell, toward)
		if world.rivers.any(func(e: Dictionary) -> bool: return LocalLand.edge_key(e.a, e.b) == key):
			return "A river runs there already"
		# From a river, or from a lake at a corner of the edge.
		var from_lake := HexMath.neighbors(cell).any(func(n: Vector2i) -> bool: return HexMath.distance(n, toward) == 1 and land.terrain.get(LocalLand.key(n)) == "lake")
		if not from_lake and not world.rivers.any(func(e: Dictionary) -> bool: return LocalLand.edges_meet(e.a, e.b, cell, toward)):
			return "A river is dug on from a river or a lake"
		# A river dug across a road comes with a bridge: it cuts nothing off.
		if not bridged:
			after = land.duplicate()
			var blocked: Dictionary = land.blocked.duplicate()
			blocked[key] = true
			after.blocked = blocked
	else:
		var terrain: Variant = land.terrain.get(LocalLand.key(cell))
		var into: Variant = def.from.get(terrain) if terrain != null else null
		if into != null and data.terrain.terrain[into].moveCost == null:
			after = land.duplicate()
			var reshaped: Dictionary = land.terrain.duplicate()
			reshaped[LocalLand.key(cell)] = into
			after.terrain = reshaped
	if after != null:
		var cells: Array = world.villages.map(func(v: Dictionary) -> Vector2i: return Vector2i(int(v.q), int(v.r)))
		var before := LocalLand.reachable(data, land, cells)
		var now := LocalLand.reachable(data, after, cells)
		for k in before:
			if not now.has(k):
				return "That would cut a village off from the Holy City"
	return ""


## Whether a road runs along cell|toward: a river dug there brings a bridge.
static func crosses_road(roads: Array, cell: Vector2i, toward: Variant) -> bool:
	if not (toward is Vector2i):
		return false
	var key := LocalLand.edge_key(cell, toward)
	return roads.any(func(e: Dictionary) -> bool: return LocalLand.edge_key(Vector2i(e.a), Vector2i(e.b)) == key)


## terraformCost: a river dug across a road (`bridged`) adds the bridge
## over it (field.json bridge.cost).
static func cost(data: Dictionary, action: String, bridged: bool) -> Dictionary:
	var def: Dictionary = data.field.terraform.actions[action]
	if not def.get("river", false) or not bridged:
		return def.cost
	var out := {}
	for kind in def.cost:
		out[kind] = float(def.cost[kind]) + float(data.field.bridge.cost.get(kind, 0))
	return out


## startTerraform: the work under way, or {"error"} / {"missing"}.
static func start(server: LocalServer, world: Dictionary, village: Dictionary, cell: Vector2i, action: String, at: int, toward: Variant = null) -> Dictionary:
	var data := server.data
	var taken := LocalBattles.taken_hexes(world)
	for f in world.forts:
		taken[LocalLand.key(Vector2i(f.q, f.r))] = true
	# A fire may be set on a bandit camp or a lair, to burn it out.
	var on_camp: bool = data.field.terraform.actions.get(action, {}).has("fire") and world.camps.any(func(c: Dictionary) -> bool:
		return int(c.q) == cell.x and int(c.r) == cell.y and c.kind in ["bandit", "lair"])
	var reason := problem(data, action, world.hexes.get(LocalLand.key(cell)), HexMath.distance(cell, Vector2i(village.q, village.r)),
		taken.has(LocalLand.key(cell)) and not on_camp, not work_at(world, cell).is_empty(), not LocalArmies.armies_holding(world, cell, ["stationed", "engaged"]).is_empty(),
		LocalForts.in_zone(data, world.forts, int(village.id), cell))
	if reason != "":
		return LocalVillage.rule(reason)
	var def: Dictionary = data.field.terraform.actions[action]
	# A river dug across a road: a bridge carries the road over it.
	var bridged: bool = def.get("river", false) and crosses_road(world.roads, cell, toward)
	var reshaping := reshape_problem(data, world, action, cell, toward, bridged)
	if reshaping != "":
		return LocalVillage.rule(reshaping)
	var ledger := LocalLedger.spend(village.state.ledger, at, cost(data, action, bridged))
	if ledger.has("missing"):
		return ledger
	village.state.ledger = ledger
	world.merge({"terraforms": []})
	var work := {"cell": cell, "action": action, "villageId": village.id, "completesAt": LocalTime.ms(at + float(def.hours) * 3600000.0 / world.speed), "generation": 0}
	if def.get("river", false):
		work.toward = toward
		work.bridge = bridged
	world.terraforms.append(work)
	server.schedule(world, work.completesAt, "terraform_done", {"q": cell.x, "r": cell.y})
	if def.has("fire"):
		burn_camps(server, world, cell, at)
		damage_roads(server, world, cell, at, [])
		LocalDetours.avoid_fire(server, world, cell, int(work.completesAt), at)
		_spread(server, world, work, at)
	return work


## scheduler/terraform.ts damageRoads: every road into a burning hex is
## damaged (field.json road.damage); a repair under way there is undone.
## Roads still being built are spared.
static func damage_roads(server: LocalServer, world: Dictionary, cell: Vector2i, at: int, changed: Array) -> void:
	var touched := false
	for road in world.roads:
		if road.status == "building" or (Vector2i(road.a) != cell and Vector2i(road.b) != cell):
			continue
		touched = true
		if road.status == "repairing":
			road.status = "standing"
			road.completesAt = null
		road.damaged = true
	if touched:
		LocalArmies.relink_outposts(server, world, at, changed)


## scheduler/terraform.ts burnCamps: a camp on a burning hex is gone; a
## bandit camp's or a lair's survivors flee as a small horde of its front
## from where it stood, and the front hates the more.
static func burn_camps(server: LocalServer, world: Dictionary, cell: Vector2i, at: int) -> void:
	var data := server.data
	for camp in world.camps.duplicate():
		if int(camp.q) != cell.x or int(camp.r) != cell.y:
			continue
		world.camps.erase(camp)
		if not camp.kind in ["bandit", "lair"]:
			continue
		var fled := fleeing(data, camp.units, int(world.seed), int(camp.id))
		var count := 0
		for unit in fled:
			count += int(fled[unit])
		if count > 0:
			var last := LocalBridgeCommands._last_horde(world)
			var wave := {"id": world.next.wave, "index": int(last.index) if not last.is_empty() else 0, "front": camp.front, "status": "scheduled",
				"threat": LocalWaves.threat_of(data, fled), "stance": "offensive", "composition": fled, "initial": fled.duplicate(), "spawnAt": at,
				"spawn": null, "targetVillageId": null, "path": null, "arrivesAt": null, "endsAt": null, "rampageEndsAt": null, "struck": [],
				"ritual": false, "leaderId": null, "hatred": 0.0, "bandOf": last.id if not last.is_empty() else null,
				"errand": {"kind": "fled", "target": null, "from": {"q": int(camp.q), "r": int(camp.r)}}}
			world.next.wave += 1
			world.waves.append(wave)
			# They flee at once (scheduler/waves.ts setOutNow).
			LocalCultists.send(server, world, wave, at)
			for member in world.members:
				LocalInbox.tell(server, world, member.accountId, {"kind": "camp", "tier": "push", "title": "The camp at ({q}, {r}) burns",
					"body": "{count} of them flee the flames and march on the villages.", "vars": {"q": camp.q, "r": camp.r, "count": count}}, at)
		LocalHordes.anger_front(server, world, String(camp.front), float(data.camps.burnt.hatred), at)


## sim/camps.ts fleeing: a seeded share of each kind of the camp's troops.
static func fleeing(data: Dictionary, units: Dictionary, seed_value: int, camp_id: int) -> Dictionary:
	var rules: Dictionary = data.camps.burnt.fleeShare
	var roll := LocalRng.new((seed_value ^ LocalRng.imul(camp_id + 1, 0x2c1b3c6d) ^ 0xf1ee) & 0xffffffff).next()
	var share := float(rules.min) + (float(rules.max) - float(rules.min)) * roll
	var out := {}
	var most := ""
	var most_n := 0
	for unit in units:
		var n := int(units[unit])
		if n <= 0:
			continue
		if most == "" or n > most_n:
			most = unit
			most_n = n
		var fled := LocalWaves.js_round(n * share)
		if fled > 0:
			out[unit] = fled
	if out.is_empty() and most != "":
		out[most] = 1
	return out


## fireCatches: one roll for each neighbouring hex, from the world's seed.
static func fire_catches(seed_value: int, to: Vector2i, at: int, chance: float) -> bool:
	var rng := LocalRng.new((seed_value ^ LocalRng.imul(to.x + 1000, 0x632be5ab) ^ LocalRng.imul(to.y + 1000, 0x5bd1e995) ^ (floori(at / 60000.0) & 0xfffff)) & 0xffffffff)
	return rng.next() < chance


## spreadFire: the fire may spread to each neighbouring hex it could burn
## (never a settlement), spreadHours later.
static func _spread(server: LocalServer, world: Dictionary, work: Dictionary, at: int) -> void:
	var def: Dictionary = server.data.field.terraform.actions[work.action]
	var fire: Dictionary = def.fire
	if int(work.generation) >= int(fire.generations):
		return
	var settled := {}
	for v in world.villages:
		settled[LocalLand.key(Vector2i(v.q, v.r))] = true
	for next in HexMath.neighbors(work.cell):
		var type: Variant = world.hexes.get(LocalLand.key(next))
		if type == null or not def.from.has(type) or settled.has(LocalLand.key(next)):
			continue
		# An army standing there keeps the fire off.
		if not LocalArmies.armies_holding(world, next, ["stationed", "engaged"]).is_empty():
			continue
		if work_at(world, next).get("action") == work.action:
			continue
		if not fire_catches(int(world.seed), next, at, float(fire.spreadChance)):
			continue
		server.schedule(world, LocalTime.ms(at + float(fire.spreadHours) * 3600000.0 / world.speed), "fire_spread",
			{"q": next.x, "r": next.y, "action": work.action, "generation": int(work.generation) + 1, "villageId": work.villageId})


## catchFire: whatever stands there burns, and it burns for its hours.
static func on_fire_spread(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var p: Dictionary = event.payload
	var data := server.data
	var cell := Vector2i(int(p.q), int(p.r))
	var at := int(event.dueAt)
	var def: Dictionary = data.field.terraform.actions.get(p.action, {})
	if not def.has("fire"):
		return
	var type: Variant = world.hexes.get(LocalLand.key(cell))
	if type == null or not def.from.has(type) or world.villages.any(func(v: Dictionary) -> bool: return int(v.q) == cell.x and int(v.r) == cell.y):
		return
	if not LocalArmies.armies_holding(world, cell, ["stationed", "engaged"]).is_empty():
		return
	var there := work_at(world, cell)
	if there.get("action") == p.action:
		return
	if not there.is_empty():
		world.terraforms.erase(there)
	for village in world.villages:
		var plot := ""
		for candidate in LocalVillage.outpost_plots(village.state.plots):
			if LocalVillage.outpost_hex(candidate) == cell:
				plot = candidate
		if plot == "" or int(village.state.plots[plot].level) <= 0:
			continue
		var state: Dictionary = village.state
		while int(state.plots[plot].level) > 0:
			state = LocalVillage.raid_outpost(data, state, plot, at, world.speed)
		village.state = state
		changed.append(["village", village.id])
		LocalInbox.tell(server, world, village.ownerAccountId, {"kind": "outpost_raided", "tier": "push", "title": "Fire burned an outpost of {village}",
			"body": "The outpost at ({q}, {r}) lies in ruins.", "vars": {"village": village.name, "q": cell.x, "r": cell.y}}, at)
	for fort in world.forts.duplicate():
		if int(fort.q) != cell.x or int(fort.r) != cell.y:
			continue
		LocalForts.remove(world, fort)
		LocalInbox.tell(server, world, fort.ownerAccountId, {"kind": "outpost_raided", "tier": "push", "title": "Fire burned your stronghold at ({q}, {r})",
			"body": "Nothing is left of it, nor of its grain.", "vars": {"q": cell.x, "r": cell.y}}, at)
	burn_camps(server, world, cell, at)
	damage_roads(server, world, cell, at, changed)
	world.merge({"terraforms": []})
	var work := {"cell": cell, "action": String(p.action), "villageId": p.villageId, "completesAt": LocalTime.ms(at + float(def.hours) * 3600000.0 / world.speed), "generation": int(p.generation)}
	world.terraforms.append(work)
	server.schedule(world, work.completesAt, "terraform_done", {"q": cell.x, "r": cell.y})
	LocalDetours.avoid_fire(server, world, cell, int(work.completesAt), at)
	_spread(server, world, work, at)
	changed.append(["world"])


static func on_done(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var cell := Vector2i(int(event.payload.q), int(event.payload.r))
	var work := work_at(world, cell)
	if work.is_empty() or int(work.completesAt) != int(event.dueAt):
		return
	world.terraforms.erase(work)
	var def: Dictionary = server.data.field.terraform.actions.get(work.action, {})
	var terrain: Variant = world.hexes.get(LocalLand.key(cell))
	if not def.is_empty() and terrain != null and def.from.has(terrain) and def.from[terrain] != terrain:
		world.hexes[LocalLand.key(cell)] = def.from[terrain]
		server.forget_hexes_view(world)
		# Under water (a lake): the roads into it are gone.
		if not roads_cross(server.data, def.from[terrain]):
			var kept: Array = world.roads.filter(func(e: Dictionary) -> bool: return e.a != cell and e.b != cell)
			if kept.size() != world.roads.size():
				world.roads = kept
				LocalArmies.relink_outposts(server, world, int(event.dueAt), changed)
		# Nothing walks into it now: whatever is on a road through it goes round.
		if server.data.terrain.terrain[def.from[terrain]].moveCost == null:
			LocalDetours.avoid_fire(server, world, cell, int(event.dueAt) + FOR_GOOD_MS, int(event.dueAt))
	# A forest a player set alight burnt out: it may wake the Leshen.
	if def.has("fire") and int(work.get("generation", 0)) == 0 and work.get("villageId") != null:
		LocalLeshen.maybe_rise(server, world, cell, int(event.dueAt), changed)
	# A river dug: nothing crosses the edge from now on without a bridge.
	if def.get("river", false) and work.get("toward") is Vector2i:
		var key := LocalLand.edge_key(cell, work.toward)
		if not world.rivers.any(func(e: Dictionary) -> bool: return LocalLand.edge_key(e.a, e.b) == key):
			var ends := LocalServer._ordered(cell, work.toward)
			# Dug across a road: a bridge stands over it.
			world.rivers.append({"a": ends[0], "b": ends[1], "crossing": "standing" if work.get("bridge", false) else "none", "size": 1, "builtBy": null, "completesAt": null, "dug": true})
		# Whatever is on a road across it now goes round (or over a bridge).
		if not work.get("bridge", false):
			for end in [cell, work.toward]:
				LocalDetours.avoid_fire(server, world, end, int(event.dueAt) + FOR_GOOD_MS, int(event.dueAt))
		# A long enough river line dug: the water god's blessing.
		LocalBlessings.river_dug(server, world, int(event.dueAt), changed)
	if work.villageId != null:
		var village := server.find_village(world, int(work.villageId))
		# A fire tells only the one who set it, where they set it.
		if not village.is_empty() and village.ownerAccountId != null and int(work.get("generation", 0)) == 0:
			if def.has("gain"):
				village.state.ledger = LocalLogistics.receive(village.state.ledger, int(event.dueAt), def.gain).ledger
			LocalInbox.tell_owner(server, world, int(village.id), func(name: String) -> Dictionary:
				return {"kind": "build_done", "tier": "digest", "title": "The land near {village} is reshaped", "body": "The work at ({q}, {r}) is done.",
					"vars": {"village": name, "q": cell.x, "r": cell.y}}, int(event.dueAt))
			changed.append(["village", village.id])
	changed.append(["world"])


## The map's terraforms: [q, r, action, villageId, completesAt], by (q, r).
static func view(world: Dictionary) -> Array:
	var out: Array = world.get("terraforms", []).map(func(w: Dictionary) -> Array:
		return [w.cell.x, w.cell.y, w.action, w.villageId, LocalTime.iso(w.completesAt)])
	out.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0] or (a[0] == b[0] and a[1] < b[1]))
	return out
