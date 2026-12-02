class_name RunText
extends RefCounted
## Words for Ritual Night and the end of a run (see server scheduler/ritual.ts).


static func is_over(world: Dictionary) -> bool:
	return world.get("status", "") in ["won", "lost"]


## The ending's title and story, from data/bridge.json.
static func ending(data: Dictionary, world: Dictionary) -> Dictionary:
	if not is_over(world):
		return {}
	# Won without the Ritual Arch: the lesser victory (the Black Moon came first).
	if world.status == "won" and world.get("victory") == "lesser":
		return data.bridge.endings.lesser
	return data.bridge.endings[world.status]


## "The Black Moon rises in 12d 4h" until it does or Ritual Night is called
## ("" then, and when the run is over or has no Black Moon).
static func black_moon_line(world: Dictionary, now: float) -> String:
	var at: Variant = world.get("blackMoonAt")
	if at == null or world.get("ritualAt") != null or is_over(world):
		return ""
	return UI.t("The Black Moon rises in %s") % TimeUtil.format_duration(maxf(0.0, TimeUtil.parse_iso(at) - now))


## Game days until the Black Moon (INF without one).
static func black_moon_days(world: Dictionary, now: float) -> float:
	var at: Variant = world.get("blackMoonAt")
	if at == null:
		return INF
	return (TimeUtil.parse_iso(at) - now) * float(world.get("speed", 1.0)) / 86400.0


## The latest omen of the Black Moon to have come (data/bridge.json
## blackMoon.omens), or {} before the first.
static func last_omen(data: Dictionary, world: Dictionary, now: float) -> Dictionary:
	var left := black_moon_days(world, now)
	var seen := {}
	for omen in data.bridge.get("blackMoon", {}).get("omens", []):
		if left <= float(omen.daysLeft):
			seen = omen
	return seen


## The run's patron god (data/events.json blessings.patrons): "Perun's
## thunder: +10% attack" ("" before one is drawn).
static func patron_line(data: Dictionary, world: Dictionary) -> String:
	var id: Variant = world.get("patron")
	var def: Dictionary = data.events.blessings.get("patrons", {}).get(id, {}) if id != null else {}
	if def.is_empty():
		return ""
	return UI.t("Patron of the run: %s (%s)") % [UI.t(def.name), HeroText.effects(def.effects)]


## "Ritual Night · in 5h 12m" until its hordes set out, then the watch it
## has reached ("Ritual Night · the midnight watch"), or "Ritual Night".
static func ritual_line(world: Dictionary, now: float) -> String:
	var at: Variant = world.get("ritualAt")
	if at == null or is_over(world):
		return ""
	var left := TimeUtil.parse_iso(at) - now
	if left > 0:
		return UI.t("Ritual Night · in %s") % TimeUtil.format_duration(left)
	match world.get("ritualWatch"):
		"dusk":
			return UI.t("Ritual Night · the dusk watch")
		"midnight":
			return UI.t("Ritual Night · the midnight watch")
		"dawn":
			return UI.t("Ritual Night · the dawn watch")
	return UI.t("Ritual Night")


## When each watch comes (unix seconds), from the night's start and
## data/bridge.json ritualNight.watches: [[watch, at], ...].
static func watch_times(data: Dictionary, world: Dictionary) -> Array:
	var at: Variant = world.get("ritualAt")
	if at == null:
		return []
	var start := TimeUtil.parse_iso(at)
	var speed := float(world.get("speed", 1.0))
	var out := []
	for watch in ["dusk", "midnight", "dawn"]:
		out.append([watch, start + float(data.bridge.ritualNight.watches[watch].atHours) * 3600.0 / speed])
	return out


## The hours the group may still set Ritual Night to begin, unix seconds,
## from the earliest to the latest allowed (every `step` seconds, at most
## 24 of them); [] when it can't be set now.
static func ritual_hours(data: Dictionary, world: Dictionary, now: float) -> Array:
	if world.get("ritualWatch") != "called" or world.get("ritualCalledAt") == null:
		return []
	var rules: Dictionary = data.bridge.ritualNight
	var speed := float(world.get("speed", 1.0))
	var earliest := now + float(rules.minLeadHours) * 3600.0 / speed
	var latest := TimeUtil.parse_iso(world.ritualCalledAt) + float(rules.chooseHours) * 3600.0 / speed
	if latest < earliest:
		return []
	var step := maxf(900.0, ceilf((latest - earliest) / 23.0 / 900.0) * 900.0)
	var out := []
	var t := ceilf(earliest / 900.0) * 900.0
	while t <= latest and out.size() < 24:
		out.append(t)
		t += step
	return out


## The run's summary as lines for the end screen.
## `speed` is the world's: the run's length is told in real time, or
## `seconds` of it when known (a solo world played at other speeds).
static func stats(run: Dictionary, speed := 1.0) -> PackedStringArray:
	var lines := PackedStringArray()
	lines.append(UI.t("Lasted %s") % TimeUtil.format_real(float(run.days) * 86400.0 / speed))
	lines.append(UI.t("Hordes beaten: %d of %d") % [int(run.wavesBeaten), int(run.wavesFaced)])
	lines.append(UI.t("Battles won: %d · camps cleared: %d") % [int(run.battlesWon), int(run.campsCleared)])
	lines.append(UI.t("Ancient sites explored: %d · lore scrolls: %d") % [int(run.sitesExplored), int(run.scrolls)])
	lines.append(UI.t("Villages founded: %d · lost: %d") % [int(run.villagesFounded), int(run.villagesLost)])
	return lines


## "Mila: 3 villages, 1 lost".
static func member_line(member: Dictionary) -> String:
	var villages := int(member.villages)
	var line := UI.tn("%s: %d village", "%s: %d villages", villages) % [member.displayName, villages]
	if int(member.villagesLost) > 0:
		line += UI.t(", %d lost") % int(member.villagesLost)
	return line


static func _number(n: float) -> String:
	return str(int(n)) if is_equal_approx(n, roundf(n)) else "%.1f" % n
