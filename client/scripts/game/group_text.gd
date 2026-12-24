class_name GroupText
extends RefCounted
## Words for the group's world settings: difficulty and quiet hours.

## Hereditary titles, easiest first (data/difficulty.json).
const DIFFICULTIES := ["baron", "viscount", "count", "marquess", "duke"]
const DIFFICULTY_LABELS := ["Baron", "Viscount", "Count", "Marquess", "Duke"]  # tr
## Quiet windows the host can pick from, in local hours: [start, end].
const QUIET_CHOICES := [[22, 6], [23, 7], [0, 8]]


## The choices for a new world's peaceful hours: off first, then each window.
static func quiet_labels() -> Array:
	var labels := [UI.t("Off")]
	for choice in QUIET_CHOICES:
		labels.append("%02d–%02d" % [choice[0], choice[1]])
	return labels


## The window for pick `index` of quiet_labels(): {start, end} in minutes
## after local midnight, or null for none.
static func quiet_choice(index: int) -> Variant:
	if index <= 0 or index > QUIET_CHOICES.size():
		return null
	var choice: Array = QUIET_CHOICES[index - 1]
	return {"start": int(choice[0]) * 60, "end": int(choice[1]) * 60}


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
