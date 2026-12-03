class_name ParchmentBand
extends StyleBox
## The top band (docs/art-style.md, "The interface"): the sheets' paper
## (art ui/parchment) with straight edges, darkened along them, over a gold
## rail along the bottom with rivets and plates at its corners.

const AGE := Color(0.45, 0.3, 0.12)

var _wood := PlatedWood.new(0)


func _init(padding := 14.0) -> void:
	set_content_margin_all(padding)
	_wood.rail_width = 6.0
	_wood.rivet_every = 120.0
	_wood.plate_size = 26.0


func _draw(to: RID, rect: Rect2) -> void:
	var paper := Art.texture("ui/parchment")
	if paper != null:
		RenderingServer.canvas_item_set_default_texture_repeat(to, RenderingServer.CANVAS_ITEM_TEXTURE_REPEAT_ENABLED)
		var tile := Vector2(paper.get_size())
		RenderingServer.canvas_item_add_texture_rect_region(to, rect, paper.get_rid(), Rect2(rect.position, rect.size), Color.WHITE, false)
		if tile == Vector2.ZERO:
			RenderingServer.canvas_item_add_rect(to, rect, UiTheme.FLAX)
	else:
		RenderingServer.canvas_item_add_rect(to, rect, UiTheme.FLAX)
	# Aged towards the edges: a few soft bands.
	for i in 8:
		var inset := 3.0 * i
		var strength := pow(1.0 - float(i) / 8.0, 2.0) * 0.12
		var r := rect.grow(-inset)
		var line := PackedVector2Array([r.position, Vector2(r.end.x, r.position.y), r.end, Vector2(r.position.x, r.end.y), r.position])
		RenderingServer.canvas_item_add_polyline(to, line, PackedColorArray([Color(AGE, strength)]), 3.5, true)
	# A soft shade under the band's top, as if lit from above.
	var batch := VectorBatch.new()
	_wood._gradient(batch, rect, Color(1, 0.95, 0.85, 0.12), Color(0, 0, 0, 0), 0.0, 0.4)
	_wood._rail(batch, rect, SIDE_BOTTOM)
	_wood._plate(batch, rect, CORNER_BOTTOM_LEFT)
	_wood._plate(batch, rect, CORNER_BOTTOM_RIGHT)
	batch.draw(to)
