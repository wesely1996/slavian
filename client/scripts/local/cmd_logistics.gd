class_name LocalLogistics
extends RefCounted
## Caravans and the Holy City vault for the local engine: server/src/sim/
## logistics.ts, commands/logistics.ts, scheduler/caravans.ts, and the
## caravan ambushes of scheduler/camps.ts.

const CARAVAN_YARD := "caravan_yard"


# --- Rules (sim/logistics.ts) ----------------------------------------------------

static func caravans_at(data: Dictionary, yard_level: int) -> int:
	return yard_level * int(data.logistics.caravan.caravansPerYardLevel)


const BRING_BACK_OWN := "Caravans bring back only from your own settlements, forts and supply points"


static func total(amounts: Dictionary) -> float:
	var sum := 0.0
	for kind in LocalLedger.KINDS:
		sum += float(amounts[kind])
	return sum


static func caravan_capacity(data: Dictionary, bonuses: Dictionary = {}) -> int:
	return floori(float(data.logistics.caravan.capacity) * (1.0 + float(bonuses.get("caravanCapacity", 0.0))))


## Caravans needed to carry `load`, or {"error"}.
static func caravans_for(data: Dictionary, load: Dictionary, bonuses: Dictionary = {}) -> Variant:
	for kind in LocalLedger.KINDS:
		var n := float(load[kind])
		if n != floorf(n) or n < 0:
			return LocalVillage.rule("Loads are whole, non-negative amounts")
	var amount := total(load)
	if amount <= 0:
		return LocalVillage.rule("Nothing to carry")
	return ceili(amount / caravan_capacity(data, bonuses))


## The road between two hexes: [{q, r, atMs}], or null when none leads there.
## A road taken backwards (a road home is drawn backwards from the far
## end): the same hexes from the last, timed from leaving it
## (sim/logistics.ts reversedRoute).
static func reversed_route(path: Array) -> Array:
	var total := int(path[-1].atMs) if not path.is_empty() else 0
	var out: Array = []
	for i in range(path.size() - 1, -1, -1):
		out.append({"q": path[i].q, "r": path[i].r, "atMs": total - int(path[i].atMs)})
	return out


## sim/logistics.ts withoutHalts: a road without its halts (two steps on one
## hex: a wait for a fire to go out, or a walk back from one).
static func without_halts(path: Array) -> Array:
	var out: Array = []
	var shift := 0
	for i in path.size():
		var step: Dictionary = path[i]
		if i > 0 and int(path[i - 1].q) == int(step.q) and int(path[i - 1].r) == int(step.r):
			shift += int(step.atMs) - int(path[i - 1].atMs)
			continue
		out.append({"q": step.q, "r": step.r, "atMs": int(step.atMs) - shift})
	return out


## Turning something on the road `elapsed_ms` after it set out: it finishes
## the hex it is crossing, then takes the road `next` gives from that hex
## (or null: none); the steps already taken stay (sim/logistics.ts spliceRoute).
static func splice_route(path: Array, elapsed_ms: int, next: Callable) -> Variant:
	var i := path.size() - 1
	for k in path.size():
		if int(path[k].atMs) >= elapsed_ms:
			i = k
			break
	var turn: Dictionary = path[i]
	var onward: Variant = next.call(Vector2i(int(turn.q), int(turn.r)))
	if onward == null:
		return null
	var out: Array = path.slice(0, i + 1)
	for k in range(1, onward.size()):
		out.append({"q": onward[k].q, "r": onward[k].r, "atMs": int(turn.atMs) + int(onward[k].atMs)})
	return out


## sim/logistics.ts roadRoute. `ice_from`: an army told to cross the ice,
## setting out then (ms; -1: not): it walks over frozen lakes, when it gets
## there before the thaw (LocalIce).
static func road_route(data: Dictionary, land: Dictionary, from: Vector2i, to: Vector2i, hexes_per_hour: float, world_speed: float, relief := 0.0, ice_from := -1) -> Variant:
	if ice_from >= 0 and land.get("iceUntil") != null:
		var over: Variant = _road_route(data, land, from, to, hexes_per_hour, world_speed, relief, true)
		if over != null and (LocalIce.ice_steps(land, over).is_empty() or ice_from + int(over[-1].atMs) < int(land.iceUntil)):
			return over
	return _road_route(data, land, from, to, hexes_per_hour, world_speed, relief, false)


static func _road_route(data: Dictionary, land: Dictionary, from: Vector2i, to: Vector2i, hexes_per_hour: float, world_speed: float, relief: float, ice: bool) -> Variant:
	var move_cost := LocalLand.move_cost_on(data, land, true, relief, ice)
	var min_step := minf(LocalLand.fastest_step(data, land), float(data.seasons.ice.moveCost)) if ice else LocalLand.fastest_step(data, land)
	var path: Variant = LocalLand.find_path(from, to, move_cost, min_step)
	if path == null:
		return null
	var ms_per_cost := LocalTime.MS_PER_HOUR / hexes_per_hour / world_speed
	var at_ms := 0.0
	var steps: Array = []
	for i in path.size():
		if i > 0:
			at_ms += float(move_cost.call(path[i - 1], path[i])) * ms_per_cost
		steps.append({"q": path[i].x, "r": path[i].y, "atMs": maxi(i, LocalWaves.js_round(at_ms))})
	return steps


static func caravan_route(data: Dictionary, land: Dictionary, from: Vector2i, to: Vector2i, world_speed: float, bonuses: Dictionary = {}) -> Variant:
	return road_route(data, land, from, to, float(data.logistics.caravan.speed) * (1.0 + float(bonuses.get("caravanSpeed", 0.0))), world_speed)


