class_name ResearchRules
extends RefCounted
## Display-side copy of server/src/sim/research.ts.


## Techs the group knows, and the one it is gathering for or researching
## ({} if none): research is shared.
static func group(research: Array) -> Dictionary:
	var done := {}
	var current := {}
	for entry in research:
		if entry.status == "done":
			done[entry.tech] = true
		elif current.is_empty() or entry.status == "funding":
			current = entry
	return {"done": done, "current": current}


## How much of a tech's cost the members have sent (0..1; 1 for research
## from before it was shared).
static func paid_share(entry: Dictionary) -> float:
	if not entry.get("cost") is Dictionary or not entry.get("paid") is Dictionary:
		return 1.0
	var cost := 0.0
	var paid := 0.0
	for kind in entry.cost:
		cost += float(entry.cost[kind])
		paid += minf(float(entry.paid.get(kind, 0)), float(entry.cost[kind]))
	return 1.0 if cost <= 0.0 else paid / cost


## What a tech being gathered for still needs.
static func still_needed(entry: Dictionary) -> Dictionary:
	var out := {}
	if not entry.get("cost") is Dictionary or not entry.get("paid") is Dictionary:
		return out
	for kind in entry.cost:
		var left := int(entry.cost[kind]) - int(entry.paid.get(kind, 0))
		if left > 0:
			out[kind] = left
	return out


## Techs `account_id` knows, and the one they are researching ({} if none).
static func progress(research: Array, account_id: int) -> Dictionary:
	var done := {}
	var current := {}
	for entry in research:
		if int(entry.accountId) != account_id:
			continue
		if entry.status == "done":
			done[entry.tech] = true
		else:
			current = entry
	return {"done": done, "current": current}


## Why the tech can't be started ("" when it can).
static func problem(data: Dictionary, tech: String, academy_level: int, done: Dictionary, researching: bool, scrolls: Dictionary = {}, bridge_stages := 0) -> String:
	var def: Dictionary = data.research.techs.get(tech, {})
	if def.is_empty():
		return UI.t("Unknown tech.")
	if done.has(tech):
		return UI.t("Known.")
	if researching:
		return UI.t("One tech at a time.")
	var scroll: Variant = def.get("requiresScroll")
	if scroll != null and not scrolls.has(scroll):
		return UI.t("Needs the %s scroll.") % UI.t(data.lore.scrolls.get(scroll, {}).get("name", scroll))
	if academy_level < int(def.academyLevel):
		return UI.t("Needs an Academy of level %d.") % int(def.academyLevel)
	if def.get("bridgeStages") != null and bridge_stages < int(def.bridgeStages):
		return UI.t("Opens once %d stages of the bridge stand.") % int(def.bridgeStages)
	var missing := PackedStringArray()
	for required in def.requires:
		if not done.has(required):
			missing.append(UI.t(data.research.techs[required].name))
	if not missing.is_empty():
		return UI.t("Needs %s first.") % " and ".join(missing)
	return ""


static func bonus(bonuses: Dictionary, key: String) -> float:
	return float(bonuses.get(key, 0.0))


## Multiplier for a duration ("buildTime" or "trainTime"), never below 0.1.
static func time_factor(bonuses: Dictionary, key: String) -> float:
	return maxf(0.1, 1.0 + bonus(bonuses, key))


static func production_factor(bonuses: Dictionary, kind: String) -> float:
	return 1.0 + bonus(bonuses, "production." + kind) + bonus(bonuses, "production.all")


## Research `tech` takes, besides its resources (sim/research.ts
## researchCost): more for every member after the first.
static func research_cost(data: Dictionary, tech: String, players := 1) -> int:
	var per_player := float(data.research.get("perPlayer", 0))
	return roundi(float(data.research.techs[tech].seconds) * float(data.research.get("researchPerSecond", 0)) * (1.0 + per_player * maxi(0, players - 1)))


