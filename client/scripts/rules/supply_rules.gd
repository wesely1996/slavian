class_name SupplyRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_supply.gd (the server decides). Kept from the local engine.


static func army_upkeep(data: Dictionary, units: Dictionary, world_speed: float) -> float:
	return VillageRules.upkeep_per_hour(data, units, world_speed)


## The grain an army carries when full: each unit its own `supplyHours`
## game hours of its upkeep, and a wagon its `supplyGrain` on top
## (data/units.json).
static func full_supply(data: Dictionary, units: Dictionary) -> float:
	var total := 0.0
	for unit in units:
		var def: Variant = data.units.units.get(unit)
		if def != null:
			total += (float(def.upkeepPerHour) * float(def.supplyHours) + float(def.get("supplyGrain", 0))) * int(units[unit])
	return total
