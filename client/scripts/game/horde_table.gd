class_name HordeTable
extends RefCounted
## The hordes known of as rows of a table: whom each goes for, from which
## front, when it sets out and when it arrives; sorted by a column.

## The columns, in the order shown.
const COLUMNS := ["front", "target", "departs", "arrives"]


## One row per horde: {id, front, target (village id, null for the Holy
## City), departs and arrives (unix seconds, or -1 when not known), source
## (the hex it sets out from, or null), status, threat}.
static func rows(waves: Array) -> Array:
	var out := []
	for wave in waves:
		var forecast: Variant = wave.get("forecast")
		var scheduled: bool = wave.get("status") == "scheduled"
		var target: Variant = wave.get("targetVillageId")
		var arrives: Variant = wave.get("arrivesAt")
		var source: Variant = wave.get("spawn")
		if scheduled and forecast is Dictionary:
			target = forecast.get("targetVillageId")
			arrives = forecast.get("arrivesAt")
			source = forecast.get("spawn")
		var at: Variant = wave.get("spawnAt")
		out.append({
			"id": int(wave.get("id", 0)),
			"front": String(wave.get("front", "")),
			"target": target,
			"known": not scheduled or forecast is Dictionary,
			"departs": TimeUtil.parse_iso(String(at)) if at != null else -1.0,
			"arrives": TimeUtil.parse_iso(String(arrives)) if arrives != null else -1.0,
			"source": Vector2i(int(source.q), int(source.r)) if source is Dictionary else null,
			"status": String(wave.get("status", "")),
			"threat": String(wave.get("threat", "")),
		})
	return out


## `rows` sorted by `column` (one of COLUMNS); names by `name_of` (a village
## id, or null, to its name) and `front_name` (a front to its name). Ties
## fall back to when the horde sets out.
static func sorted(rows_: Array, column: String, ascending: bool, name_of: Callable, front_name: Callable) -> Array:
	var keyed := rows_.map(func(row: Dictionary) -> Array:
		var key: Variant
		match column:
			"front":
				key = String(front_name.call(row.front)).to_lower()
			"target":
				key = String(name_of.call(row.target)).to_lower() if row.known else "\uffff"
			"departs":
				key = float(row.departs)
			_:
				key = float(row.arrives) if float(row.arrives) >= 0.0 else INF
		return [key, float(row.departs), row])
	keyed.sort_custom(func(a: Array, b: Array) -> bool:
		if a[0] == b[0]:
			return a[1] < b[1]
		return (a[0] < b[0]) == ascending)
	return keyed.map(func(entry: Array) -> Dictionary: return entry[2])
