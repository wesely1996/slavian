class_name CampRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sched_camps.gd (the server decides). Kept from the local engine.


## sim/battle.ts subtractUnits: what is left, without the units gone.
static func subtract_units(units: Dictionary, losses: Dictionary) -> Dictionary:
	var left := {}
	for unit in units:
		var remaining := int(units[unit]) - int(losses.get(unit, 0))
		if remaining > 0:
			left[unit] = remaining
	return left
