class_name BundledData
extends RefCounted
## Rules the screens use to show what the server will do, as its
## local_data.gd (the server decides). Kept from the local engine.

const PATH := "res://data/game.json"
static var _cache: Dictionary = {}


## The data, keyed like the server's GameData (buildings, terrain, units…).
static func load_data() -> Dictionary:
	if _cache.is_empty():
		var text := FileAccess.get_file_as_string(PATH)
		var parsed: Variant = JSON.parse_string(text)
		if parsed is Dictionary:
			_cache = parsed
		else:
			push_error("Bundled game data missing or broken: %s" % PATH)
	return _cache
