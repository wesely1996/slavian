class_name GoldRail
extends PanelContainer
## The strip under the top band (in place of the embroidery): a thin band
## of walnut between two gold rails, with rivets.


func _init() -> void:
	var style := PlatedWood.new(0)
	style.rails = [SIDE_TOP, SIDE_BOTTOM]
	style.rail_width = 3.0
	style.rivet_every = 64.0
	style.plates = []
	add_theme_stylebox_override("panel", style)
	custom_minimum_size = Vector2(0, 12)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