static func vault_capacity(data: Dictionary, level: int) -> float:
	var v: Dictionary = data.logistics.vault
	return float(v.baseCapacity) * pow(float(v.capacityGrowth), level - 1)


static func vault_upgrade_cost(data: Dictionary, target_level: int) -> Dictionary:
	var v: Dictionary = data.logistics.vault
	return LocalVillage.resources(func(kind: String) -> int:
		return LocalWaves.js_round(float(v.upgradeCost[kind]) * pow(float(v.costGrowth), target_level - 2)))


static func vault_upgrade_ms(data: Dictionary, target_level: int, world_speed: float) -> int:
	var v: Dictionary = data.logistics.vault
	return LocalWaves.js_round((float(v.upgradeSeconds) * pow(float(v.timeGrowth), target_level - 2) * 1000.0) / world_speed)


## Puts `load` into stores holding `amounts` up to `capacity` each.
static func store(amounts: Dictionary, capacity: float, load: Dictionary) -> Dictionary:
	var stored := LocalVillage.resources(func(kind: String) -> float: return minf(float(load[kind]), maxf(0.0, capacity - float(amounts[kind]))))
	return {"amounts": LocalVillage.resources(func(kind: String) -> float: return float(amounts[kind]) + float(stored[kind])),
		"leftover": LocalVillage.resources(func(kind: String) -> float: return float(load[kind]) - float(stored[kind]))}


## Takes up to `request` out of `amounts`.
static func withdraw(amounts: Dictionary, request: Dictionary) -> Dictionary:
	var taken := LocalVillage.resources(func(kind: String) -> float: return minf(float(request[kind]), float(amounts[kind])))
	return {"amounts": LocalVillage.resources(func(kind: String) -> float: return float(amounts[kind]) - float(taken[kind])), "taken": taken}


## A delivery into a village's stores: up to its capacity, the rest left over.
static func receive(ledger: Dictionary, at: int, load: Dictionary) -> Dictionary:
	var settled := LocalLedger.settle(ledger, at)
	var stored := LocalVillage.resources(func(kind: String) -> float:
		return minf(float(load[kind]), maxf(0.0, float(settled.capacity[kind]) - float(settled.amounts[kind]))))
	settled.amounts = LocalVillage.resources(func(kind: String) -> float: return float(settled.amounts[kind]) + float(stored[kind]))
	return {"ledger": settled, "leftover": LocalVillage.resources(func(kind: String) -> float: return float(load[kind]) - float(stored[kind]))}


# --- Commands (commands/logistics.ts) --------------------------------------------

## Sends the escort away with the caravan, or {"error"}.
static func _with_escort(data: Dictionary, state: Dictionary, escort: Dictionary, at: int, world_speed: float) -> Dictionary:
	var next := state
	for unit in escort:
		var n := int(escort[unit])
		if n <= 0:
			continue
		var def: Variant = data.units.units.get(unit)
		if def == null or not def.family in ["infantry", "archers", "cavalry"] or unit == "settler":
			return LocalVillage.rule("%s can't guard caravans" % (def.name if def != null else unit))
		next = LocalVillage.send_away(data, next, unit, n, at, world_speed)
		if next.has("error"):
			return next
	return next


## The bonuses of a village with its hero (db/heroes.ts effectiveBonuses).
static func effective_bonuses(server: LocalServer, world: Dictionary, village: Dictionary) -> Dictionary:
	var hero := LocalBattles.hero_at(world, int(village.id))
	return LocalHeroes.combine(village.state.bonuses, LocalHeroes.hero_bonuses(server.data, hero)) if not hero.is_empty() else village.state.bonuses.duplicate()


