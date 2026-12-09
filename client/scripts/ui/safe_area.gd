class_name SafeArea
extends RefCounted
## The edges of the screen a phone keeps for itself: the camera's cutout,
## the status bar's strip, the gesture bar. The app runs immersive
## (export_presets.cfg), so it draws under them, and the interface keeps
## what matters clear of them by these insets.

## Insets to use instead of the screen's (tests, screenshots): {top, bottom, left, right}.
static var override: Dictionary = {}


## How far in from each edge the screen is safe, in `viewport`'s units:
## {top, bottom, left, right}. Nothing off a phone, where windows have no cutouts.
static func insets(viewport: Viewport) -> Dictionary:
	if not override.is_empty():
		return {"top": float(override.get("top", 0.0)), "bottom": float(override.get("bottom", 0.0)),
			"left": float(override.get("left", 0.0)), "right": float(override.get("right", 0.0))}
	var none := {"top": 0.0, "bottom": 0.0, "left": 0.0, "right": 0.0}
	if viewport == null or not (OS.has_feature("android") or OS.has_feature("ios")):
		return none
	var window := Vector2(DisplayServer.window_get_size())
	var safe := Rect2(DisplayServer.get_display_safe_area())
	if window.x <= 0.0 or window.y <= 0.0 or safe.size.x <= 0.0 or safe.size.y <= 0.0:
		return none
	var scale := viewport.get_visible_rect().size / window
	return {"top": maxf(0.0, safe.position.y) * scale.y, "bottom": maxf(0.0, window.y - safe.end.y) * scale.y,
		"left": maxf(0.0, safe.position.x) * scale.x, "right": maxf(0.0, window.x - safe.end.x) * scale.x}
