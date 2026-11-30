class_name LocalIce
extends RefCounted
## Frozen lakes for the local engine: server/src/sim/ice.ts and the
## scheduler's army_ice and wave_ice (scheduler/ice.ts). In their season the
## lakes freeze: boats keep off them; armies told to cross the ice, and
## hordes, may walk over them, each lake hex entered a chance to fall through.

const MASK := 0xffffffff


## Until when the lakes stay frozen, if they are at `at` (null: open water).
static func ice_until(data: Dictionary, world: Dictionary, at: int) -> Variant:
	if world.get("startedAt") == null:
		return null
	var now := LocalSeasons.season_at(data, world, at)
	return int(now.endsAt) if String(now.season) == String(data.seasons.ice.season) else null


## The world's land with its lakes as they are at `at` (scheduler/ice.ts landAt).
static func land_at(data: Dictionary, world: Dictionary, at: int) -> Dictionary:
	return LocalLand.frozen_land(LocalHordes.land_of(world), ice_until(data, world, at))


## The steps of `path` that walk onto a frozen lake (not along a boat's lane).
static func ice_steps(land: Dictionary, path: Array) -> Array:
	var out: Array = []
	if land.get("iceUntil") == null:
		return out
	var lanes := LocalLand.lanes_of(land)
	for i in range(1, path.size()):
		var to := Vector2i(int(path[i].q), int(path[i].r))
		if land.terrain.get(LocalLand.key(to)) != "lake":
			continue
		if lanes.has(LocalLand.edge_key(Vector2i(int(path[i - 1].q), int(path[i - 1].r)), to)):
			continue
		out.append(i)
	return out


## Whether every step onto the ice (and `lag_ms` after the last) comes
## before the thaw, the path's times counted from `base_at`.
static func crossed_in_time(land: Dictionary, path: Array, steps: Array, base_at: int, lag_ms := 0) -> bool:
	if steps.is_empty() or land.get("iceUntil") == null:
		return true
	return base_at + int(path[steps[-1]].atMs) + lag_ms < int(land.iceUntil)


static func drown_chance(data: Dictionary, units: int) -> float:
	return minf(1.0, float(data.seasons.ice.drownPerUnit) * maxi(0, units))


static func drowns(data: Dictionary, units: int, tiles: int, seed_value: int) -> bool:
	var chance := drown_chance(data, units)
	if chance <= 0.0:
		return false
	var rng := LocalRng.new(seed_value & MASK)
	for i in tiles:
		if rng.next() < chance:
			return true
	return false


## {size, count}: parties of at most partySize, one after another.
static func horde_parties(data: Dictionary, units: int) -> Dictionary:
	var size := maxi(1, mini(units, int(data.seasons.ice.hordes.partySize)))
	return {"size": size, "count": maxi(1, ceili(float(units) / size))}


static func horde_ice_risk(data: Dictionary, units: int) -> float:
	return float(data.seasons.ice.hordes.riskCost) * drown_chance(data, int(horde_parties(data, units).size))


static func parties_lost(data: Dictionary, units: int, tiles: int, seed_value: int) -> int:
	var parties := horde_parties(data, units)
	var size := int(parties.size)
	var count := int(parties.count)
	var lost := 0
	for p in count:
		var in_party := size if p < count - 1 else units - size * (count - 1)
		if drowns(data, in_party, tiles, (seed_value ^ LocalRng.imul(p + 1, 0x85ebca6b)) & MASK):
			lost += 1
	return lost


static func ice_seed(seed_value: int, id: int, step: int) -> int:
	return (seed_value ^ LocalRng.imul(id + 1, 0x9e3779b1) ^ LocalRng.imul(step + 1, 0xc2b2ae35)) & MASK


## sim/waves.ts iceLag: how long the parties after the first wait to cross.
static func ice_lag(data: Dictionary, path: Array, on_ice: Array, units: int) -> int:
	var count := int(horde_parties(data, units).count)
	var crossing := int(path[on_ice[-1]].atMs) - int(path[int(on_ice[0]) - 1].atMs)
	return (count - 1) * crossing