## A caravan ready to set out (dispatchCaravan's checks), or {"error"}.
## Nothing changes until `set_out`, so a later check can still refuse.
static func dispatch(server: LocalServer, world: Dictionary, village: Dictionary, kind: String, order: Dictionary, now: int) -> Dictionary:
	var data := server.data
	var yard := int(village.state.levels.get(CARAVAN_YARD, 0))
	if yard < 1:
		return LocalVillage.rule("Build a Caravan Yard first")
	var bonuses := effective_bonuses(server, world, village)
	var retrieve: Variant = order.get("retrieve") if order.get("retrieve") != null and total(order.retrieve) > 0 else null
	# As many caravans as the bigger of the two loads takes (one may be empty).
	var needed: Variant
	# (A merchant goes empty, in one caravan.)
	if kind == "merchant":
		needed = 1
	elif retrieve != null and total(order.load) == 0:
		needed = caravans_for(data, retrieve, bonuses)
	else:
		needed = caravans_for(data, order.load, bonuses)
		if not needed is Dictionary and retrieve != null:
			var back: Variant = caravans_for(data, retrieve, bonuses)
			needed = back if back is Dictionary else maxi(int(needed), int(back))
	if needed is Dictionary:
		return needed
	var out := 0
	for c in world.caravans:
		if int(c.villageId) == int(village.id) and c.status != "done":
			out += int(c.caravans)
	var free := caravans_at(data, yard) - out
	if int(needed) > free:
		return LocalVillage.rule("That takes %d caravan%s; %d at home" % [needed, "" if int(needed) == 1 else "s", maxi(0, free)])
	var to := Vector2i.ZERO
	if order.get("destinationFortId") != null:
		var fort := LocalArmies.find_fort(world, int(order.destinationFortId))
		if fort.is_empty():
			return {"error": "No such fort or supply point", "kind": "not_found"}
		to = Vector2i(fort.q, fort.r)
		for k in ["wood", "stone", "iron"]:
			if int(order.load.get(k, 0)) > 0 or (retrieve != null and int(retrieve.get(k, 0)) > 0):
				return LocalVillage.rule("A fort's store keeps only grain")
		if retrieve != null and (fort.ownerAccountId == null or int(fort.ownerAccountId) != int(village.ownerAccountId)):
			return LocalVillage.rule(BRING_BACK_OWN)
	elif order.get("destinationShipyardId") != null:
		var boatyard := LocalEvents.find_shipyard(world, int(order.destinationShipyardId))
		if boatyard.is_empty():
			return {"error": "No such shipyard in this world", "kind": "not_found"}
		if retrieve != null:
			return LocalVillage.rule(BRING_BACK_OWN)
		var project := "The city" if boatyard.get("kind", "boat") == "mountain_city" else "The boat"
		if boatyard.get("kind", "boat") == "mountain_city" and boatyard.status == "done":
			# A built city trades its stone for grain.
			if int(order.load.get("wood", 0)) > 0 or int(order.load.get("stone", 0)) > 0 or int(order.load.get("iron", 0)) > 0:
				return LocalVillage.rule("The mountain city trades its stone only for grain")
		else:
			if boatyard.status != "open":
				return LocalVillage.rule("%s is already paid for" % project)
			var need := LocalVillage.resources(func(k: String) -> int: return maxi(0, int(boatyard.cost[k]) - int(boatyard.paid[k])))
			for k in LocalLedger.KINDS:
				if int(order.load.get(k, 0)) > int(need[k]):
					return LocalVillage.rule("%s still needs %d wood, %d stone, %d grain and %d iron" % [project, need.wood, need.stone, need.grain, need.iron])
		to = Vector2i(boatyard.q, boatyard.r)
	elif order.destinationVillageId != null:
		if int(order.destinationVillageId) == int(village.id):
			return LocalVillage.rule("Send it to another village")
		var destination := server.find_village(world, int(order.destinationVillageId))
		if destination.is_empty():
			return {"error": "No such village in this world", "kind": "not_found"}
		if retrieve != null and (destination.ownerAccountId == null or int(destination.ownerAccountId) != int(village.ownerAccountId)):
			return LocalVillage.rule(BRING_BACK_OWN)
		to = Vector2i(destination.q, destination.r)
	elif retrieve != null and kind == "deliver":
		return LocalVillage.rule(BRING_BACK_OWN)
	var path: Variant = caravan_route(data, LocalHordes.land_of(world), Vector2i(village.q, village.r), to, world.speed, bonuses)
	if path == null:
		return LocalVillage.rule("No road leads there")
	var travel := int(path[-1].atMs)
	var escort := {}
	for unit in order.get("escort", {}):
		if int(order.escort[unit]) > 0:
			escort[unit] = int(order.escort[unit])
	return {"villageId": village.id, "destinationVillageId": order.destinationVillageId, "destinationFortId": order.get("destinationFortId"),
		"destinationShipyardId": order.get("destinationShipyardId"), "kind": kind,
		"caravans": needed, "cargo": order.load.duplicate(), "carriedBack": null, "status": "outbound", "path": path, "departsAt": now,
		"arrivesAt": now + travel, "returnsAt": now + 2 * travel, "escort": escort, "ambush": null,
		"retrieve": retrieve.duplicate() if retrieve != null else null}


static func set_out(server: LocalServer, world: Dictionary, caravan: Dictionary, now: int) -> Dictionary:
	caravan.id = world.next.caravan
	world.next.caravan += 1
	world.caravans.append(caravan)
	server.schedule(world, int(caravan.arrivesAt), "caravan_arrive", {"caravanId": caravan.id})
	plan_ambushes(server, world, caravan, "out", now)
	return caravan


