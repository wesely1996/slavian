class_name LocalCaretaker
extends RefCounted
## The caretaker for the local engine (scheduler/caretaker.ts, orders.json
## caretaker): a player who hasn't opened the world for `absentHours` real
## hours has their villages run for them every `everyHours` game hours
## until they open it again; then they hear why it stepped in and what it did.


static func _absent_ms(data: Dictionary) -> int:
	return int(float(data.orders.caretaker.absentHours) * 3600000.0)


static func _every_ms(data: Dictionary, world: Dictionary) -> int:
	return LocalWaves.js_round(float(data.orders.caretaker.everyHours) * 3600000.0 / float(world.speed))


## watchAbsence: looked at once they would have been away long enough.
static func watch_absence(server: LocalServer, world: Dictionary, account_id: int, from: int) -> void:
	server.schedule(world, from + _absent_ms(server.data), "caretaker_check", {"accountId": account_id})


## markSeen: the player opens the world. Returns whether the save should be
## written (the first sighting, a return, or long since the last).
static func mark_seen(server: LocalServer, world: Dictionary, account_id: int, at: int) -> bool:
	var member := server.member_of(world, account_id)
	if member.is_empty():
		return false
	var before: Variant = member.get("lastSeenAt")
	member.lastSeenAt = at
	if member.get("caretakerSince") != null:
		_leaves(server, world, member, before, at)
		watch_absence(server, world, account_id, at)
		return true
	if before == null:
		watch_absence(server, world, account_id, at)
		return true
	return at - int(before) > 15 * 60000


static func _leaves(server: LocalServer, world: Dictionary, member: Dictionary, before: Variant, at: int) -> void:
	var log: Dictionary = member.get("caretakerLog", {})
	var since := int(before) if before != null else int(member.caretakerSince)
	member.caretakerSince = null
	member.caretakerLog = {}
	LocalInbox.tell(server, world, member.accountId, {"kind": "caretaker", "tier": "push", "title": "Welcome back: a caretaker ran your villages",
		"body": "You were away {hours} hours, so a caretaker looked after your villages to keep them growing and defended. While you were gone it queued {builds} builds, claimed {outposts} outposts, trained {trained} soldiers and rebuilt {rebuilt} villages. You are in charge again.",
		"vars": {"hours": floori((at - since) / 3600000.0), "builds": int(log.get("builds", 0)), "outposts": int(log.get("outposts", 0)), "trained": int(log.get("trained", 0)), "rebuilt": int(log.get("rebuilt", 0))}}, at)


## The hex nearest the village (then by q, r) to claim an outpost on.
static func _outpost_site(data: Dictionary, home: Vector2i, hexes: Dictionary, taken: Dictionary) -> Variant:
	var yields: Dictionary = data.buildings.buildings.get("outpost", {}).get("yields", {})
	var range_ := int(data.buildings.village.outpostRange)
	var best: Variant = null
	for key in hexes:
		var t: String = hexes[key]
		if not yields.has(t) or taken.has(key):
			continue
		var parts := String(key).split(",")
		var cell := Vector2i(int(parts[0]), int(parts[1]))
		var d := HexMath.distance(cell, home)
		if d < 1 or d > range_:
			continue
		if best == null:
			best = cell
			continue
		var bd := HexMath.distance(best, home)
		if d < bd or (d == bd and (cell.x < best.x or (cell.x == best.x and cell.y < best.y))):
			best = cell
	return best


static func _failed(step: Dictionary) -> bool:
	return step.has("error") or step.has("missing")


