class_name WorksText
extends RefCounted
## Words and sums for the Holy City's works (data/horde.json
## holyCity.works, server sim/cityWorks.ts).

const WORKS := ["walls", "towers", "fire", "hall"]


## A work's level in the world's `cityWorks`.
static func level(works: Dictionary, work: String) -> int:
	return int(works.get("levels", {}).get(work, 0))


## The levels queued, the first being raised (an older world: its one level
## being raised).
static func queue(works: Dictionary) -> Array:
	if works.get("queue") is Array:
		return works.queue
	return [works.building] if works.get("building") is Dictionary else []


## A work's level once what is queued is done.
static func planned_level(works: Dictionary, work: String) -> int:
	var top := level(works, work)
	for q in queue(works):
		if q.work == work:
			top = maxi(top, int(q.level))
	return top


## Whether enough of the bridge stands for the works to begin.
static func open(data: Dictionary, bridge: Dictionary) -> bool:
	return int(bridge.get("stage", 0)) >= int(data.horde.holyCity.works.minStages)


## What a level costs from the vault, and how long it takes (real seconds).
static func cost(data: Dictionary, work: String, at_level: int, speed: float) -> Dictionary:
	var def: Dictionary = data.horde.holyCity.works[work]
	var out := {}
	for kind in BridgeText.KINDS:
		out[kind] = roundi(float(def.cost[kind]) * pow(float(def.costGrowth), at_level - 1))
	return {"cost": out, "seconds": float(def.hours) * pow(float(def.hoursGrowth), at_level - 1) * 3600.0 / speed}


## "Wood 2000, Stone 4000, …"
static func cost_line(cost: Dictionary) -> String:
	var parts := PackedStringArray()
	for kind in BridgeText.KINDS:
		if int(cost.get(kind, 0)) > 0:
			parts.append(UI.t("%s %d") % [UI.resource_name(kind), int(cost[kind])])
	return ", ".join(parts)


## Whether the vault holds all of it.
static func affordable(vault: Dictionary, cost: Dictionary) -> bool:
	for kind in cost:
		if int(vault.get(kind, 0)) < int(cost[kind]):
			return false
	return true
