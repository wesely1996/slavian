class_name OrderText
extends RefCounted
## Words for standing orders (see server/src/sim/orders.ts).


static func describe(order: Dictionary, units: Dictionary, forts: Array = [], buildings: Dictionary = {}) -> String:
	match order.kind:
		"train":
			var unit_name: String = UI.t(units.get(order.unit, {"name": order.unit}).name)
			return UI.t("Keep %d %s, %d at a time") % [int(order.target), unit_name, int(order.batch)]
		"rebuild":
			return UI.t("Rebuild raided outposts")
		"surplus":
			return UI.t("Send all above %d%% of storage to the vault") % roundi(float(order.share) * 100.0)
		"supply":
			for f in forts:
				if int(f.id) == int(order.fortId):
					var place := UI.t("the supply point") if f.get("kind", "fort") == "supply" else UI.t("the fort")
					return UI.t("Keep %d grain in %s at (%d, %d)") % [int(order.target), place, int(f.q), int(f.r)]
			return UI.t("Keep %d grain in a store that is gone") % int(order.target)
		"build":
			var building: Variant = order.get("building")
			if building != null:
				return UI.t("Build %s when affordable") % UI.t(String(buildings.get(building, {"name": building}).name))
			return UI.t("Upgrade plot %s when affordable") % String(order.plot)
		"march":
			var when := TimeUtil.parse_iso(String(order.at))
			return UI.t("An army sets out at %s (%d soldiers)") % [TimeUtil.local_clock(when), _soldiers(order.army.units)]
	return String(order.kind)


static func _soldiers(units: Dictionary) -> int:
	var n := 0
	for unit in units:
		n += int(units[unit])
	return n
