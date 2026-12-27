class_name EventText
extends RefCounted
## The daily map events still going (data/events.json): captives held in a
## camp, a forbidding ruin, a shipyard being paid for or built, and how far
## along a boat and the raiders coming for it are.


## Every event on the map now, soonest to end first:
## [{kind: "captives"|"ruin"|"shipyard", cell: Vector2i, item: the camp, site or shipyard}].
static func active(camps: Array, sites: Array, shipyards: Array) -> Array:
	var out: Array = []
	for camp in camps:
		if camp.get("kind") in ["captives", "cultists"]:
			out.append({"kind": String(camp.kind), "cell": Vector2i(int(camp.q), int(camp.r)), "item": camp})
	for site in sites:
		if site.get("hard", false) and site.get("status") == "unexplored":
			out.append({"kind": "ruin", "cell": Vector2i(int(site.q), int(site.r)), "item": site})
	for yard in shipyards:
		if yard.get("status") != "done":
			out.append({"kind": "shipyard", "cell": Vector2i(int(yard.q), int(yard.r)), "item": yard})
	out.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return _ends(a) < _ends(b))
	return out


## When an event goes or is next decided (seconds; INF when nothing presses).
static func _ends(event: Dictionary) -> float:
	var item: Dictionary = event.item
	# A boat being built: the next raid, or when it is done.
	var keys := ["nextRaidAt", "completesAt"] if item.get("status") == "building" else ["endsAt"]
	for key in keys:
		if item.get(key) != null:
			return TimeUtil.parse_iso(String(item[key]))
	return INF


## The trading places (events.json): a mountain city, a forest fortress, a
## great mountain mine. Each sentence about one is written out whole for
## each (and for each resource), for the translations.
const PLACES := ["mountain_city", "forest_fortress", "mountain_mine"]
const PLACE_ART := {"mountain_city": "map/mountain_city", "forest_fortress": "site/old_hillfort", "mountain_mine": "map/outpost_mine"}


## Whether a project is a trading place (else a boat at a shipyard).
static func is_city(yard: Dictionary) -> bool:
	return String(yard.get("kind", "boat")) in PLACES


## The rules a project is built by (events.json shipyard, or its trading place's).
static func project_rules(data: Dictionary, yard: Dictionary) -> Dictionary:
	return data.events.kinds[String(yard.kind)] if is_city(yard) else data.events.kinds.shipyard


## A trading place's name ("Forest fortress").
static func place_name(yard: Dictionary) -> String:
	match String(yard.get("kind", "")):
		"forest_fortress":
			return UI.t("Forest fortress")
		"mountain_mine":
			return UI.t("Great mountain mine")
	return UI.t("Mountain city")


## "Forest fortress at (3, -2)".
static func place_at(yard: Dictionary, cell: Vector2i) -> String:
	match String(yard.get("kind", "")):
		"forest_fortress":
			return UI.t("Forest fortress at (%d, %d)") % [cell.x, cell.y]
		"mountain_mine":
			return UI.t("Great mountain mine at (%d, %d)") % [cell.x, cell.y]
	return UI.t("Mountain city at (%d, %d)") % [cell.x, cell.y]


## A caravan's destination: "the forest fortress at (3, -2)".
static func place_to(yard: Dictionary) -> String:
	match String(yard.get("kind", "")):
		"forest_fortress":
			return UI.t("the forest fortress at (%d, %d)") % [int(yard.q), int(yard.r)]
		"mountain_mine":
			return UI.t("the great mountain mine at (%d, %d)") % [int(yard.q), int(yard.r)]
	return UI.t("the mountain city at (%d, %d)") % [int(yard.q), int(yard.r)]


static func place_art(yard: Dictionary) -> String:
	return String(PLACE_ART.get(String(yard.get("kind", "")), "map/mountain_city"))


static func _beasts(yard: Dictionary) -> bool:
	return yard.get("kind") == "forest_fortress"


## "8 monsters strike in 2h" (beasts at a forest fortress); `here` on its panel.
static func strike_line(yard: Dictionary, raiders: int, wait: String, here := false) -> String:
	if _beasts(yard):
		return (UI.t("%d beasts strike here in %s") if here else UI.t("%d beasts strike in %s")) % [raiders, wait]
	return (UI.t("%d monsters strike here in %s") if here else UI.t("%d monsters strike in %s")) % [raiders, wait]


