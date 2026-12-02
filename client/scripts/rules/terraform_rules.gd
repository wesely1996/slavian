class_name TerraformRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_terraform.gd (the server decides). Kept from the local engine.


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