## caretakerTurn: one village's turn; {state, builds, trained, outpost}.
static func turn(server: LocalServer, world: Dictionary, input: Dictionary, village: Dictionary, start: Dictionary, at: int) -> Dictionary:
	var data := server.data
	var rules: Dictionary = data.orders.caretaker
	var state := start
	var builds: Array = []
	var trained: Variant = null
	var outpost := false
	var hall := int(state.levels.get(LocalVillage.HALL, 0))

	# Defenders: the garrison kept at the recommended size.
	var unit: Dictionary = data.units.units.get(rules.unit, {})
	var have := 0
	var fed := LocalArmies.fighters(data, LocalVillage.units_fed(state))
	for u in fed:
		have += int(fed[u])
	var g: Dictionary = data.expansion.recommendedGarrison
	var missing := int(g.base) + int(g.perVillage) * maxi(0, int(input.villagesOwned) - 1) - have
	if not unit.is_empty() and missing > 0 and int(state.levels.get(unit.building, 0)) >= int(unit.requiresLevel) and not state.training.any(func(b: Dictionary) -> bool: return b.unit == rules.unit):
		var stores := LocalLedger.amounts_at(state.ledger, at)
		var affordable := 1 << 30
		for k in LocalLedger.KINDS:
			if float(unit.cost[k]) > 0:
				affordable = mini(affordable, floori(float(stores[k]) * float(rules.spendShare) / float(unit.cost[k])))
		var count := mini(mini(missing, int(data.units.maxBatch)), affordable)
		if count > 0:
			var step := LocalVillage.queue_training(data, state, rules.unit, count, at, world.speed, int(input.villagesOwned), 0)
			if not _failed(step):
				state = step.state
				trained = {"count": count, "completesAt": LocalVillage.batch_completes_at(step.batch)}

	# (The state each step builds on, shared with _try_build.)
	var box := {"state": state, "builds": builds}

	# Storage when a store is nearly full; the walls up to the Hall's level.
	var stores := LocalLedger.amounts_at(state.ledger, at)
	for k in LocalLedger.KINDS:
		if float(stores[k]) >= float(state.ledger.capacity[k]) * float(rules.storageShare):
			_try_build(data, world, box, {"building": "storehouse"}, at)
			break
	if int(box.state.levels.get("wall", 0)) < hall:
		_try_build(data, world, box, {"building": "wall"}, at)
	state = box.state
	# A new outpost on the nearest free hex that yields something.
	if LocalVillage.outpost_plots(box.state.plots).size() < LocalVillage.outpost_limit(data, hall):
		var home := Vector2i(int(village.q), int(village.r))
		state = box.state
		var cell: Variant = _outpost_site(data, home, world.hexes, input.taken)
		if cell != null:
			var site := {"cell": cell, "terrain": world.hexes[LocalLand.key(cell)], "home": home, "taken": input.taken, "road": input.link.call(cell, home)}
			var step := LocalVillage.claim_outpost(data, state, site, at, world.speed)
			if not _failed(step):
				box.state = step.state
				builds.append(step.queued)
				input.taken[LocalLand.key(cell)] = true
				outpost = true
	# The fields, the lowest first; the Hall once no field is below it; the
	# outposts up to the Hall's level.
	var kinds: Array = []
	for k in data.buildings.village.fields:
		if not kinds.has(k):
			kinds.append(k)
	var lowest := func(kind: String) -> int:
		var low := 1 << 30
		var plots: Dictionary = box.state.plots
		for id in plots:
			if plots[id].get("building") == kind:
				low = mini(low, int(plots[id].level))
		return low
	var fields: Array = kinds.filter(func(k: String) -> bool: return lowest.call(k) < (1 << 30) and lowest.call(k) < int(data.buildings.buildings.get(k, {}).get("maxLevel", 0)))
	fields.sort_custom(func(a: String, b: String) -> bool:
		var la: int = lowest.call(a)
		var lb: int = lowest.call(b)
		return la < lb or (la == lb and kinds.find(a) < kinds.find(b)))
	for kind in fields:
		_try_build(data, world, box, {"building": kind}, at)
	var floor_ := 1 << 30
	for k in kinds:
		floor_ = mini(floor_, lowest.call(k))
	if hall < int(data.buildings.buildings[LocalVillage.HALL].maxLevel) and hall <= floor_:
		_try_build(data, world, box, {"building": LocalVillage.HALL}, at)
	var now_state: Dictionary = box.state
	var outposts: Array = LocalVillage.outpost_plots(now_state.plots).filter(func(id: String) -> bool:
		return int(now_state.plots[id].level) < hall and not now_state.queue.any(func(q: Dictionary) -> bool: return q.plot == id))
	outposts.sort_custom(func(a: String, b: String) -> bool:
		var la := int(now_state.plots[a].level)
		var lb := int(now_state.plots[b].level)
		return la < lb or (la == lb and a < b))
	for id in outposts:
		_try_build(data, world, box, {"plot": id}, at)
	return {"state": box.state, "builds": builds, "trained": trained, "outpost": outpost}


## Queues `order` on box.state if it can: the queued build into box.builds.
static func _try_build(data: Dictionary, world: Dictionary, box: Dictionary, order: Dictionary, at: int) -> bool:
	var step := LocalVillage.queue_build(data, box.state, order, at, world.speed)
	if _failed(step):
		return false
	box.state = step.state
	box.builds.append(step.queued)
	return true