## How long it is built, and how often it is struck.
static func build_time_text(yard: Dictionary, rules: Dictionary) -> String:
	if _beasts(yard):
		return UI.t("When it is paid for, it takes %d hours to build, and beasts come every %d hours.") % [int(rules.buildHours), int(rules.raidEveryHours)]
	return UI.t("When it is paid for, it takes %d hours to build, and monsters come every %d hours.") % [int(rules.buildHours), int(rules.raidEveryHours)]


## What an army that comes home when done does at a trading place.
static func guard_text(yard: Dictionary) -> String:
	if _beasts(yard):
		return UI.t("Come home when done: they guard the forest fortress against the beasts until it stands, then march home with what they carry.")
	if yard.get("kind") == "mountain_mine":
		return UI.t("Come home when done: they guard the great mountain mine against the monsters until it is open, then march home with what they carry.")
	return UI.t("Come home when done: they guard the mountain city against the monsters until it stands, then march home with what they carry.")


## What a built trading place gives for each grain: {resource, perGrain}.
static func trade(data: Dictionary, yard: Dictionary) -> Dictionary:
	return project_rules(data, yard).get("trade", {"resource": "stone", "perGrain": 1})


## A trade rate as written ("1", "1.5").
static func rate_text(rate: float) -> String:
	return str(int(rate)) if is_equal_approx(rate, roundf(rate)) else String.num(rate, 2)


## "A caravan that brings it grain brings back 1 iron for each."
static func trade_text(data: Dictionary, yard: Dictionary) -> String:
	var t := trade(data, yard)
	var rate := rate_text(float(t.perGrain))
	match String(t.resource):
		"wood":
			return UI.t("A caravan that brings it grain brings back %s wood for each.") % rate
		"iron":
			return UI.t("A caravan that brings it grain brings back %s iron for each.") % rate
	return UI.t("A caravan that brings the city grain brings back %s stone for each.") % rate


## A caravan's load of grain to a built trading place, and what it brings back.
static func trade_load_text(data: Dictionary, yard: Dictionary, grain: int) -> String:
	var t := trade(data, yard)
	var rate := float(t.perGrain)
	var back := floori(grain * rate)
	match String(t.resource):
		"wood":
			return UI.t("The forest fortress trades %s wood for each grain: this load brings back %d wood.") % [rate_text(rate), back]
		"iron":
			return UI.t("The great mountain mine trades %s iron for each grain: this load brings back %d iron.") % [rate_text(rate), back]
	return UI.t("The mountain city trades %s stone for each grain: this load brings back %d stone.") % [rate_text(rate), back]


## The button that sends a village's grain to trade.
static func trade_button(data: Dictionary, yard: Dictionary, village_name: String) -> String:
	match String(trade(data, yard).resource):
		"wood":
			return UI.t("Trade grain for wood from %s") % village_name
		"iron":
			return UI.t("Trade grain for iron from %s") % village_name
	return UI.t("Trade grain for stone from %s") % village_name


## A trading place in a sentence: what it is, and what it gives once built.
static func place_about(data: Dictionary, yard: Dictionary) -> String:
	var rules := project_rules(data, yard)
	var rate := rate_text(float(trade(data, yard).perGrain))
	match String(yard.get("kind", "")):
		"forest_fortress":
			return UI.t("A group project: woodsmen raise a fortress in the forest. Once it stands, a caravan that brings it grain brings back %s wood for each, for good. Beasts of the forest strike while it is built.") % rate
		"mountain_mine":
			return UI.t("A group project: miners open a great mine in the mountain. Once it is open, a caravan that brings it grain brings back %s iron for each, for good. Monsters from under the mountain strike while it is dug.") % rate
	return UI.t("A group project: masons raise a city in the mountain. Once it stands, every village of every player produces %d%% more of every resource, for good. Monsters from under the mountain strike while it is built.") % roundi(float(rules.productionBonus) * 100.0)