## Loads resources and sends them to the vault or another village.
static func send_caravan(server: LocalServer, world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var order := _order(body)
	if order.has("error"):
		return order
	var escorted := _with_escort(server.data, village.state, order.escort, now, world.speed)
	if escorted.has("error"):
		return escorted
	var caravan := dispatch(server, world, village, "deliver", order, now)
	if caravan.has("error"):
		return caravan
	var ledger := LocalLedger.spend(escorted.ledger, now, order.load)
	if ledger.has("missing"):
		# The server had already inserted the caravan: rolled back, its id
		# stays used (sequences aren't transactional).
		world.next.caravan += 1
		return ledger
	escorted.ledger = ledger
	set_out(server, world, caravan, now)
	var destination: Dictionary = server.find_village(world, int(order.destinationVillageId)) if order.destinationVillageId != null else {}
	# (Not to a fort or a shipyard.)
	var to_vault: bool = destination.is_empty() and order.get("destinationFortId") == null and order.get("destinationShipyardId") == null
	var gift: bool = to_vault or (not destination.is_empty() and int(destination.ownerAccountId) != int(village.ownerAccountId))
	return {"state": escorted, "caravan": caravan, "onboarding": "gift" if gift else ""}


## Sends empty caravans to the vault to bring back `load`.
static func fetch_from_vault(server: LocalServer, world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var order := _order(body)
	if order.has("error"):
		return order
	order.destinationVillageId = null
	var state := _with_escort(server.data, village.state, order.escort, now, world.speed)
	if state.has("error"):
		return state
	var caravan := dispatch(server, world, village, "fetch", order, now)
	if caravan.has("error"):
		return caravan
	return {"state": state, "caravan": set_out(server, world, caravan, now)}


## sim/logistics.ts merchantCooldownHours: game hours until the next
## merchant caravan, for a village whose Caravan Yard is at `yard_level`.
static func merchant_cooldown_hours(data: Dictionary, yard_level: int) -> float:
	var m: Dictionary = data.logistics.merchant
	return maxf(float(m.minCooldownHours), float(m.cooldownHours) - float(m.cooldownPerYardLevel) * maxi(0, yard_level - 1))


## merchantEarnings: perHex of each resource for every hex out and back.
static func merchant_earnings(data: Dictionary, path: Array) -> Dictionary:
	var hexes := 2 * maxi(0, without_halts(path).size() - 1)
	return LocalVillage.resources(func(k: String) -> float: return float(data.logistics.merchant.perHex[k]) * hexes)


## merchantCaravanCommand: a merchant caravan to another player's
## settlement (or the Holy City, null), one a player every so often.
static func merchant_caravan(server: LocalServer, world: Dictionary, village: Dictionary, body: Dictionary, now: int) -> Dictionary:
	if not body.has("destinationVillageId") or not (body.destinationVillageId == null or body.destinationVillageId is float or body.destinationVillageId is int):
		return {"error": "✖ Invalid input: expected number, received undefined\n  → at destinationVillageId", "kind": "invalid"}
	var member: Dictionary = {}
	for m in world.members:
		if int(m.accountId) == int(village.ownerAccountId):
			member = m
	if member.get("merchantReadyAt") != null and now < int(member.merchantReadyAt):
		return LocalVillage.rule("Your merchants are still on the road or resting")
	if body.destinationVillageId != null:
		var destination := server.find_village(world, int(body.destinationVillageId))
		if not destination.is_empty() and destination.get("ruin") != null:
			return LocalVillage.rule("Pick a settlement that stands")
		if not destination.is_empty() and (destination.get("ownerAccountId") == null or int(destination.ownerAccountId) == int(village.ownerAccountId)):
			return LocalVillage.rule("Merchants trade with another player's settlement or the Holy City")
	var order := {"destinationVillageId": int(body.destinationVillageId) if body.destinationVillageId != null else null, "load": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "escort": {}}
	var caravan := dispatch(server, world, village, "merchant", order, now)
	if caravan.has("error"):
		return caravan
	var hours := merchant_cooldown_hours(server.data, int(village.state.levels.get(CARAVAN_YARD, 0)))
	member.merchantReadyAt = LocalTime.ms(now + hours * 3600000.0 / world.speed)
	return {"state": village.state, "caravan": set_out(server, world, caravan, now)}


## The request body as an order: {destinationVillageId, load, escort}.
static func _order(body: Dictionary) -> Dictionary:
	var load: Variant = body.get("load")
	if not load is Dictionary:
		return {"error": "load is required", "kind": "invalid"}
	var full := {}
	for kind in LocalLedger.KINDS:
		full[kind] = load.get(kind, 0)
	var escort: Variant = body.get("escort", {})
	var order := {"destinationVillageId": body.get("destinationVillageId"), "load": full, "escort": escort if escort is Dictionary else {}}
	# What it brings back from there (its owner's own settlement, fort or supply point).
	var retrieve: Variant = body.get("retrieve")
	if retrieve is Dictionary:
		var back := {}
		for kind in LocalLedger.KINDS:
			back[kind] = retrieve.get(kind, 0)
		order.retrieve = back
	# Or a fort or supply point, or a shipyard.
	for key in ["destinationFortId", "destinationShipyardId"]:
		if body.get(key) != null:
			order[key] = int(body[key])
	return order


## Any member can start the vault's next level, paid from the vault.
static func upgrade_vault(server: LocalServer, world: Dictionary, now: int) -> Dictionary:
	var data := server.data
	var vault: Dictionary = world.vault
	if vault.upgradingTo != null:
		return LocalVillage.rule("The vault is already being enlarged")
	if int(vault.level) >= int(data.logistics.vault.maxLevel):
		return LocalVillage.rule("The vault is as large as it gets")
	var target := int(vault.level) + 1
	var cost := vault_upgrade_cost(data, target)
	var missing: Array = LocalLedger.KINDS.filter(func(kind: String) -> bool: return float(vault.amounts[kind]) < float(cost[kind]))
	if not missing.is_empty():
		return LocalVillage.rule("The vault needs more %s for that" % ", ".join(missing))
	var completes_at := now + vault_upgrade_ms(data, target, world.speed)
	vault.amounts = withdraw(vault.amounts, cost).amounts
	vault.upgradingTo = target
	vault.upgradeCompletesAt = completes_at
	server.schedule(world, completes_at, "vault_upgrade", {})
	return vault


# --- The scheduler (scheduler/caravans.ts) ---------------------------------------

## Turns a caravan on its way out (commands/logistics.ts
## rerouteCaravanCommand): `body` {home: true}, or {villageId} (null: the
## vault) for one carrying goods out, not on a supply route. It finishes the
## hex it is crossing, then comes home with its goods or takes the new road;
## ambushes on its road are planned anew. The caravan, or {"error"}.
static func reroute(server: LocalServer, world: Dictionary, caravan: Dictionary, body: Dictionary, now: int) -> Dictionary:
	var data := server.data
	if caravan.status != "outbound":
		return LocalVillage.rule("Only caravans on their way out can be turned")
	var village := server.find_village(world, int(caravan.villageId))
	var elapsed := now - int(caravan.departsAt)
	if body.get("home", false) == true:
		# It goes back from the hex it is crossing, with what it took out (a
		# caravan fetching from the vault carries nothing yet).
		var back: Array = splice_route(caravan.path, elapsed, func(from: Vector2i) -> Variant: return [{"q": from.x, "r": from.y, "atMs": 0}])
		var there := int(back[-1].atMs)
		caravan.path = back
		caravan.status = "returning"
		caravan.carriedBack = caravan.cargo.duplicate() if caravan.kind == "deliver" else {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
		caravan.retrieve = null
		caravan.arrivesAt = int(caravan.departsAt) + there
		caravan.returnsAt = int(caravan.departsAt) + 2 * there
	else:
		if not body.has("villageId"):
			return {"error": "Say where it should go", "kind": "invalid"}
		if caravan.kind != "deliver" or caravan.get("destinationFortId") != null or caravan.get("destinationShipyardId") != null:
			return LocalVillage.rule("This caravan can only be turned back")
		var to: Variant = body.villageId
		if (to == null and caravan.destinationVillageId == null) or (to != null and caravan.destinationVillageId != null and int(to) == int(caravan.destinationVillageId)):
			return LocalVillage.rule("It is already on its way there")
		var dest := Vector2i.ZERO
		if to != null:
			if int(to) == int(village.id):
				return LocalVillage.rule("Turn it back to bring it home")
			var destination := server.find_village(world, int(to))
			if destination.is_empty():
				return {"error": "No such village in this world", "kind": "not_found"}
			dest = Vector2i(destination.q, destination.r)
		var bonuses := effective_bonuses(server, world, village)
		var land := LocalHordes.land_of(world)
		var path: Variant = splice_route(caravan.path, elapsed, func(from: Vector2i) -> Variant:
			return caravan_route(data, land, from, dest, world.speed, bonuses))
		if path == null:
			return LocalVillage.rule("No road leads there")
		var travel := int(path[-1].atMs)
		caravan.path = path
		caravan.destinationVillageId = int(to) if to != null else null
		# What it was to bring back was to come from where it was going.
		caravan.retrieve = null
		caravan.arrivesAt = int(caravan.departsAt) + travel
		caravan.returnsAt = int(caravan.departsAt) + 2 * travel
	# Camps lying in wait on the old road wait in vain.
	world.events = world.events.filter(func(e: Dictionary) -> bool:
		return not (e.status == "pending" and e.type == "caravan_ambush" and int(e.payload.get("caravanId", -1)) == int(caravan.id)))
	if caravan.status == "returning":
		server.schedule(world, int(caravan.returnsAt), "caravan_return", {"caravanId": caravan.id})
		plan_ambushes(server, world, caravan, "back", now)
	else:
		server.schedule(world, int(caravan.arrivesAt), "caravan_arrive", {"caravanId": caravan.id})
		plan_ambushes(server, world, caravan, "out", now)
	return caravan


static func find_caravan(world: Dictionary, id: int) -> Dictionary:
	for c in world.caravans:
		if int(c.id) == id:
			return c
	return {}


## scheduler/caravans.ts merchantsTraded: the settlement merchants traded
## at gets what they earned (as far as its stores hold); its owner hears.
static func _merchants_traded(server: LocalServer, world: Dictionary, caravan: Dictionary, earned: Dictionary, at: int) -> void:
	var village := server.find_village(world, int(caravan.destinationVillageId))
	if village.is_empty() or village.get("ruin") != null or village.get("ownerAccountId") == null:
		return
	var received := receive(village.state.ledger, at, earned)
	village.state.ledger = received.ledger
	var sender := server.find_village(world, int(caravan.villageId))
	LocalInbox.tell(server, world, village.ownerAccountId, {"kind": "caravan_delivered", "tier": "digest", "title": "Merchants from {sender} traded at {village}",
		"body": "Their trade left {amount} resources.", "vars": {"sender": sender.get("name", ""), "village": village.name, "amount": total(earned) - total(received.leftover)}}, at)


static func on_caravan_arrive(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var data := server.data
	var caravan := find_caravan(world, int(event.payload.caravanId))
	# Turned on the road since: a later arrival is planned, or none.
	if caravan.is_empty() or caravan.status != "outbound" or int(caravan.arrivesAt) != int(event.dueAt):
		return
	var carried_back := {"wood": 0, "stone": 0, "grain": 0, "iron": 0}
	if caravan.kind == "merchant":
		# Merchants deliver nothing: they traded along the road, and bring it
		# home. The player they traded with gets as much.
		carried_back = merchant_earnings(data, caravan.path)
		if caravan.destinationVillageId != null:
			_merchants_traded(server, world, caravan, carried_back, int(event.dueAt))
	elif caravan.get("destinationFortId") != null:
		# A supply route: grain goes into the store as far as it fits; the
		# rest (everything, if the store is gone) comes back.
		var fort := LocalArmies.find_fort(world, int(caravan.destinationFortId))
		var room := maxf(0.0, LocalArmies.grain_capacity(data, fort) - float(fort.grain)) if not fort.is_empty() and fort.status == "standing" else 0.0
		var grain := minf(room, float(caravan.cargo.grain))
		# And takes back what grain it was told to, as far as there is.
		var there := (float(fort.grain) if not fort.is_empty() else 0.0) + grain
		var retrieve: Variant = caravan.get("retrieve")
		var taken := minf(there, float(retrieve.grain) if retrieve != null else 0.0) if not fort.is_empty() and fort.status == "standing" else 0.0
		if not fort.is_empty() and grain - taken != 0:
			fort.grain = there - taken
		carried_back = caravan.cargo.duplicate()
		carried_back.grain = float(caravan.cargo.grain) - grain + taken
	elif caravan.get("destinationShipyardId") != null:
		# A shipyard takes what its boat still needs; the rest (everything,
		# if it is paid for or gone) comes back.
		var yard := LocalEvents.find_shipyard(world, int(caravan.destinationShipyardId))
		if yard.get("kind", "boat") == "mountain_city" and yard.get("status") == "done":
			# A built mountain city trades: stone for the grain brought (the
			# rest, sent while it was being paid for, comes back).
			carried_back = caravan.cargo.duplicate()
			carried_back.grain = 0
			carried_back.stone = int(caravan.cargo.stone) + floori(float(caravan.cargo.grain) * float(data.events.kinds.mountain_city.stonePerGrain))
		elif not yard.is_empty() and yard.status == "open":
			var sent := LocalVillage.resources(func(k: String) -> int: return maxi(0, mini(int(caravan.cargo[k]), int(yard.cost[k]) - int(yard.paid[k]))))
			if total(sent) > 0:
				LocalEvents.pay_into(server, world, yard, sent, int(event.dueAt))
			carried_back = LocalVillage.resources(func(k: String) -> int: return int(caravan.cargo[k]) - int(sent[k]))
		else:
			carried_back = caravan.cargo.duplicate()
	elif caravan.destinationVillageId == null:
		var vault: Dictionary = world.vault
		if caravan.kind == "deliver":
			var stored := store(vault.amounts, vault_capacity(data, int(vault.level)), caravan.cargo)
			vault.amounts = stored.amounts
			carried_back = stored.leftover
		else:
			var taken := withdraw(vault.amounts, caravan.cargo)
			vault.amounts = taken.amounts
			carried_back = taken.taken
	else:
		var village := server.find_village(world, int(caravan.destinationVillageId))
		var received := receive(village.state.ledger, int(event.dueAt), caravan.cargo)
		# What it was told to bring back, as far as there is.
		var there := LocalLedger.amounts_at(received.ledger, int(event.dueAt))
		var retrieve: Variant = caravan.get("retrieve")
		var taken := LocalVillage.resources(func(k: String) -> float:
			return maxf(0.0, minf(float(retrieve[k]), floorf(float(there[k])))) if retrieve != null else 0.0)
		village.state.ledger = LocalLedger.spend(received.ledger, int(event.dueAt), taken) if total(taken) > 0 else received.ledger
		carried_back = LocalVillage.resources(func(k: String) -> float: return float(received.leftover[k]) + float(taken[k]))
		changed.append(["village", village.id])
		var sender := server.find_village(world, int(caravan.villageId))
		if int(sender.ownerAccountId) != int(village.ownerAccountId):
			LocalInbox.tell(server, world, village.ownerAccountId, {"kind": "caravan_delivered", "tier": "digest",
				"title": "A caravan from {sender} reached {village}", "body": "It brought {amount} resources.",
				"vars": {"sender": sender.name, "village": village.name, "amount": total(caravan.cargo) - total(received.leftover)}}, int(event.dueAt))
	caravan.status = "returning"
	caravan.carriedBack = carried_back
	# The way home goes straight: no halts where it waited for a fire.
	var straight := without_halts(caravan.path)
	caravan.path = straight
	caravan.returnsAt = int(caravan.arrivesAt) + int(straight[-1].atMs)
	plan_ambushes(server, world, caravan, "back", int(event.dueAt))
	server.schedule(world, int(caravan.returnsAt), "caravan_return", {"caravanId": caravan.id})
	changed.append(["world"])


## Home again. What doesn't fit in a full storehouse is lost.
static func on_caravan_return(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var caravan := find_caravan(world, int(event.payload.caravanId))
	if caravan.is_empty() or caravan.status != "returning" or int(caravan.returnsAt) != int(event.dueAt):
		return
	var village := server.find_village(world, int(caravan.villageId))
	var back: Variant = caravan.carriedBack
	# Its escort is home too, back on garrison rations.
	var state: Dictionary = village.state
	for unit in caravan.escort:
		state = LocalVillage.return_home(server.data, state, unit, int(caravan.escort[unit]), int(event.dueAt), world.speed)
	var received := receive(state.ledger, int(event.dueAt), back if back != null else {"wood": 0, "stone": 0, "grain": 0, "iron": 0})
	state = state.duplicate()
	state.ledger = received.ledger
	village.state = state
	caravan.status = "done"
	changed.append(["village", village.id])
	changed.append(["world"])


static func on_vault_upgrade(_server: LocalServer, world: Dictionary, _event: Dictionary, changed: Array) -> void:
	var vault: Dictionary = world.vault
	if vault.upgradingTo == null:
		return
	vault.level = vault.upgradingTo
	vault.upgradingTo = null
	vault.upgradeCompletesAt = null
	changed.append(["world"])


# --- Ambushes (scheduler/camps.ts) -----------------------------------------------

static func _has_goods(r: Variant) -> bool:
	return r != null and r.values().any(func(n: Variant) -> bool: return float(n) > 0)


## A caravan sets out ("out") or turns for home ("back"): the first camp it
## passes close to ambushes it.
static func plan_ambushes(server: LocalServer, world: Dictionary, caravan: Dictionary, leg: String, from: int) -> void:
	var goods: Variant = caravan.cargo if leg == "out" else caravan.carriedBack
	if not _has_goods(goods):
		return
	var travel := int(caravan.path[-1].atMs)
	var path: Array = caravan.path
	if leg != "out":
		path = []
		for i in range(caravan.path.size() - 1, -1, -1):
			var s: Dictionary = caravan.path[i]
			path.append({"q": s.q, "r": s.r, "atMs": travel - int(s.atMs)})
	var best: Dictionary = {}
	var camps: Array = world.camps.filter(func(c: Dictionary) -> bool: return c.status == "active" and not c.kind in LocalBattles.EVENT_CAMPS)
	camps.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return a.id < b.id)
	for camp in camps:
		var cell := Vector2i(camp.q, camp.r)
		var step: Dictionary = {}
		for s in path:
			if HexMath.distance(Vector2i(s.q, s.r), cell) <= int(server.data.camps.ambush.reach):
				step = s
				break
		if step.is_empty():
			continue
		var at := int(caravan.departsAt if leg == "out" else caravan.arrivesAt) + int(step.atMs)
		if at < from:
			continue
		if best.is_empty() or at < int(best.at):
			best = {"campId": camp.id, "at": at}
	if best.is_empty():
		return
	if server.pending(world, "caravan_ambush", {"caravanId": caravan.id, "leg": leg}):
		return
	server.schedule(world, int(best.at), "caravan_ambush", {"caravanId": caravan.id, "campId": best.campId, "leg": leg})


## A new camp: caravans already on the road near it may be ambushed.
static func plan_ambushes_for(server: LocalServer, world: Dictionary, at: int) -> void:
	for caravan in world.caravans:
		if caravan.status == "done" or caravan.ambush != null:
			continue
		plan_ambushes(server, world, caravan, "out" if caravan.status == "outbound" else "back", at)


## sim/camps.ts ambush: {beatenOff, lost, escortLosses}.
static func ambush(data: Dictionary, escort: Dictionary, escort_stats: Callable, camp: Dictionary, front: String, cargo: Dictionary) -> Dictionary:
	var rules: Dictionary = data.camps.ambush
	var strength := func(units: Dictionary, stats: Callable) -> float:
		var sum := 0.0
		for unit in units:
			sum += int(units[unit]) * float(stats.call(unit).attack)
		return sum
	var own: float = strength.call(escort, escort_stats)
	var theirs: float = strength.call(camp, LocalBattle.enemy_stats(data, front))
	if own > 0 and own >= theirs * float(rules.escortRatio):
		return {"beatenOff": true, "lost": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "escortLosses": {}}
	var losses := {}
	for unit in escort:
		var dead := ceili(int(escort[unit]) * float(rules.escortLoss))
		if dead > 0:
			losses[unit] = dead
	return {"beatenOff": false, "lost": LocalVillage.resources(func(kind: String) -> int: return floori(float(cargo[kind]) * float(rules.cargoShare))),
		"escortLosses": losses}


static func on_caravan_ambush(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var data := server.data
	var p: Dictionary = event.payload
	var caravan := find_caravan(world, int(p.caravanId))
	var camp: Dictionary = {}
	for c in world.camps:
		if int(c.id) == int(p.campId):
			camp = c
	var expected := "outbound" if p.leg == "out" else "returning"
	if caravan.is_empty() or caravan.status != expected or caravan.ambush != null or camp.is_empty() or camp.status != "active":
		return
	var goods: Dictionary = caravan.cargo if p.leg == "out" else (caravan.carriedBack if caravan.carriedBack != null else {"wood": 0, "stone": 0, "grain": 0, "iron": 0})
	var village := server.find_village(world, int(caravan.villageId))
	var result := ambush(data, caravan.escort, LocalBattle.player_stats(data, village.state.bonuses, false), camp.units, camp.front, goods)
	var left := LocalVillage.resources(func(kind: String) -> float: return float(goods[kind]) - float(result.lost[kind]))
	var escort := {}
	for unit in caravan.escort:
		var n := int(caravan.escort[unit]) - int(result.escortLosses.get(unit, 0))
		if n > 0:
			escort[unit] = n
	if not result.escortLosses.is_empty():
		var state: Dictionary = village.state
		for unit in result.escortLosses:
			state = LocalVillage.lose_away(data, state, unit, int(result.escortLosses[unit]), int(event.dueAt), world.speed)
		village.state = state
		changed.append(["village", village.id])
	caravan.ambush = {"campId": camp.id, "q": camp.q, "r": camp.r, "at": LocalTime.iso(int(event.dueAt)), "beatenOff": result.beatenOff,
		"lost": result.lost, "escortLosses": result.escortLosses}
	if p.leg == "out":
		caravan.cargo = left
	else:
		caravan.carriedBack = left
	caravan.escort = escort
	LocalInbox.tell(server, world, village.ownerAccountId, {"kind": "ambush", "tier": "digest" if result.beatenOff else "push",
		"title": "A caravan from {village} beat off an ambush" if result.beatenOff else "A caravan from {village} was ambushed",
		"body": "Its escort drove off the {enemy} at ({q}, {r})." if result.beatenOff else "It lost {lost} of its load near ({q}, {r}).",
		"vars": {"village": village.name, "enemy": "beasts" if camp.kind == "lair" else "bandits", "q": camp.q, "r": camp.r,
			"lost": int(total(result.lost))}}, int(event.dueAt))
	changed.append(["world"])


# --- Views (api/views.ts) ----------------------------------------------------------

## On the road, plus the five most recent finished trips, newest first.
static func caravans_view(world: Dictionary) -> Array:
	var on_road: Array = world.caravans.filter(func(c: Dictionary) -> bool: return c.status != "done")
	var done: Array = world.caravans.filter(func(c: Dictionary) -> bool: return c.status == "done")
	done.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.returnsAt) > int(b.returnsAt))
	var shown: Array = on_road + done.slice(0, 5)
	shown.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		return int(a.departsAt) > int(b.departsAt) or (int(a.departsAt) == int(b.departsAt) and int(a.id) > int(b.id)))
	return shown.map(caravan_view)


static func caravan_view(c: Dictionary) -> Dictionary:
	return {"id": c.id, "villageId": c.villageId, "destinationVillageId": c.destinationVillageId, "destinationFortId": c.get("destinationFortId"),
		"destinationShipyardId": c.get("destinationShipyardId"), "kind": c.kind, "caravans": c.caravans,
		"cargo": c.cargo, "carriedBack": c.carriedBack, "status": c.status, "path": c.path.map(func(s: Dictionary) -> Array: return [s.q, s.r, s.atMs]),
		"departsAt": LocalTime.iso(c.departsAt), "arrivesAt": LocalTime.iso(c.arrivesAt), "returnsAt": LocalTime.iso(c.returnsAt),
		"escort": c.escort, "ambush": c.ambush, "retrieve": c.get("retrieve")}


static func vault_view(data: Dictionary, vault: Dictionary) -> Dictionary:
	return {"level": vault.level, "amounts": vault.amounts, "capacity": vault_capacity(data, int(vault.level)), "upgradingTo": vault.upgradingTo,
		"upgradeCompletesAt": LocalTime.iso(vault.upgradeCompletesAt) if vault.upgradeCompletesAt != null else null}


# --- Abandoning a village (commands/village.ts abandonVillageCommand) ---------

## Gives up a quiet village: a share of what stood there goes to the vault,
## its garrison and the hero standing there move to the owner's nearest other
## standing village, and the village is gone (with what the server's rows
## lose or forget along with it). {} or {"error"}.
static func abandon_village(server: LocalServer, world: Dictionary, village: Dictionary, now: int) -> Dictionary:
	var data := server.data
	var id := int(village.id)
	if village.refuge:
		return LocalVillage.rule("A refugee camp is not yours to abandon")
	var home := Vector2i(village.q, village.r)
	var to: Dictionary = {}
	for v in world.villages:
		if int(v.id) != id and v.ownerAccountId != null and int(v.ownerAccountId) == int(village.ownerAccountId) and v.ruin == null:
			if to.is_empty() or HexMath.distance(Vector2i(v.q, v.r), home) < HexMath.distance(Vector2i(to.q, to.r), home):
				to = v
	if to.is_empty():
		return LocalVillage.rule("Its people need another standing village of yours to move to")
	if village.state.besieged or world.battles.any(func(b: Dictionary) -> bool: return b.villageId != null and int(b.villageId) == id and b.status == "ongoing"):
		return LocalVillage.rule("Not while a battle is fought there")
	if world.waves.any(func(w: Dictionary) -> bool: return w.targetVillageId != null and int(w.targetVillageId) == id and w.status in ["marching", "arrived", "battling", "razing"]):
		return LocalVillage.rule("A horde is on its way there")
	var state := LocalVillage.complete_training(village.state, now)
	if not state.queue.is_empty() or not state.training.is_empty():
		return LocalVillage.rule("Wait for its builds and training to finish")
	if state.away.values().any(func(n: Variant) -> bool: return int(n) > 0):
		return LocalVillage.rule("Wait for everyone away to come home")
	if world.caravans.any(func(c: Dictionary) -> bool:
		return c.status != "done" and (int(c.villageId) == id or (c.destinationVillageId != null and int(c.destinationVillageId) == id))):
		return LocalVillage.rule("Not while caravans are on the road to or from it")
	if world.armies.any(func(a: Dictionary) -> bool:
		return a.status != "done" and (int(a.homeVillageId) == id or (a.targetVillageId != null and int(a.targetVillageId) == id))):
		return LocalVillage.rule("Not while armies march from it, to it or stand guard there")
	# (Its standing orders' checks go with it.)
	var its_own := func(e: Dictionary) -> bool: return e.status == "pending" and e.payload.get("villageId") != null and int(e.payload.villageId) == id
	if world.events.any(func(e: Dictionary) -> bool: return its_own.call(e) and e.type != "orders_check"):
		return LocalVillage.rule("It still has work under way")
	var hero: Dictionary = {}
	for h in world.heroes:
		if h.villageId != null and int(h.villageId) == id:
			hero = h
	if not hero.is_empty() and hero.status == "traveling":
		return LocalVillage.rule("%s is on the way there" % hero.name)
	var generals: Array = world.generals.filter(func(g: Dictionary) -> bool: return g.villageId != null and int(g.villageId) == id)
	for g in generals:
		if g.status == "traveling":
			return LocalVillage.rule("%s is on the way there" % g.name)

	if LocalVillage.research_per_hour(data, village.state.plots, world.speed) > 0:
		LocalResearch.settle_points(server, world, int(village.ownerAccountId), now)
	var refund := LocalVillage.refund_of(data, village.state.plots, float(data.buildings.village.abandonRefund))
	world.vault.amounts = store(world.vault.amounts, vault_capacity(data, int(world.vault.level)), refund).amounts
	to.state = LocalVillage.join_garrison(data, LocalVillage.complete_training(to.state, now), state.garrison, now, world.speed)
	if not hero.is_empty():
		hero.villageId = to.id
	for g in generals:
		g.villageId = to.id
	# What goes with the village's row (ON DELETE CASCADE), and what forgets it
	# (ON DELETE SET NULL).
	var other := func(key: String) -> Callable:
		return func(row: Dictionary) -> bool: return row.get(key) == null or int(row[key]) != id
	world.events = world.events.filter(func(e: Dictionary) -> bool: return not its_own.call(e))
	world.villages = world.villages.filter(other.call("id"))
	for list in ["battles", "raids", "missions", "orders"]:
		world[list] = world[list].filter(other.call("villageId"))
	world.caravans = world.caravans.filter(func(c: Dictionary) -> bool: return other.call("villageId").call(c) and other.call("destinationVillageId").call(c))
	world.expeditions = world.expeditions.filter(other.call("villageId"))
	world.armies = world.armies.filter(func(a: Dictionary) -> bool: return other.call("homeVillageId").call(a) and other.call("targetVillageId").call(a))
	for pair in [["expeditions", "foundedVillageId"], ["research", "villageId"], ["forts", "villageId"], ["rivers", "builtBy"], ["roads", "builtBy"], ["walls", "builtBy"],
			["leaders", "grudgeVillageId"], ["waves", "targetVillageId"]]:
		for row in world.get(pair[0], []):
			if row.get(pair[1]) != null and int(row[pair[1]]) == id:
				row[pair[1]] = null
	return {}
