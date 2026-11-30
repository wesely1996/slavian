class_name SeasonLook
extends Control
## How the inside of a village or fort looks in each season (data/seasons.json,
## the same seasons the map wears, MapFeatures.SEASON_TINTS): the ground's
## shader is told the season, trees take the map's tints, fields and roofs
## their own (golden in summer, warm in autumn, snowed over in winter), and
## over it all falls what the season brings: leaves in autumn, snow in
## winter. Added as a child over the view; it draws only the falling things.

## The tint of a field's art and of a building's (its roof) by season.
const FIELD_TINTS := {
	"summer": Color(1.1, 1.05, 0.82),
	"autumn": Color(1.18, 0.92, 0.66),
	"winter": Color(1.22, 1.26, 1.34),
}
const BUILDING_TINTS := {
	"autumn": Color(1.04, 0.97, 0.9),
	"winter": Color(1.1, 1.13, 1.2),
}
## Plain ground colours (the fort's grass) by season.
const GRASS := {
	"spring": Color("#7d8c4c"),
	"summer": Color("#94914a"),
	"autumn": Color("#8f7444"),
	"winter": Color("#c9d2da"),
}
const FLAKES := 70
const LEAVES := 26
const LEAF_COLORS := [Color("#c0702c"), Color("#d9a13c"), Color("#a5482a"), Color("#8c6a2e")]

var season := "spring"
var _time := 0.0


func _ready() -> void:
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE


## The season's place in data/seasons.json order (the ground shader's `season`).
static func index(name: String) -> int:
	return maxi(0, SeasonText.ORDER.find(name))


static func field_tint(name: String) -> Color:
	return FIELD_TINTS.get(name, Color.WHITE)


static func building_tint(name: String) -> Color:
	return BUILDING_TINTS.get(name, Color.WHITE)


static func tree_tint(name: String, id: String) -> Color:
	return MapFeatures.SEASON_TINTS.get(name, {}).get(id, Color.WHITE)


static func grass(name: String) -> Color:
	return GRASS.get(name, GRASS.spring)


func set_season(name: String) -> void:
	season = name
	queue_redraw()


func _process(delta: float) -> void:
	if season != "winter" and season != "autumn":
		return
	_time += delta
	queue_redraw()


## Snow drifting down and sideways in winter; leaves tumbling in autumn.
## Each flake or leaf has its own lane, speed and sway, from its index.
func _draw() -> void:
	if season == "winter":
		for i in FLAKES:
			var p := _fall(i, 26.0 + 18.0 * _rand(i, 3), 14.0)
			draw_circle(p, 1.2 + 1.8 * _rand(i, 5), Color(1, 1, 1, 0.55 + 0.35 * _rand(i, 7)))
	elif season == "autumn":
		for i in LEAVES:
			var p := _fall(i, 30.0 + 22.0 * _rand(i, 3), 40.0)
			var spin := _time * (1.5 + 2.0 * _rand(i, 9)) + i
			var r := 3.0 + 2.5 * _rand(i, 5)
			var along := Vector2(cos(spin), sin(spin) * 0.45) * r
			var color: Color = LEAF_COLORS[i % LEAF_COLORS.size()]
			draw_colored_polygon(PackedVector2Array([p - along, p + Vector2(-along.y, along.x) * 0.5, p + along, p - Vector2(-along.y, along.x) * 0.5]), Color(color, 0.85))


## Where falling thing `i` is now: down at `speed` (px a second), swaying
## `sway` px either side, round again from the top.
func _fall(i: int, speed: float, sway: float) -> Vector2:
	var h := size.y + 20.0
	var y := fposmod(_rand(i, 1) * h + _time * speed, h) - 10.0
	var x := _rand(i, 2) * size.x + sin(_time * (0.6 + _rand(i, 4)) + i) * sway
	return Vector2(fposmod(x, size.x), y)


static func _rand(i: int, salt: int) -> float:
	return fposmod(sin(float(i * 127 + salt * 311)) * 43758.5453, 1.0)
