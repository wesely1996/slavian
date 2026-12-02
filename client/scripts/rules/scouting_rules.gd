class_name ScoutingRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_scouting.gd (the server decides). Kept from the local engine.


static func is_scout(data: Dictionary, unit: String) -> bool:
	return data.units.units.get(unit, {}).get("family") == "scout"


## sim/scouting.ts intelOf: what scouts are worth to a report or an army.
static func intel_of(data: Dictionary, units: Dictionary) -> float:
	var sum := 0.0
	for unit in units:
		if int(units[unit]) > 0 and is_scout(data, unit):
			var scouting: Variant = data.units.units[unit].get("scouting")
			sum += int(units[unit]) * (float(scouting.intel) if scouting != null else 1.0)
	return sum


## sim/scouting.ts intelBonus: what an army's scouts add to its attack and defense.
static func intel_bonus(data: Dictionary, units: Dictionary) -> float:
	return minf(float(data.scouting.intel.max), float(data.scouting.intel.perPoint) * intel_of(data, units))


## sim/scouting.ts withIntel: an army's stats with its scouts' intel bonus.
static func with_intel(data: Dictionary, units: Dictionary, stats: Callable) -> Callable:
	var f := 1.0 + intel_bonus(data, units)
	if f == 1.0:
		return stats
	return func(unit: String) -> Dictionary:
		var st: Dictionary = stats.call(unit).duplicate()
		st.attack = float(st.attack) * f
		st.defense = float(st.defense) * f
		return st


## sim/scouting.ts combatants: the units that fight (all but scouts).
## scouting.ts isSupport: a scout, a healer or a wagon. They stand aside in
## battle, never struck, and ride home with their army.
static func is_support(data: Dictionary, unit: String) -> bool:
	var def: Dictionary = data.units.units.get(unit, {})
	return not def.is_empty() and (def.family == "scout" or def.get("heals") != null or def.get("wagon", false) == true)


## scouting.ts combatants: the units that fight; with `wall`, an army's
## wagons drawn into a wagon fort fight too, as a wall before its archers.
static func combatants(data: Dictionary, units: Dictionary, wall := false) -> Dictionary:
	var out := {}
	for unit in units:
		if int(units[unit]) <= 0:
			continue
		if not is_support(data, unit) or (wall and data.units.units.get(unit, {}).get("wagon", false) == true):
			out[unit] = int(units[unit])
	return out
