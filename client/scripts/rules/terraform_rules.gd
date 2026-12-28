class_name TerraformRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_terraform.gd (the server decides). Kept from the local engine.


## terraformProblem: why `action` can't be done ("" when it can).
static func problem(data: Dictionary, action: String, terrain: Variant, distance: int, taken: bool, busy: bool, held := false, in_zone := false, on_river := true) -> String:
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
	# A lake: only where a river runs, or beside a lake (terraform.ts).
	if def.get("onRiver", false) and not on_river:
		return "A lake is made where a river runs (along the hex or at its end) or beside a lake"
	return ""


## Whether a lake may be made at `cell`: a river touches it, or a lake lies
## beside it. `terrain`: hex -> terrain id.
static func lake_fits(rivers: Array, terrain: Dictionary, cell: Vector2i) -> bool:
	if touches_river(rivers, cell):
		return true
	for n in HexMath.neighbors(cell):
		if terrain.get(n, "") == "lake":
			return true
	return false


## Whether a river touches `cell`: along one of its edges, or at a corner of
## a river's edge (where one ends). `rivers`: [aq, ar, bq, br, ...] each.
static func touches_river(rivers: Array, cell: Vector2i) -> bool:
	for e in rivers:
		var a := Vector2i(int(e[0]), int(e[1]))
		var b := Vector2i(int(e[2]), int(e[3]))
		if a == cell or b == cell or (HexMath.distance(cell, a) == 1 and HexMath.distance(cell, b) == 1):
			return true
	return false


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
