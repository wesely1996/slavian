class_name NavMedallion
extends Button
## A place on the bar along the bottom of the game (docs/art-style.md): its
## picture in a round walnut medallion with a gold rim, its name under it.
## The place you are in is lit: a brighter rim and a gold picture.

const RIM := [Color("#fff4c2"), Color("#ecc457"), Color("#b8862a"), Color("#7a5512")]

var picture: Texture2D
var radius := 33.0


func _init(text_: String, icon_id: String) -> void:
	text = text_
	picture = Art.texture(icon_id)
	theme_type_variation = "NavButton"
	focus_mode = Control.FOCUS_NONE
	clip_text = true


func lit() -> bool:
	return theme_type_variation == "NavButtonOn"


func _draw() -> void:
	var on := lit()
	var c := Vector2(size.x * 0.5, 6.0 + radius)
	# A soft shadow, the rim's gold from lit to shade, the walnut inside.
	draw_circle(c + Vector2(1.5, 2.5), radius + 1.0, Color(0, 0, 0, 0.45))
	draw_circle(c, radius, Color("#2a1a08"))
	var steps := 6
	for i in steps:
		var t := float(i) / steps
		var gold: Color = (RIM[0] as Color).lerp(RIM[3], t) if not on else (RIM[0] as Color).lerp(RIM[2], t)
		draw_arc(c, radius - 2.5, PI * 1.25 + t * PI, PI * 1.25 + (t + 1.0 / steps) * PI, 8, gold, 4.0, true)
		draw_arc(c, radius - 2.5, PI * 0.25 + t * PI, PI * 0.25 + (t + 1.0 / steps) * PI, 8, (RIM[3] as Color).lerp(RIM[1], t), 4.0, true)
	draw_circle(c, radius - 5.0, Color("#3a2719") if not on else Color("#4a3120"))
	draw_circle(c - Vector2(0, (radius - 5.0) * 0.35), (radius - 5.0) * 0.7, Color(1, 0.9, 0.7, 0.06))
	if picture != null:
		var side := radius * 1.15
		var tint: Color = UiTheme.NAV_LIT if on else UiTheme.ON_WOOD
		draw_texture_rect(picture, Rect2(c - Vector2(side, side) * 0.5, Vector2(side, side)), false, tint)