## runCaretaker: every village of the player, oldest first.
static func run(server: LocalServer, world: Dictionary, member: Dictionary, at: int) -> void:
	var data := server.data
	var account_id := int(member.accountId)
	var mine: Array = world.villages.filter(func(v: Dictionary) -> bool: return v.get("ownerAccountId") != null and int(v.ownerAccountId) == account_id)
	mine.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.id) < int(b.id))
	var log: Dictionary = member.get("caretakerLog", {}).duplicate()
	var taken := {}
	for v in world.villages:
		taken[LocalLand.key(Vector2i(int(v.q), int(v.r)))] = true
		for plot in LocalVillage.outpost_plots(v.state.plots):
			taken[LocalLand.key(LocalVillage.outpost_hex(plot))] = true
	for c in world.camps:
		taken[LocalLand.key(Vector2i(int(c.q), int(c.r)))] = true
	for s in world.sites:
		if s.status == "unexplored":
			taken[LocalLand.key(Vector2i(int(s.q), int(s.r)))] = true
	var land := LocalHordes.land_of(world)
	var input := {"taken": taken, "villagesOwned": mine.size(),
		"link": func(cell: Vector2i, home: Vector2i) -> float: return LocalLand.road_link(data, land.roads, cell, home, land.damaged, world.hexes)}
	for village in mine:
		if village.get("ruin") != null:
			# A ruin, rebuilt when that is free.
			if village.ruin.get("rebuildingUntil") == null and LocalHorde.rebuilds_free(world.villages, account_id):
				var until := LocalTime.ms(at + LocalHorde.rebuild_ms(data, world.speed, true))
				village.ruin.rebuildingUntil = LocalTime.iso(until)
				server.schedule(world, until, "village_rebuilt", {"villageId": village.id})
				log.rebuilt = int(log.get("rebuilt", 0)) + 1
			continue
		var done := turn(server, world, input, village, LocalVillage.complete_training(village.state, at), at)
		for b in done.builds:
			server.schedule(world, int(b.completesAt), "build_complete", {"villageId": village.id, "plot": b.plot, "building": b.building, "targetLevel": b.targetLevel})
		if done.trained != null:
			server.schedule(world, int(done.trained.completesAt), "training_complete", {"villageId": village.id})
		log.builds = int(log.get("builds", 0)) + done.builds.size()
		log.outposts = int(log.get("outposts", 0)) + (1 if done.outpost else 0)
		log.trained = int(log.get("trained", 0)) + (int(done.trained.count) if done.trained != null else 0)
		village.state = done.state
	member.caretakerLog = log


static func on_caretaker_check(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var account_id := int(event.payload.accountId)
	var member := server.member_of(world, account_id)
	if member.is_empty() or member.get("caretakerSince") != null:
		return
	var seen := int(member.lastSeenAt) if member.get("lastSeenAt") != null else int(member.get("joinedAt", world.startedAt))
	var due := seen + _absent_ms(server.data)
	var at := int(event.dueAt)
	if at < due:
		server.schedule(world, due, "caretaker_check", {"accountId": account_id})
		return
	member.caretakerSince = at
	member.caretakerLog = {}
	LocalInbox.tell(server, world, account_id, {"kind": "caretaker", "tier": "push", "title": "A caretaker runs your villages",
		"body": "You haven't come by for {hours} hours, so a caretaker keeps your villages growing and defended until you are back.", "vars": {"hours": floori((at - seen) / 3600000.0)}}, at)
	for other in world.members:
		if int(other.accountId) == account_id:
			continue
		LocalInbox.tell(server, world, other.accountId, {"kind": "caretaker", "tier": "digest", "title": "{player} is away",
			"body": "A caretaker runs their villages until they are back.", "vars": {"player": member.get("displayName", "")}}, at)
	run(server, world, member, at)
	server.schedule(world, at + _every_ms(server.data, world), "caretaker_turn", {"accountId": account_id})
	changed.append(["world"])


static func on_caretaker_turn(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var account_id := int(event.payload.accountId)
	var member := server.member_of(world, account_id)
	if member.is_empty() or member.get("caretakerSince") == null:
		return
	run(server, world, member, int(event.dueAt))
	server.schedule(world, int(event.dueAt) + _every_ms(server.data, world), "caretaker_turn", {"accountId": account_id})
	changed.append(["world"])
