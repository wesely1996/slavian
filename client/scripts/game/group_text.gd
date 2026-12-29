class_name GroupText
extends RefCounted
## Words for the group's world settings: difficulty and quiet hours.

## Hereditary titles, easiest first (data/difficulty.json).
const DIFFICULTIES := ["baron", "viscount", "count", "marquess", "duke"]
const DIFFICULTY_LABELS := ["Baron", "Viscount", "Count", "Marquess", "Duke"]  # tr
## Quiet hours: the host picks the hour they start and end, local time;
## they last at most QUIET_MAX_HOURS (difficulty.ts QUIET_MAX_MINUTES).
const QUIET_MAX_HOURS := 12
## The window offered when they are first turned on.
const QUIET_DEFAULT := [22, 6]


## The hours of the day to pick from: "00:00" to "23:00".
static func hour_labels() -> Array:
	var labels := []
	for h in 24:
		labels.append("%02d:00" % h)
	return labels


## How many hours a window from `start` to `end` (hours) lasts, over midnight.
static func quiet_span(start: int, end: int) -> int:
	return posmod(end - start, 24)


## Why a window can't be set ("" when it can).
static func quiet_problem(start: int, end: int) -> String:
	var span := quiet_span(start, end)
	if span == 0:
		return UI.t("Pick an end apart from the start")
	if span > QUIET_MAX_HOURS:
		return UI.t("Peaceful hours last at most %d hours") % QUIET_MAX_HOURS
	return ""


## The window from `start` to `end` (hours) for the server: {start, end} in
## minutes after local midnight, or null when off or not allowed.
static func quiet_window(on: bool, start: int, end: int) -> Variant:
	if not on or quiet_problem(start, end) != "":
		return null
	return {"start": start * 60, "end": end * 60}


static func hhmm(minutes: int) -> String:
	return "%02d:%02d" % [int(minutes / 60) % 24, minutes % 60]


static func offset_text(offset_minutes: int) -> String:
	var sign := "+" if offset_minutes >= 0 else "−"
	var m := absi(offset_minutes)
	return "UTC%s%02d:%02d" % [sign, int(m / 60), m % 60]


## "Hordes hold off 22:00–06:00 (UTC+02:00)" or "No quiet hours".
static func quiet(window: Variant) -> String:
	if not window is Dictionary:
		return UI.t("No quiet hours: hordes may arrive any time")
	return UI.t("Hordes hold off %s–%s (%s)") % [hhmm(int(window.start)), hhmm(int(window.end)), offset_text(int(window.utcOffsetMinutes))]


static func difficulty(data: Dictionary, id: String) -> String:
	return data.get("difficulty", {}).get("presets", {}).get(id, {}).get("name", id.capitalize())


## What every title means, easiest first, for the difficulty's info button:
## its line from the data, then the numbers behind it.
static func difficulty_info(data: Dictionary) -> String:
	var presets: Dictionary = data.get("difficulty", {}).get("presets", {})
	var floor_rules: Dictionary = data.get("difficulty", {}).get("hordeFloor", {})
	var parts := PackedStringArray([UI.t("The difficulty is a title: the higher it is, the harder the run. Every title faces hordes of the same size: never weaker than %s× the players (at least one) of an average player's army, nor than the strongest horde so lifted before; a band of a hating horde at least one player's. Easiest first:") % _x(floor_rules.get("perPlayer", 0.5))])
	for id in DIFFICULTIES:
		var p: Dictionary = presets.get(id, {})
		if p.is_empty():
			continue
		var grace := int(p.graceWaves)
		var lines := PackedStringArray()
		var stronger := PackedStringArray()
		if float(p.get("unitBuff", 0)) > 0:
			stronger.append(UI.t("their troops +%d%% attack and defense") % roundi(float(p.unitBuff) * 100.0))
		if int(p.get("blessings", 0)) > 0:
			stronger.append(UI.t("%d dark blessing(s) on each") % int(p.blessings))
		if float(p.get("spawnGap", 1)) < 1:
			stronger.append(UI.t("%d%% less time between them") % roundi((1.0 - float(p.spawnGap)) * 100.0))
		if stronger.is_empty():
			lines.append(UI.t("Hordes as strong as your group demands."))
		else:
			lines.append(UI.t("Hordes as strong as your group demands, but %s.") % ", ".join(stronger))
		lines.append(UI.t("Enemy lands' troops ×%s. Camps ×%s.") % [_x(p.get("landsScale", 1)), _x(p.campRate)])
		lines.append(UI.t("Grace: %d hordes only plunder before any may burn a village.") % grace if grace > 0 else UI.t("Even the first horde may burn a village."))
		parts.append("%s: %s %s" % [UI.t(String(p.name)), UI.t(String(p.get("description", ""))), " ".join(lines)])
	return "\n\n".join(parts)


static func _x(value: Variant) -> String:
	return String.num(float(value), 2)
