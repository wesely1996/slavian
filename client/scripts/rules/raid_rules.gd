class_name RaidRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_raids.gd (the server decides). Kept from the local engine.


## sim/raids.ts strikeShare: the share of a scheduled horde gathered at its
## encampment `hours_early` game hours before it sets out.
static func strike_share(data: Dictionary, hours_early: float) -> float:
	var rules: Dictionary = data.raids.strike
	return 1.0 - (1.0 - float(rules.minShare)) * minf(1.0, maxf(0.0, hours_early) / float(rules.gatherHours))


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
	return VillageRules.resources(func(k: String) -> int:
		return WaveRules.js_round((float(rules.loot.perKill[k]) * kills + (float(rules.loot.stronghold[k]) if stronghold else 0.0)) * factor))