## An army told to cross the ice with a frozen lake ahead (scheduler/ice.ts
## planArmyIce): looked at as it steps onto the first.
static func plan_army_ice(server: LocalServer, world: Dictionary, army: Dictionary, land: Dictionary, at: int) -> void:
	if not army.get("crossIce", false) or land.get("iceUntil") == null:
		return
	var returning: bool = army.status == "returning"
	var road: Array = LocalLogistics.reversed_route(army.path) if returning else army.path
	var base: int = int(army.leavesAt) if returning else int(army.departsAt)
	var ahead: Array = ice_steps(land, road).filter(func(i: int) -> bool: return base + int(road[i].atMs) >= at)
	if ahead.is_empty():
		return
	var arrive: int = int(army.returnsAt) if returning else int(army.arrivesAt)
	server.schedule(world, base + int(road[ahead[0]].atMs), "army_ice", {"armyId": army.id, "arrive": arrive, "tiles": ahead.size()})


## A horde with frozen lakes ahead on its road (planWaveIce).
static func plan_wave_ice(server: LocalServer, world: Dictionary, wave: Dictionary, at: int) -> void:
	if wave.status != "marching" or wave.get("path") == null or wave.get("arrivesAt") == null:
		return
	var land := land_at(server.data, world, at)
	if land.get("iceUntil") == null:
		return
	var base := int(wave.spawnAt)
	var ahead: Array = ice_steps(land, wave.path).filter(func(i: int) -> bool: return base + int(wave.path[i].atMs) >= at)
	if ahead.is_empty():
		return
	server.schedule(world, base + int(wave.path[ahead[0]].atMs), "wave_ice", {"waveId": wave.id, "arrive": int(wave.arrivesAt), "tiles": ahead.size()})


static func _minutes(at: int) -> int:
	return floori(at / 60000.0)


## army_ice: the army may fall through, all of it.
static func on_army_ice(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var payload: Dictionary = event.payload
	var army := LocalArmies.find_army(world, int(payload.armyId))
	if army.is_empty() or not army.status in ["marching", "returning"]:
		return
	var arrive: int = int(army.returnsAt) if army.status == "returning" and army.get("returnsAt") != null else (int(army.arrivesAt) if army.status == "marching" else -1)
	if arrive != int(payload.arrive):
		return
	var units := LocalBattle.total(army.units)
	var at := int(event.dueAt)
	if not drowns(server.data, units, int(payload.tiles), ice_seed(int(world.seed), int(army.id), _minutes(at))):
		return
	var home := server.find_village(world, int(army.homeVillageId))
	var name: String = home.get("name", "") if not home.is_empty() else ""
	LocalArmies.end_army(server, world, army, at)
	LocalInbox.tell(server, world, army.ownerAccountId, {"kind": "battle_result", "tier": "push", "title": "An army from {village} fell through the ice",
		"body": "The lake gave way under all {units} of them; none came back.", "vars": {"village": name, "units": units}}, at)
	changed.append(["world"])


## wave_ice: the parties that fall through are gone; the rest go on.
static func on_wave_ice(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var data := server.data
	var payload: Dictionary = event.payload
	var wave := server.find_wave(world, int(payload.waveId))
	if wave.is_empty() or wave.status != "marching" or wave.get("arrivesAt") == null or int(wave.arrivesAt) != int(payload.arrive):
		return
	var at := int(event.dueAt)
	var units := LocalBattle.total(wave.composition)
	var count := int(horde_parties(data, units).count)
	var lost := parties_lost(data, units, int(payload.tiles), ice_seed(int(world.seed), int(wave.id), _minutes(at)))
	if lost == 0:
		return
	var drowned := units
	if lost >= count:
		wave.status = "dispersed"
		wave.endsAt = at
		if wave.get("errand") != null:
			LocalBridgeCommands.after_errand(server, world, wave, "dispersed", at)
	else:
		var rest := {}
		drowned = 0
		for unit in wave.composition:
			var n := int(wave.composition[unit])
			var gone := floori(float(n * lost) / count)
			drowned += gone
			if n - gone > 0:
				rest[unit] = n - gone
		wave.composition = rest
	for member in world.members:
		LocalInbox.tell(server, world, member.accountId, {"kind": "event", "tier": "digest", "title": "A horde fell through the ice",
			"body": "{units} of the {front} drowned crossing a frozen lake.", "vars": {"units": drowned, "front": wave.front}}, at)
	changed.append(["world"])
