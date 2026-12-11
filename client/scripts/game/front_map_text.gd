class_name FrontMapText
extends RefCounted
## Words for a front's map (data/enemy-lands.json frontMap,
## server/src/sim/frontMap.ts and scheduler/frontMaps.ts).

## The places' names as the server gives them (enemy-lands.json frontMap.names,
## then settlements.names), listed here to be translated.
const NAMES := ["Monster lair", "Pack's gathering ground", "Great Lair", "Kurgan watch", "Horde's muster ground"] # tr
const NAMES_2 := ["Watchtower of the Order", "Crusade's muster ground", "Pilgrim watchtower", "Host's muster ground"] # tr
const NAMES_3 := ["Khan's Ordu", "Steppe town", "Border yurt-fort", "Nomad war camp", "Grand Preceptory", "Vineyard town"] # tr
const NAMES_4 := ["Order castle", "Crusader camp", "Templar Keep", "Abbey town", "Commandery", "Pilgrim war camp"] # tr


## "The March", "The Forts", "The Heartland", "The Seat".
static func band_name(band: int) -> String:
	match band:
		1:
			return UI.t("The March")
		2:
			return UI.t("The Forts")
		3:
			return UI.t("The Heartland")
		4:
			return UI.t("The Seat")
	return ""


## What a place on the map is, and what sacking it does.
## `speed` the world's, `now` the server's time (seconds).
static func cell(data: Dictionary, map: Dictionary, cell_id: int, speed: float, now: float) -> String:
	var c: Dictionary = map.cells[cell_id]
	if not c.get("known", false):
		return UI.t("Fog: your scouts don't see this far. Each scout sent sees a row deeper, and every place reached shows what is around it.")
	var kind: Variant = c.get("kind")
	if kind == null:
		return UI.t("Open land: nobody holds it.")
	var name := UI.t(String(c.get("name", kind)))
	if c.get("ruin", false):
		return UI.t("%s: in ruins, nobody there.") % name
	var lines := PackedStringArray()
	var troops := FrontMapRules.troops(c.get("garrison", {}))
	var walls := int(c.get("wallTier", 0))
	var head := UI.t("%s · level %d") % [name, int(c.get("level", 1))]
	if kind == "muster":
		var muster: Variant = map.get("muster")
		if muster is Dictionary:
			head += " · " + UI.t("about %d gathered, setting out in %s") % [int(muster.troops), TimeUtil.format_duration(TimeUtil.parse_iso(String(muster.setsOutAt)) - now)]
		else:
			head += " · " + UI.t("no horde gathering now")
	elif troops > 0:
		head += " · " + UI.tn("%d defender", "%d defenders", troops) % troops
	else:
		head += " · " + UI.t("undefended")
	if walls > 0:
		head += " · " + UI.t("walls tier %d") % walls
	if c.get("champion") is Dictionary:
		head += " · " + (UI.t("a champion with blessed gear") if c.champion.get("blessed") != null else UI.t("a champion"))
	lines.append(head)
	var effect := effect_text(data, String(kind), speed, c)
	if effect != "":
		lines.append(effect)
	return "\n".join(lines)


## What sacking a place of `kind` does (frontMap.effects; off: nothing).
static func effect_text(data: Dictionary, kind: String, speed: float, c: Dictionary = {}) -> String:
	var effects: Dictionary = data.enemyLands.frontMap.effects
	var e: Dictionary = effects.get(kind, {})
	if not e.get("on", false):
		return ""
	match kind:
		"camp":
			return UI.tn("Sacked: your army sees %d row deeper.", "Sacked: your army sees %d rows deeper.", int(e.reveal)) % int(e.reveal)
		"watch":
			return UI.t("Sacked: you learn how many the front's next horde will be, and when it sets out.")
		"fort":
			return UI.t("Sacked: the paths beyond it are open for this expedition: no patrols, no gates to break.")
		"town":
			return UI.t("Sacked: in ruins for %s; while it is, the front's hordes come %d%% weaker (up to %d%%).") % [
				TimeUtil.format_duration(float(e.ruinHours) * 3600.0 / speed), roundi(float(e.waveCut) * 100.0), roundi(float(e.maxCut) * 100.0)]
		"muster":
			return UI.t("The front's next horde gathers here: those it loses here are gone from it.")
		"seat":
			var feature := UI.t("its forge") if c.get("feature", "") == "forge" else UI.t("its shrine")
			return UI.t("Sacked: %s yields a find; the front sends no horde for %s, but its hordes hate you %d%% more for good.") % [
				feature, TimeUtil.format_duration(float(e.quietHours) * 3600.0 / speed), roundi(float(e.lastingHatred) * 100.0)]
	return ""


## A route's summary: places, fights, patrols and the time beyond the edge.
static func route(data: Dictionary, map: Dictionary, steps: Array, pace: float, world_speed: float) -> String:
	if steps.is_empty():
		return UI.t("Tap a place in the first row to march on it, then the places after it, along the paths.")
	var places := 0
	var patrols := 0
	for i in steps.size():
		var c: Dictionary = map.cells[int(steps[i])]
		if c.get("known", false) and c.get("kind") != null and not c.get("ruin", false):
			places += 1
		if i > 0 and not FrontMapRules.patrol_on(map, FrontMapRules.path_index(map, int(steps[i - 1]), int(steps[i]))).is_empty():
			patrols += 1
	var hours := FrontMapRules.route_hours(data, map, steps, pace)
	var text := UI.tn("%d place to sack", "%d places to sack", places) % places
	if patrols > 0:
		text += " · " + UI.tn("%d patrol on the way", "%d patrols on the way", patrols) % patrols
	text += "\n" + UI.t("About %s in, %s back out, beyond the edge") % [
		TimeUtil.format_duration(float(hours.in) * 3600.0 / world_speed), TimeUtil.format_duration(float(hours.out) * 3600.0 / world_speed)]
	if int(hours.fogged) > 0:
		text += " · " + UI.tn("and %d leg into fog", "and %d legs into fog", int(hours.fogged)) % int(hours.fogged)
	return text


## Sacking anything: a share of the next horde comes for you at once.
static func retaliation(data: Dictionary) -> String:
	var e: Dictionary = data.enemyLands.frontMap.effects.retaliation
	if not e.get("on", false):
		return ""
	return UI.t("Every place sacked sends %d%% of the front's next horde after your village at once.") % roundi(float(e.share) * 100.0)
