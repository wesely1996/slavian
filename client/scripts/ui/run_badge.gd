class_name RunBadge
extends Control
## A run's badge (art badge/<title>_<grade>, tools/art/generate.py): a red
## stamp for a defeat, an eagle for a win (one head, two, two crowned), with
## a sword in its talons for each oath kept.


static func make(difficulty: String, grade: int, swords: int, size := 96.0) -> RunBadge:
	var badge := RunBadge.new()
	badge.custom_minimum_size = Vector2(size, size)
	badge.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for id in RunText.badge_art(difficulty, grade, swords):
		var layer := TextureRect.new()
		layer.texture = Art.texture(id)
		layer.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		layer.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		layer.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		layer.mouse_filter = Control.MOUSE_FILTER_IGNORE
		badge.add_child(layer)
	return badge