## A built trading place, in a line.
static func stands_text(data: Dictionary, yard: Dictionary) -> String:
	match String(yard.get("kind", "")):
		"forest_fortress":
			return UI.t("The forest fortress stands, for good.")
		"mountain_mine":
			return UI.t("The great mountain mine is open, for good.")
	return UI.t("The city stands: every village produces %d%% more of every resource.") % roundi(float(project_rules(data, yard).productionBonus) * 100.0)


## How much of a shipyard's cost has been paid (0..1).
static func paid_share(yard: Dictionary) -> float:
	var cost := 0.0
	var paid := 0.0
	for kind in yard.get("cost", {}):
		cost += float(yard.cost[kind])
		paid += minf(float(yard.get("paid", {}).get(kind, 0)), float(yard.cost[kind]))
	return 1.0 if cost <= 0.0 else paid / cost


## How far along a boat being built is (0..1): the work left against its
## buildHours (raids that burn work push it back).
static func build_share(data: Dictionary, yard: Dictionary, now: float, world_speed: float) -> float:
	if yard.get("status") == "done":
		return 1.0
	if yard.get("status") != "building" or yard.get("completesAt") == null:
		return 0.0
	var span := float(project_rules(data, yard).buildHours) * 3600.0 / world_speed
	var left := TimeUtil.parse_iso(String(yard.completesAt)) - now
	return clampf(1.0 - left / span, 0.0, 1.0) if span > 0.0 else 1.0


## How close the next raiders are to a shipyard (0: just set out, 1: they
## strike), over the raidEveryHours between raids; -1 when none are coming.
static func raid_share(data: Dictionary, yard: Dictionary, now: float, world_speed: float) -> float:
	if yard.get("status") != "building" or yard.get("nextRaidAt") == null:
		return -1.0
	var span := float(project_rules(data, yard).raidEveryHours) * 3600.0 / world_speed
	var left := TimeUtil.parse_iso(String(yard.nextRaidAt)) - now
	return clampf(1.0 - left / span, 0.0, 1.0) if span > 0.0 else 1.0


## The event's name for the list: "Captives at (-2, 1)".
static func title(event: Dictionary) -> String:
	var cell: Vector2i = event.cell
	match String(event.kind):
		"captives":
			return UI.t("Captives at (%d, %d)") % [cell.x, cell.y]
		"cultists":
			return UI.t("Cultists' ritual at (%d, %d)") % [cell.x, cell.y]
		"ruin":
			return UI.t("Forbidding ruin at (%d, %d)") % [cell.x, cell.y]
	if is_city(event.get("item", {})):
		return place_at(event.item, cell)
	return UI.t("Shipyard at (%d, %d)") % [cell.x, cell.y]


## Its state now, in a line.
static func state(data: Dictionary, event: Dictionary, now: float, world_speed: float) -> String:
	var item: Dictionary = event.item
	if event.kind == "shipyard":
		if item.status == "building":
			var built := roundi(build_share(data, item, now, world_speed) * 100.0)
			var ready := TimeUtil.format_duration(TimeUtil.parse_iso(String(item.completesAt)) - now)
			var line := (UI.t("%d%% built · ready in %s") if is_city(item) else UI.t("Boat %d%% built · ready in %s")) % [built, ready]
			if item.get("nextRaidAt") != null:
				var strike := TimeUtil.format_duration(TimeUtil.parse_iso(String(item.nextRaidAt)) - now)
				line += " · " + (strike_line(item, int(item.raiders), strike) if is_city(item) else UI.t("%d raiders strike in %s") % [int(item.raiders), strike])
			return line
		var paid := UI.t("%d%% paid") % roundi(paid_share(item) * 100.0)
		if item.get("endsAt") != null and paid_share(item) <= 0.0:
			paid += " · " + UI.t("gone in %s") % TimeUtil.format_duration(TimeUtil.parse_iso(String(item.endsAt)) - now)
		return paid
	if event.kind == "cultists" and item.get("endsAt") != null:
		return UI.t("The ritual ends in %s") % TimeUtil.format_duration(TimeUtil.parse_iso(String(item.endsAt)) - now)
	if item.get("endsAt") == null:
		return UI.t("An army is on its way")
	return UI.t("Gone in %s, unless an army is on its way") % TimeUtil.format_duration(TimeUtil.parse_iso(String(item.endsAt)) - now)