## The techs `goal` still needs, requirements first, the goal last
## (sim/research.ts researchPath; []: known).
static func path(data: Dictionary, goal: String, done: Dictionary) -> Array:
	var out: Array = []
	var seen := {}
	_visit(data, goal, done, seen, out)
	return out


static func _visit(data: Dictionary, tech: String, done: Dictionary, seen: Dictionary, out: Array) -> void:
	if done.has(tech) or seen.has(tech) or not data.research.techs.has(tech):
		return
	seen[tech] = true
	for required in data.research.techs[tech].requires:
		_visit(data, String(required), done, seen, out)
	out.append(tech)


## Where each tech of `branch` sits in its tree, top-down: a row for every
## Academy level it holds techs of (at most `per_row` side by side, more on a
## row below), each tech under the column of what it needs where it can.
## {tech: Vector2i(column, row)} and "rows": how many rows, "levels": the
## Academy level of each row.
static func tree_layout(data: Dictionary, branch: String, per_row := 3) -> Dictionary:
	var techs: Dictionary = data.research.techs
	var by_level := {}
	for tech in techs:
		if techs[tech].branch == branch:
			var level := int(techs[tech].academyLevel)
			if not by_level.has(level):
				by_level[level] = []
			by_level[level].append(tech)
	var levels: Array = by_level.keys()
	levels.sort()
	# Within a level, what needs a tech of the same level comes after it.
	var depth := {}
	var depth_of := func(tech: String, self_ref: Callable) -> int:
		if depth.has(tech):
			return depth[tech]
		var d := 0
		for required in techs[tech].requires:
			if techs.has(required) and techs[required].branch == branch and int(techs[required].academyLevel) == int(techs[tech].academyLevel):
				d = maxi(d, int(self_ref.call(required, self_ref)) + 1)
		depth[tech] = d
		return d
	var groups: Array = []
	for level in levels:
		var by_depth := {}
		for tech in by_level[level]:
			var d: int = depth_of.call(tech, depth_of)
			if not by_depth.has(d):
				by_depth[d] = []
			by_depth[d].append(tech)
		var depths: Array = by_depth.keys()
		depths.sort()
		for d in depths:
			groups.append([level, by_depth[d]])
	var at := {}
	var row := 0
	var row_levels: Array = []
	for group in groups:
		var level: int = group[0]
		var list: Array = group[1]
		# Under what they need: the average column of their requirements placed so far.
		var wish := func(tech: String) -> float:
			var cols: Array = []
			for required in techs[tech].requires:
				if at.has(required):
					cols.append(float(at[required].x))
			if cols.is_empty():
				return 1.0
			var sum := 0.0
			for c in cols:
				sum += c
			return sum / cols.size()
		list.sort_custom(func(a: String, b: String) -> bool:
			var wa: float = wish.call(a)
			var wb: float = wish.call(b)
			return wa < wb or (wa == wb and a < b))
		var i := 0
		while i < list.size():
			var chunk := list.slice(i, i + per_row)
			# A short row sits under the columns its techs want.
			var cols: Array = []
			for tech in chunk:
				cols.append(clampi(roundi(wish.call(tech)), 0, per_row - 1))
			var used := {}
			for j in chunk.size():
				var c: int = cols[j]
				while used.has(c):
					c = (c + 1) % per_row
				used[c] = true
				at[chunk[j]] = Vector2i(c, row)
			row_levels.append(level)
			row += 1
			i += per_row
	return {"at": at, "rows": row, "levels": row_levels}


## The research a member's Academies have brought in by `now` (seconds),
## credited a minute's worth at every whole minute, as the server does.
static func points(member: Dictionary, now: float) -> float:
	var research: Dictionary = member.get("research", {})
	var amount := float(research.get("points", 0))
	if research.get("settledAt") == null:
		return amount
	var minutes := floori(now / 60.0) - floori(TimeUtil.parse_iso(research.settledAt) / 60.0)
	return amount + float(research.get("perHour", 0)) * maxi(0, minutes) / 60.0
