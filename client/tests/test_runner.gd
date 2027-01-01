extends SceneTree
## Headless test runner:
##   godot --headless --path client --import
##   godot --headless --path client --script res://tests/test_runner.gd

const VECTORS_PATH := "../data/fixtures/hex-vectors.json"
const RESOURCE_VECTORS_PATH := "../data/fixtures/resource-vectors.json"
const BUILDINGS_PATH := "../data/buildings.json"

var _failures := 0
var _checks := 0


func _initialize() -> void:
	_test_hex_vectors()
	_test_hex_round_trip()
	_test_map_camera()
	_test_danger()
	_test_resource_vectors()
	_test_enemy_land_vectors()
	_test_newer_version()
	_test_chat()
	_test_sound_cues()
	_test_george_bar()
	_test_time_util()
	_test_rules()
	_test_unlocks()
	_test_training()
	_test_wave_math()
	_test_scout_text()
	_test_battle_text()
	_test_caravans()
	_test_expansion()
	_test_research()
	_test_heroes()
	_test_movement_line()
	_test_army_stack()
	_test_orders()
	_test_inbox()
	_test_armies()
	_test_field()
	_test_fronts()
	_test_horde()
	_test_group()
	_test_horde_table()
	_test_next_round()
	_test_sites()
	_test_events()
	_test_group_research()
	_test_raid_text()
	_test_bridge()
	_test_run()
	_test_clans()
	_test_delegation()
	_test_onboarding_almanac()
	_test_art()
	_test_battle_story()
	_test_leaders()
	_test_translation()
	_test_walls()
	_test_safe_area()
	_test_season_clock()
	_test_front_maps()
	_test_map_drawing()
	_test_everything_loads("res://scripts")
	_test_everything_loads("res://scenes")
	print("%d checks, %d failures" % [_checks, _failures])
	quit(1 if _failures > 0 else 0)


func _check(condition: bool, message: String) -> void:
	_checks += 1
	if not condition:
		_failures += 1
		printerr("FAIL: ", message)


func _v(pair: Array) -> Vector2i:
	return Vector2i(int(pair[0]), int(pair[1]))


## The main menu offers a download only for a newer release.
## The enemy lands the app draws, made as the server makes them
## (data/fixtures/mapgen-vectors.json, server/src/fixtures.ts): its seeded
## random numbers and noise too.
func _test_enemy_land_vectors() -> void:
	var root := ProjectSettings.globalize_path("res://").path_join("../data")
	var fixture: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(root.path_join("fixtures/mapgen-vectors.json")))
	for case in fixture.rng:
		var rng := RngRules.new(int(case.seed))
		var same := true
		for value in case.values:
			same = same and int(rng.next() * 4294967296.0) == int(value)
		_check(same, "rng %d" % int(case.seed))
	for case in fixture.noise:
		var noise := NoiseRules.new(RngRules.new(int(case.seed)).callable())
		var same := true
		for point in case.points:
			# Godot's JSON reader isn't exact in the last digits.
			same = same and absf(noise.noise(point[0], point[1]) - float(point[2])) < 1e-12
		_check(same, "noise %d" % int(case.seed))
	var data := BundledData.load_data()
	_check(data.has("terrain") and data.has("buildings") and data.buildings.has("buildings"), "bundled game data")
	var topics: Array = data.notifications.topics.keys()
	topics.sort()
	var listed: Array = InboxText.PUSH_TOPICS.duplicate()
	listed.sort()
	_check(topics == listed, "the settings list every push topic in notifications.json: %s" % [topics])
	for case in fixture.maps:
		var enemy: Array = []
		for e in EnemyLandRules.lands(data, int(case.madeWith), int(case.radius), case.activeFronts):
			enemy.append("%d:%d:%s:%d" % [e.cell.x, e.cell.y, e.terrain, e.band])
		_check(",".join(enemy) == case.enemy, "map %d/%d enemy lands" % [int(case.seed), int(case.players)])


## sim/unlocks.ts (server test/unlocks.test.ts): building levels and the
## third-tier and elite troops research and strongholds unlock.
func _test_unlocks() -> void:
	var data := BundledData.load_data()
	_check(UnlockRules.level_cap({}) == 6 and UnlockRules.level_cap({"buildLevelCap": 4}) == 10, "unlocks: building levels capped at 6, research raises it")
	_check(UnlockRules.level_tech(data, 7) == "Timber Framing" and UnlockRules.level_tech(data, 9) == "Stone Masonry" and UnlockRules.level_tech(data, 10) == "Masters' Lodge", "unlocks: the tech for each level")
	_check(UnlockRules.unit_problem(data, "spearman", {}).is_empty(), "unlocks: first-tier troops wait for nothing")
	_check(UnlockRules.unit_problem(data, "champion_of_perun", {}).get("tech") == "Veteran Drill", "unlocks: third-tier troops wait for their research")
	_check(UnlockRules.unit_problem(data, "warlords_guard", {"unlock.barracks": 1}).get("elite") == true, "unlocks: the elite wait for a stronghold sacked")
	_check(UnlockRules.unit_problem(data, "warlords_guard", {"unlock.barracks": 1, "unlock.elite": 1}).is_empty(), "unlocks: then they don't")


func _test_newer_version() -> void:
	var start: GDScript = load("res://scripts/screens/start_screen.gd")
	_check(start.is_newer_version("0.17.0", "0.16.0"), "0.17.0 is newer than 0.16.0")
	_check(start.is_newer_version("0.10.0", "0.9.5"), "0.10.0 is newer than 0.9.5")
	_check(start.is_newer_version("1.0", "0.99.9"), "1.0 is newer than 0.99.9")
	_check(not start.is_newer_version("0.17.0", "0.17.0"), "the same version is not newer")
	_check(not start.is_newer_version("0.16.2", "0.17.0"), "an older version is not newer")
	# The updater (scripts/net/updater.gd): which old downloads it clears.
	var updater: GDScript = load("res://scripts/net/updater.gd")
	_check(updater.old_download_version("slavian-0.23.2.apk") == "0.23.2" and updater.old_download_version("Slavian-0.23.2-windows.zip") == "0.23.2"
		and updater.old_download_version("slavian-0.23.2 (1).apk") == "0.23.2", "old Slavian downloads are recognised")
	_check(updater.old_download_version("slavian-0.23.2-windows.apk") == "" and updater.old_download_version("slavian-0.23.2.zip") == ""
		and updater.old_download_version("holiday.apk") == "" and updater.old_download_version("slavian-notes.zip") == "", "other files are left alone")


func _test_hex_vectors() -> void:
	var path := ProjectSettings.globalize_path("res://").path_join(VECTORS_PATH)
	var vectors: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
	_check(vectors != null, "hex vectors load from %s" % path)

	for i in HexMath.DIRECTIONS.size():
		_check(HexMath.DIRECTIONS[i] == _v(vectors.directions[i]), "direction %d" % i)
	for case in vectors.distance:
		var d := HexMath.distance(_v(case[0]), _v(case[1]))
		_check(d == int(case[2]), "distance %s -> %s = %d, got %d" % [case[0], case[1], case[2], d])
	for case in vectors.ringCounts:
		var cells := HexMath.ring(Vector2i.ZERO, int(case[0]))
		_check(cells.size() == int(case[1]), "ring %d size" % case[0])
		for cell in cells:
			_check(HexMath.distance(cell, Vector2i.ZERO) == int(case[0]), "ring %d cell %s" % [case[0], cell])
	for case in vectors.spiralCounts:
		_check(HexMath.spiral(Vector2i.ZERO, int(case[0])).size() == int(case[1]), "spiral %d size" % case[0])
	for case in vectors.toPixel:
		var p := HexMath.to_pixel(_v(case[0]), float(case[1]))
		var expected := Vector2(case[2][0], case[2][1])
		_check(p.distance_to(expected) < 1e-4, "to_pixel %s = %s, got %s" % [case[0], expected, p])
	for case in vectors.round:
		var r := HexMath.round_axial(float(case[0][0]), float(case[0][1]))
		_check(r == _v(case[1]), "round %s = %s, got %s" % [case[0], case[1], r])


func _test_hex_round_trip() -> void:
	for cell in HexMath.spiral(Vector2i.ZERO, 6):
		_check(HexMath.from_pixel(HexMath.to_pixel(cell, 37.0), 37.0) == cell, "pixel round trip %s" % cell)


## A tap on the map still registers after a finger was lost: one that went
## down on the map and came up over the interface (or never came up).
## Stat ranges on the cards, and the odds shown before an assault.
func _test_danger() -> void:
	var data := BundledData.load_data()
	_check(BattleText.stat_range(data, 13.0) == "10–16", "attack 13 reads 10–16: %s" % BattleText.stat_range(data, 13.0))
	_check(BattleText.stat_range(data, 0.0) == "0", "no attack reads 0")
	var few := Danger.estimate(data, {"spearman": 3}, {}, "balanced", 60, "north", 0)
	var many := Danger.estimate(data, {"spearman": 400, "archer": 200}, {}, "balanced", 10, "north", 0)
	_check(float(few.win) < 0.05 and float(few.own) > 0.3, "three spearmen against sixty: no hope (%s)" % [few])
	_check(float(many.win) > 0.95 and float(many.own) < 0.15, "six hundred against ten: no danger (%s)" % [many])
	_check(Danger.verdict(few)[0] == "Crushing defeat" and Danger.verdict(many)[0] == "Crushing victory", "the verdicts say so")
	_check(Danger.estimate(data, {"scout": 5}, {}, "balanced", 10, "north", 0).win == 0.0, "scouts alone win no fight")
	_check(Danger.estimate(data, {"spearman": 3}, {}, "balanced", 60, "north", 0) == few, "the same question, the same answer")


func _test_map_camera() -> void:
	var cam := MapCamera.new()
	root.add_child(cam)
	var taps := [0]
	cam.tapped.connect(func(_at: Vector2) -> void: taps[0] += 1)
	var touch := func(index: int, pressed: bool, at: Vector2) -> InputEventScreenTouch:
		var event := InputEventScreenTouch.new()
		event.index = index
		event.pressed = pressed
		event.position = at
		return event
	var at := Vector2(200, 300)
	cam._unhandled_input(touch.call(0, true, at))
	cam._unhandled_input(touch.call(0, false, at + Vector2(6, 6)))
	_check(taps[0] == 1, "a tap on the map registers")
	# A second finger went down and its lift never reached the map.
	cam._unhandled_input(touch.call(1, true, Vector2(400, 500)))
	cam._unhandled_input(touch.call(0, true, at))
	cam._unhandled_input(touch.call(0, false, at))
	_check(taps[0] == 2, "a tap registers after a finger was lost")
	# Down on the map, up over the interface: seen by _input only.
	cam._unhandled_input(touch.call(0, true, at))
	cam._input(touch.call(0, false, at))
	cam._forget(0)
	_check(cam._touches.is_empty(), "a finger lifted over the interface is forgotten")
	cam._unhandled_input(touch.call(0, true, at))
	cam._unhandled_input(touch.call(0, false, at))
	_check(taps[0] == 3, "and the next tap registers")
	# A drag is not a tap.
	cam._unhandled_input(touch.call(0, true, at))
	cam._unhandled_input(touch.call(0, false, at + Vector2(80, 0)))
	_check(taps[0] == 3, "a drag is not a tap")
	cam.free()


func _test_resource_vectors() -> void:
	var path := ProjectSettings.globalize_path("res://").path_join(RESOURCE_VECTORS_PATH)
	var vectors: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(path))
	for case in vectors.cases:
		var amounts := Ledger.amounts_at(case.ledger, TimeUtil.parse_iso(case.at))
		for kind in case.expected:
			_check(absf(amounts[kind] - case.expected[kind]) < 1e-6, "%s: %s = %s, got %s" % [case.name, kind, case.expected[kind], amounts[kind]])


func _test_time_util() -> void:
	_check(TimeUtil.parse_iso("1970-01-01T00:00:00.000Z") == 0.0, "epoch parses to 0")
	_check(absf(TimeUtil.parse_iso("2026-10-18T11:43:21.456Z") - 1792323801.456) < 1e-3, "ISO with millis parses")
	_check(TimeUtil.format_duration(45) == "45s", "45s")
	_check(TimeUtil.format_duration(125) == "2m 05s", "2m 05s")
	_check(TimeUtil.format_duration(3 * 3600 + 20 * 60) == "3h 20m", "3h 20m")
	_check(TimeUtil.format_duration(-5) == "0s", "negative clamps to 0s")


func _test_rules() -> void:
	var def := {"cost": {"wood": 40, "stone": 60, "grain": 30, "iron": 20}, "costGrowth": 1.6, "buildSeconds": 90, "timeGrowth": 1.55}
	_check(Rules.level_cost(def, 1) == {"wood": 40, "stone": 60, "grain": 30, "iron": 20}, "level 1 costs base")
	_check(Rules.level_cost(def, 2).wood == 64, "level 2 cost grows")
	_check(is_equal_approx(Rules.build_seconds(def, 1, 10.0), 9.0), "world speed divides build time")
	_check(is_equal_approx(Rules.build_seconds(def, 1, 10.0, 0.5), 4.5), "a bigger Elder's Hall builds faster")


func _test_training() -> void:
	var batch := {"unit": "spearman", "count": 5, "startsAt": "2026-02-01T12:00:00.000Z", "perUnitMs": 1000}
	var t0 := TimeUtil.parse_iso(batch.startsAt)
	_check(Rules.finished_by(batch, t0 - 1.0) == 0, "nothing finished before the start")
	_check(Rules.finished_by(batch, t0 + 0.999) == 0, "first unit not done before its interval")
	_check(Rules.finished_by(batch, t0 + 3.5) == 3, "one unit per interval")
	_check(Rules.finished_by(batch, t0 + 99.0) == 5, "capped at the batch size")
	var village := {"garrison": {"spearman": 2, "scout": 1}, "training": [batch]}
	_check(Rules.garrison_at(village, t0 + 2.0) == {"spearman": 4, "scout": 1}, "garrison counts finished units")
	_check(Rules.unit_cost({"cost": {"wood": 50, "stone": 20, "grain": 30, "iron": 30}}, 3) == {"wood": 150, "stone": 60, "grain": 90, "iron": 90}, "batch cost")


## Catches parse errors in scripts and scenes the other tests don't touch.
## load() still returns a Script when it fails to parse, so check that it
## can actually be instantiated.
func _test_everything_loads(dir_path: String) -> void:
	for file in DirAccess.get_files_at(dir_path):
		var path := dir_path.path_join(file)
		if file.ends_with(".gd"):
			var script := load(path) as Script
			_check(script != null and script.can_instantiate(), "%s compiles" % path)
		elif file.ends_with(".tscn"):
			var scene := load(path) as PackedScene
			_check(scene != null and scene.can_instantiate(), "%s loads" % path)
	for sub in DirAccess.get_directories_at(dir_path):
		_test_everything_loads(dir_path.path_join(sub))


func _test_wave_math() -> void:
	var wave := {"status": "marching", "spawnAt": "2026-03-01T00:00:00.000Z", "path": [[0, -8, 0], [0, -7, 1000], [1, -7, 3000]]}
	var t0 := TimeUtil.parse_iso(wave.spawnAt)
	var start := WaveMath.progress(wave, t0)
	_check(start.from == Vector2i(0, -8) and start.to == Vector2i(0, -7) and is_equal_approx(start.t, 0.0), "starts at the spawn hex")
	var mid := WaveMath.progress(wave, t0 + 2.0)
	_check(mid.from == Vector2i(0, -7) and mid.to == Vector2i(1, -7) and is_equal_approx(mid.t, 0.5), "halfway along the second leg")
	_check(WaveMath.current_hex(wave, t0 + 1.8) == Vector2i(0, -7), "still on the hex it is leaving")
	_check(WaveMath.current_hex(wave, t0 + 2.6) == Vector2i(1, -7), "on the next hex past the midpoint")
	# Outposts within reach of the road still ahead are marked; ones it passed, or too far, not.
	var outposts := [Vector2i(0, -9), Vector2i(2, -7), Vector2i(4, -7)]
	_check(WaveMath.raided_outposts(wave, outposts, 1, t0) == [Vector2i(0, -9), Vector2i(2, -7)], "a horde will burn the outposts near its road")
	_check(WaveMath.raided_outposts(wave, outposts, 1, t0 + 2.0) == [Vector2i(2, -7)], "not the ones already behind it")
	var camped := wave.duplicate()
	camped.status = "arrived"
	_check(WaveMath.raided_outposts(camped, outposts, 1, t0) == [], "only while it marches")
	var fighting := wave.duplicate()
	fighting.status = "battling"
	fighting.id = 99
	var ambush := [{"waveId": 99, "villageId": null, "q": 0, "r": -7, "status": "ongoing"}]
	_check(WaveMath.progress(fighting, t0 + 10.0, ambush).to == Vector2i(0, -7), "a horde fighting in the field stands where it was stopped, not at its target")
	_check(WaveMath.current_hex(fighting, t0 + 10.0, [{"waveId": 99, "villageId": null, "q": 0, "r": -7, "status": "won"}]) != Vector2i(0, -7), "a finished field battle no longer holds it")
	# A horde that joined another's battle in the field (a retaliation keeping
	# to its own road) stands there too, not at the village it marches on.
	var beside := [{"waveId": 7, "villageId": null, "q": 0, "r": -7, "status": "ongoing", "setup": {"joined": [{"waveId": 99, "units": {"wolf": 5}}]}}]
	_check(WaveMath.progress(fighting, t0 + 10.0, beside).to == Vector2i(0, -7), "a horde that joined a battle stands at it, not at its target")
	_check(WaveMath.fights_in(beside[0], 99) and WaveMath.joined_in(beside[0], 99) and WaveMath.fights_in(beside[0], 7) and not WaveMath.joined_in(beside[0], 7), "the battle's own horde and the one that joined it")
	var done := WaveMath.progress(wave, t0 + 10.0)
	_check(done.to == Vector2i(1, -7) and is_equal_approx(done.t, 1.0), "stops at the target")
	_check(WaveMath.progress({"status": "scheduled", "spawnAt": wave.spawnAt, "path": null}, t0).is_empty(), "no position before spawning")
	_check(WaveMath.visible_waves([{"status": "scheduled"}, wave, {"status": "arrived"}]).size() == 2, "scheduled waves are not on the map")


func _test_scout_text() -> void:
	var base := {"sent": 6, "survivors": 3, "dispersed": false}
	_check(ScoutText.describe(base.merged({"tier": "none", "size": null, "units": []})) == "None of the 6 scouts came back.", "no survivors")
	_check(ScoutText.describe(base.merged({"dispersed": true, "tier": "none", "size": null, "units": []}, true)) == "The horde had already scattered.", "scattered")
	var rough := base.merged({"tier": "rough", "size": {"min": 18, "max": 33}, "units": [{"unit": "grey_wolf", "name": "Grey Wolf", "min": null, "max": null}]})
	_check(ScoutText.describe(rough) == "18–33 units, mostly Grey Wolf", "rough report: %s" % ScoutText.describe(rough))
	var detailed := base.merged({"tier": "detailed", "size": {"min": 23, "max": 28}, "units": [
		{"unit": "grey_wolf", "name": "Grey Wolf", "min": 11, "max": 17},
		{"unit": "cave_bear", "name": "Cave Bear", "min": 4, "max": 4}]})
	_check(ScoutText.describe(detailed) == "23–28 units: Grey Wolf 11–17, Cave Bear 4", "detailed report: %s" % ScoutText.describe(detailed))
	_check(ScoutText.survivors(base) == "3 of 6 scouts returned", "survivor count")


func _test_battle_text() -> void:
	var rounds := [
		{"attackerLosses": {"grey_wolf": 2}, "defenderLosses": {}},
		{"attackerLosses": {"grey_wolf": 3, "leshy_thrall": 1}, "defenderLosses": {"spearman": 1}},
	]
	var defended := {"status": "defended", "round": 2, "rounds": rounds, "loot": null}
	_check(BattleText.losses(defended) == {"attacker": 6, "defender": 1}, "losses add up over rounds")
	_check(BattleText.outcome(defended, "Vesna's village") == "Defended Vesna's village: 6 of the horde fell, we lost 1.", "defended text: %s" % BattleText.outcome(defended, "Vesna's village"))
	var raided := {"status": "raided", "round": 2, "rounds": rounds, "loot": {"wood": 120, "stone": 0, "grain": 30, "iron": 0}}
	_check(BattleText.outcome(raided, "Mila's village").ends_with("Taken: Wood 120, Grain 30."), "raided text: %s" % BattleText.outcome(raided, "Mila's village"))
	_check(BattleText.raid({"q": 3, "r": -2, "levelAfter": 0}, "Vesna's village") == "A horde burned the outpost of Vesna's village at (3, -2) to ruins.", "raid to ruins")
	_check(BattleText.raid({"q": 3, "r": -2, "levelAfter": 2}, "Vesna's village").ends_with("down to level 2."), "raid down a level")
	var stanced := {"sent": 4, "survivors": 4, "dispersed": false, "tier": "detailed", "stance": "defensive", "size": {"min": 9, "max": 11}, "units": [{"unit": "grey_wolf", "name": "Grey Wolf", "min": 5, "max": 7}]}
	_check(ScoutText.describe(stanced) == "9–11 units, defensive stance: Grey Wolf 5–7", "scout report shows stance: %s" % ScoutText.describe(stanced))


func _test_caravans() -> void:
	var path := ProjectSettings.globalize_path("res://").path_join("../data/logistics.json")
	var data := {"logistics": JSON.parse_string(FileAccess.get_file_as_string(path))}
	_check(CaravanMath.needed(data, {"wood": 500}) == 1 and CaravanMath.needed(data, {"wood": 400, "iron": 101}) == 2, "caravans needed per 500")
	_check(CaravanMath.needed(data, {"wood": 0}) == 0, "nothing to carry")
	var trips := [
		{"villageId": 1, "caravans": 2, "status": "outbound"},
		{"villageId": 1, "caravans": 1, "status": "done"},
		{"villageId": 2, "caravans": 1, "status": "returning"},
	]
	_check(CaravanMath.out(trips, 1) == 2, "caravans still on the road")
	_check(CaravanMath.available(data, {"id": 1, "levels": {"caravan_yard": 3}}, trips) == 1, "yard level minus caravans out")
	_check(CaravanMath.vault_upgrade_cost(data, 2) == {"wood": 800, "stone": 1000, "grain": 400, "iron": 400}, "vault level 2 cost")
	_check(is_equal_approx(CaravanMath.vault_upgrade_seconds(data, 2, 10.0), 360.0), "vault upgrade time")

	var caravan := {"status": "outbound", "departsAt": "2026-03-01T00:00:00.000Z", "arrivesAt": "2026-03-01T00:00:02.000Z",
		"path": [[2, 0, 0], [1, 0, 1000], [0, 0, 2000]]}
	var t0 := TimeUtil.parse_iso(caravan.departsAt)
	var out := CaravanMath.progress(caravan, t0 + 0.5)
	_check(out.from == Vector2i(2, 0) and out.to == Vector2i(1, 0) and is_equal_approx(out.t, 0.5), "outbound on the first leg")
	caravan.status = "returning"
	var back := CaravanMath.progress(caravan, t0 + 2.5)
	_check(back.from == Vector2i(0, 0) and back.to == Vector2i(1, 0) and is_equal_approx(back.t, 0.5), "heading home the same road backwards: %s" % back)
	caravan.status = "done"
	_check(CaravanMath.progress(caravan, t0).is_empty(), "finished trips are off the map")


func _test_expansion() -> void:
	var root := ProjectSettings.globalize_path("res://")
	var data := {
		"expansion": JSON.parse_string(FileAccess.get_file_as_string(root.path_join("../data/expansion.json"))),
		"terrain": JSON.parse_string(FileAccess.get_file_as_string(root.path_join("../data/terrain.json"))),
	}
	var units: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(root.path_join("../data/units.json")))
	var home := Vector2i(2, 0)
	var villages := [home, Vector2i(-2, 0)]
	_check(Rules.settle_problem(data, Vector2i(5, 0), "plains", home, villages, false) == "", "a free plains hex can be settled")
	_check(Rules.settle_problem(data, Vector2i(5, 0), "swamp", home, villages, false).begins_with("Villages can't be founded on Swamp"), "swamp")
	_check(Rules.settle_problem(data, Vector2i(14, 0), "plains", home, villages, false) == "", "settlers may go however far")
	_check(Rules.settle_problem(data, Vector2i(4, 0), "plains", home, villages, false).begins_with("Villages stand at least 3"), "too close")
	_check(Rules.settle_problem(data, Vector2i(5, 0), "plains", home, villages, true) == "An outpost stands there.", "outpost")
	var settler: Dictionary = units.units.settler
	_check(Rules.unit_cost(settler, 1, 3).wood == int(settler.cost.wood), "settlers don't get dearer per village")
	_check(Rules.unit_cost(settler, 1, 3, 3).wood == roundi(float(settler.cost.wood) * 1.5), "settlers get dearer for every three recruited")
	_check(Rules.unit_cost(units.units.spearman, 2, 3) == Rules.unit_cost(units.units.spearman, 2), "other units don't")
	_check(Rules.recommended_garrison(data, 1) == 10 and Rules.recommended_garrison(data, 3) == 20, "recommended garrison")


func _test_research() -> void:
	# The Garrison (copy of server/src/sim/garrison.ts).
	var gdata := BundledData.load_data()
	var militia_totals := []
	for level in [1, 2, 3, 4, 5]:
		var m := GarrisonRules.militia_at(gdata, level)
		militia_totals.append(int(m.get("militia", 0)) + int(m.get("militia_slinger", 0)))
	_check(militia_totals == [3, 10, 30, 90, 250], "the Garrison keeps 3/10/30/90/250 militia: %s" % str(militia_totals))
	_check(GarrisonRules.militia_at(gdata, 1) == {"militia": 2, "militia_slinger": 1}, "half the militia are slingers, rounded down")
	_check(GarrisonRules.defenders_wanted(gdata, {"spear_ward": 3}).is_empty(), "no Garrison, no defenders")
	_check(GarrisonRules.defenders_wanted(gdata, {"garrison": 2, "spear_ward": 1, "archer_nest": 5}) == {"militia": 5, "militia_slinger": 5, "spearman": 4, "archer": 49}, "the modules' defenders by their own levels")
	_check(GarrisonRules.muster_count(gdata, {"militia": 45, "militia_slinger": 45}, {"garrison": 5}) == 9, "10% muster back an hour")
	_check(GarrisonRules.muster_count(gdata, {"militia": 45, "militia_slinger": 45}, {"garrison": 5, "muster_hall": 2}) == 18, "a Muster Hall brings more back")
	_check(GarrisonRules.modules(gdata).size() == 6, "six Garrison modules")
	_check(BattleStory.engine_lines({"engines": {"built": 3, "aside": 60}}).size() == 1, "field engines built are told")
	# The Mercenary Camp: the nearest of your villages with one, in reach of a bandit camp.
	var merc_villages := [
		{"id": 4, "q": 0, "r": 0, "levels": {"mercenary_camp": 2}},
		{"id": 2, "q": 5, "r": 0, "levels": {"mercenary_camp": 1}},
		{"id": 3, "q": 3, "r": 0, "levels": {}},
		{"id": 1, "q": 9, "r": 0, "levels": {"mercenary_camp": 5}, "ruin": {"at": "x"}},
	]
	_check(int(MercenaryText.hiring_village(merc_villages, Vector2i(3, 0), 6).get("id", 0)) == 2, "the nearest village with a Mercenary Camp hires (a tie goes to the lower id)")
	_check(int(MercenaryText.hiring_village(merc_villages, Vector2i(-1, 0), 6).get("id", 0)) == 4, "the nearer one hires")
	_check(MercenaryText.hiring_village(merc_villages, Vector2i(14, 0), 6).is_empty(), "none in reach, none hires (a ruin neither)")
	_check(MercenaryText.offer_line(BundledData.load_data(), {"units": {"sellsword": 3}}) == "They would serve as: Sellsword ×3", "what the bandits would serve as")
	# Aggro: whom a front's hordes are after, strongest first.
	var grudge := HordeText.aggro_line([{"displayName": "Ola", "aggro": {"north": 0.45}}, {"displayName": "Tester", "aggro": {"north": 0.1, "south": 2.0}}, {"displayName": "Mila", "aggro": {}}], "north", 10.0, 15.0)
	_check(grudge == "Their grudge: Ola 45% (4.5 hexes nearer), Tester 10% (1.0 hexes nearer)", "the front's grudge: %s" % grudge)
	_check(HordeText.aggro_line([{"displayName": "Mila", "aggro": {}}], "north", 10.0, 15.0) == "", "no grudge, no line")
	# Goals: the path down the tree, the tree's layout, the cost with more members.
	var tree_game := BundledData.load_data()
	var goal_path := ResearchRules.path(tree_game, "three_field_rotation", {})
	_check(goal_path.back() == "three_field_rotation" and goal_path.find("granary_lofts") < goal_path.find("master_builders") and goal_path.has("two_field_rotation"), "a goal's path, requirements first: %s" % [goal_path])
	_check(ResearchRules.path(tree_game, "felling_axes", {"felling_axes": true}).is_empty(), "no path to what is known")
	var tree_layout := ResearchRules.tree_layout(tree_game, "economy", 3)
	var tree_at: Dictionary = tree_layout.at
	var economy_count := 0
	for tech in tree_game.research.techs:
		if tree_game.research.techs[tech].branch == "economy":
			economy_count += 1
			for required in tree_game.research.techs[tech].requires:
				if tree_at.has(required):
					_check(tree_at[required].y < tree_at[tech].y, "%s sits below %s" % [tech, required])
	_check(tree_at.size() == economy_count and int(tree_layout.rows) >= 5, "every economy tech has a place, a row per Academy level at least")
	var tree_cells := {}
	for tech in tree_at:
		_check(not tree_cells.has(tree_at[tech]), "one tech to a place: %s" % tech)
		tree_cells[tree_at[tech]] = true
	var tree_one := ResearchRules.research_cost(tree_game, "felling_axes", 1)
	_check(ResearchRules.research_cost(tree_game, "felling_axes", 3) == roundi(tree_one * (1.0 + 2.0 * float(tree_game.research.perPlayer))), "research costs more with every member")
	var tree_view := ResearchText.tree_state(tree_game, [], [{"accountId": 1, "tech": "master_builders", "name": "Me"}, {"accountId": 2, "tech": "master_builders", "name": "Ola"}], 1, {"sun_forged_steel": 1}, 1, {}, 0)
	_check(tree_view.goal == "master_builders" and tree_view.path == ["granary_lofts", "master_builders"] and tree_view.team == {"master_builders": ["Ola"]}, "the tree shows my path and the teammates' goals")
	_check(tree_view.locked.has("granary_lofts") and not tree_view.locked.has("felling_axes"), "an Academy too low locks a tech")
	_check(ResearchText.icon(tree_game.research.techs.felling_axes, "economy") == "resource/wood", "a tech's picture follows its effect")
	var path := ProjectSettings.globalize_path("res://").path_join("../data/research.json")
	var data := {"research": JSON.parse_string(FileAccess.get_file_as_string(path))}
	var research := [
		{"accountId": 1, "tech": "spear_drill", "status": "done"},
		{"accountId": 1, "tech": "felling_axes", "status": "researching", "completesAt": "2026-01-01T00:00:00.000Z"},
		{"accountId": 2, "tech": "pathfinders", "status": "done"},
	]
	var mine := ResearchRules.progress(research, 1)
	_check(mine.done.keys() == ["spear_drill"] and mine.current.tech == "felling_axes", "my research")
	_check(ResearchRules.problem(data, "shield_wall", 2, mine.done, false) == "", "prerequisite known")
	_check(ResearchRules.problem(data, "shield_wall", 1, mine.done, false) == "Needs an Academy of level 2.", "academy level")
	_check(ResearchRules.problem(data, "shield_wall", 2, {}, false) == "Needs Spear Drill first.", "prerequisite missing")
	_check(ResearchRules.problem(data, "shield_wall", 2, mine.done, true) == "One tech at a time.", "one at a time")
	_check(ResearchRules.problem(data, "spear_drill", 2, mine.done, false) == "Known.", "known")
	_check(ResearchRules.problem(data, "perun_wrath", 5, {"veteran_drill": true}, false, {}, 3) == "Opens once 4 stages of the bridge stand.", "a capstone waits for the bridge")
	_check(ResearchRules.problem(data, "perun_wrath", 5, {"veteran_drill": true}, false, {}, 4) == "", "a capstone opens")
	_check(is_equal_approx(ResearchRules.time_factor({"buildTime": -0.1}, "buildTime"), 0.9) and ResearchRules.time_factor({"buildTime": -3.0}, "buildTime") == 0.1, "time factor")
	_check(CaravanMath.needed({"logistics": {"caravan": {"capacity": 500}}}, {"wood": 600}, {"caravanCapacity": 0.25}) == 1, "pack harnesses")


## Going round a fire, or waiting it out (server/test/detours.test.ts,
## the same cases).
func _test_army_stack() -> void:
	var armies := [
		{"id": 1, "ownerAccountId": 2, "units": {"spearman": 50}},
		{"id": 2, "ownerAccountId": 1, "units": {"spearman": 5}},
		{"id": 3, "ownerAccountId": 1, "units": {"spearman": 10, "archer": 10}},
		{"id": 4, "ownerAccountId": 1, "units": {"archer": 5}},
	]
	_check(ArmyText.stack_order(armies, 1) == [3, 2, 4, 1], "army stack order: %s" % [ArmyText.stack_order(armies, 1)])


## The movement line on a hex's sheet (moveCostOn): terrain, roads, boats.
func _test_movement_line() -> void:
	var data := BundledData.load_data()
	_check(RiverText.movement_line(data, "plains", [], false) == "Movement speed: 100%", "plains: %s" % RiverText.movement_line(data, "plains", [], false))
	_check(RiverText.movement_line(data, "forest", [1, 2], false) == "Movement speed: 50% · 143% on its road", "forest with roads: %s" % RiverText.movement_line(data, "forest", [1, 2], false))
	_check(RiverText.movement_line(data, "swamp", [], true) == "Movement speed: 33% · 100% along the boat's river", "swamp on a lane")
	_check(RiverText.movement_line(data, "mountain", [], false) == "Movement: impassable", "mountains")
	_check(RiverText.movement_line(data, "lake", [], true) == "Movement speed: 300%, by boat only", "a sailed lake")


func _test_heroes() -> void:
	# What the hero adds where it stands (its battle skills and gear) counts in
	# the screens' numbers only while it is at home in that village
	# (effectiveBonuses); its realm skills come with the village's own bonuses.
	var game: Node = root.get_node("Game")
	var kept: Array = game.heroes
	game.heroes = [{"accountId": 1, "villageId": 5, "status": "home", "bonuses": {"caravanCapacity": 0.2}}]
	var harnessed := {"id": 5, "bonuses": {"caravanCapacity": 0.1}}
	_check(is_equal_approx(float(game.village_bonuses(harnessed).caravanCapacity), 0.3), "hero at home adds its bonuses")
	_check(is_equal_approx(float(harnessed.bonuses.caravanCapacity), 0.1), "the village's own bonuses untouched")
	_check(is_equal_approx(float(game.village_bonuses({"id": 6, "bonuses": {}}).get("caravanCapacity", 0.0)), 0.0), "not in another village")
	game.heroes[0].status = "with_army"
	_check(game.village_bonuses(harnessed).caravanCapacity == 0.1, "not while away with an army")
	game.heroes = kept
	# Friendly ground: inside the heartland, within assignRange of a hold.
	var hero_data := {"heroes": JSON.parse_string(FileAccess.get_file_as_string(ProjectSettings.globalize_path("res://").path_join("../data/heroes.json")))}
	var reach := int(hero_data.heroes.assignRange)
	_check(HeroRules.friendly_ground(hero_data, Vector2i(reach, 0), 20, [Vector2i.ZERO]), "an army within reach of a village")
	_check(not HeroRules.friendly_ground(hero_data, Vector2i(reach + 1, 0), 20, [Vector2i.ZERO]), "an army beyond reach")
	_check(not HeroRules.friendly_ground(hero_data, Vector2i(reach + 1, 0), reach, [Vector2i(reach, 0)]), "an army past the heartland")
	_check(HeroRules.friendly_ground(hero_data, Vector2i(30, 0), -1, [Vector2i(28, 0)]), "an unbounded map")
	_check(HeroText.effects({"attack.all": 0.08, "lootTaken": -0.15}) == "+8% attack, −15% loot taken", "hero effects: %s" % HeroText.effects({"attack.all": 0.08, "lootTaken": -0.15}))
	_check(HeroText.effects({}) == "", "no effects")
	var hero := {"name": "Vasilisa", "level": 3, "status": "home", "villageId": 4}
	_check(HeroText.whereabouts(hero, 4, "Vesna", 0.0) == "Hero Vasilisa (Lv 3) leads this garrison", "hero at home")
	_check(HeroText.whereabouts(hero, 5, "Vesna", 0.0) == "Hero Vasilisa (Lv 3) stands in Vesna", "hero elsewhere")


func _test_orders() -> void:
	var units := {"spearman": {"name": "Spearman"}}
	_check(OrderText.describe({"kind": "train", "unit": "spearman", "target": 20, "batch": 5}, units) == "Keep 20 Spearman, 5 at a time", "train order")
	_check(OrderText.describe({"kind": "rebuild"}, units) == "Rebuild raided outposts", "rebuild order")
	_check(OrderText.describe({"kind": "surplus", "share": 0.8}, units) == "Send all above 80% of storage to the vault", "surplus order")


func _test_inbox() -> void:
	_check(InboxText.ago(1000.0, 1030.0) == "just now", "just now")
	_check(InboxText.ago(1000.0, 1000.0 + 5 * 60) == "5m ago", "minutes ago")
	_check(InboxText.ago(1000.0, 1000.0 + 3 * 3600) == "3h ago", "hours ago")
	_check(InboxText.ago(1000.0, 1000.0 + 2 * 86400) == "2d ago", "days ago")
	_check(InboxText.clock(22 * 60) == "22:00" and InboxText.clock(-60) == "23:00" and InboxText.clock(7 * 60 + 5) == "07:05", "clock")


func _test_armies() -> void:
	var defs := {"spearman": {"name": "Spearman"}, "horseman": {"name": "Horseman"}}
	_check(ArmyText.units_text({"spearman": 20, "horseman": 0}, defs) == "Spearman ×20", "army units text")
	# An army's grain: a day for 10 spearmen, then hunger.
	var fed := {"units": {"units": {"spearman": {"upkeepPerHour": 1}}}, "armies": {"attrition": {"lossAfterHours": 8, "lostAfterHours": 24, "checkHours": 1}}}
	var marching := {"status": "stationed", "units": {"spearman": 10}, "supply": 240, "supplyAt": "2026-03-01T00:00:00.000Z", "hungrySince": null}
	var t0 := TimeUtil.parse_iso("2026-03-01T00:00:00.000Z")
	_check(ArmyText.supply_text(fed, marching, 1.0, t0 + 6 * 3600) == "Grain for 18h 00m", "army grain: %s" % ArmyText.supply_text(fed, marching, 1.0, t0 + 6 * 3600))
	_check(ArmyText.supply_text(fed, marching, 1.0, t0 + 26 * 3600).begins_with("Out of food: marching slower · men start to die in 6h 00m"), "army out of food")
	_check(ArmyText.supply_text(fed, marching, 1.0, t0 + 34 * 3600) == "Starving: losing men every 1h 00m · gone in 14h 00m", "army starving: %s" % ArmyText.supply_text(fed, marching, 1.0, t0 + 34 * 3600))
	_check(ArmyText.supply_text(fed, {"status": "stationed", "units": {}, "supply": null}, 1.0, t0) == "", "an army its village feeds")
	var army := {"orders": "support", "status": "stationed", "arrivesAt": "2026-01-01T00:00:00.000Z"}
	_check(ArmyText.status(army, "Vesna", 0.0) == "Standing guard at Vesna", "army status")
	var battle := {"rounds": [{"joined": [{"villageId": 3, "orders": "reinforce", "bonus": 0.18}]}, {}]}
	var names := func(id: Variant) -> String: return "Ola's village" if int(id) == 3 else "?"
	_check(ArmyText.reinforcements(battle, names) == "Ola's village (+18% pincer)", "reinforcements: %s" % ArmyText.reinforcements(battle, names))


func _test_field() -> void:
	var data := {
		"terrain": {"terrain": {"plains": {"moveCost": 1}, "forest": {"moveCost": 2}, "mountain": {"moveCost": null}}},
		"field": {
			"ambush": {"terrain": ["forest"], "prepMinutes": 60, "bonus": 0.3},
			"choke": {"minBlockedNeighbors": 3, "attackerFactor": 0.7, "defensiveDefense": 0.3},
			"fort": {"range": 4, "defenseBonus": 0.3},
		},
		"forts": {"granary": {"grainBase": 2000, "grainPerLevel": 1000}},
	}
	var terrain := {Vector2i.ZERO: "forest"}
	for i in 6:
		terrain[HexMath.neighbors(Vector2i.ZERO)[i]] = "mountain" if i < 3 else "plains"
	_check(FieldRules.is_choke_point(data, terrain, Vector2i.ZERO), "choke point between three mountains")
	var open := {}
	for cell in HexMath.spiral(Vector2i.ZERO, 1):
		open[cell] = "plains"
	_check(not FieldRules.is_choke_point(data, open, Vector2i.ZERO), "open plains are no choke point")
	var lines := FieldRules.ground(data, terrain, Vector2i.ZERO, {"status": "standing", "grain": 120.6, "plots": {"granary": {"kind": "granary", "level": 1}}}, 10.0)
	_check(lines.size() == 4 and lines[0].begins_with("Ambush ground: +30%") and lines[2] == "Fort: +30% defense." and lines[3] == "Grain kept here: 120 of 3000.", "ground: %s" % lines)
	_check(FieldRules.ground(data, open, Vector2i.ZERO, {"status": "building", "grain": 0}, 10.0) == PackedStringArray(["Fort being built (+30% defense when done)."]), "a fort being built keeps no grain yet")
	var village := {"q": 0, "r": 3, "name": "Vesna"}
	_check(FieldRules.fort_problem(data, village, Vector2i(0, 3), "plains", false).begins_with("Forts go within 4"), "no fort on the village")
	_check(FieldRules.fort_problem(data, village, Vector2i.ZERO, "mountain", false) == "No fort can stand here.", "no fort on a mountain")
	_check(FieldRules.fort_problem(data, village, Vector2i.ZERO, "forest", false) == "", "fort in the forest")
	_check(FieldRules.fort_problem(data, village, Vector2i(0, -2), "plains", false).begins_with("Forts go within 4"), "forts only four")
	var stores := [{"id": 3, "kind": "fort", "q": 1, "r": -2}]
	_check(OrderText.describe({"kind": "supply", "fortId": 3, "target": 900}, {}, stores) == "Keep 900 grain in the fort at (1, -2)", "supply route words")
	_check(OrderText.describe({"kind": "supply", "fortId": 4, "target": 900}, {}, stores) == "Keep 900 grain in a store that is gone", "supply route to a burned store")
	# Fort tiers: the Keep's four levels cap the other buildings; the inner
	# buildings' bonuses count at the fort.
	var forts := {"forts": JSON.parse_string(FileAccess.get_file_as_string(ProjectSettings.globalize_path("res://").path_join("../data/forts.json"))),
		"buildings": {"buildings": {}}, "walls": {"towers": {}}}
	var camp := {"keep": {"kind": "keep", "level": 1}, "smithy": {"kind": "smithy", "level": 3}, "range": {"kind": "range", "level": 2}}
	_check(FortRules.tier_of(forts, camp).name == "Camp" and FortRules.tier_of(forts, {"keep": {"kind": "keep", "level": 4}}).name == "Castle", "fort tiers by the Keep")
	_check(FortRules.build_problem(forts, camp, [], "smithy", "smithy") == "A Camp lets its buildings rise to level 3: raise the Keep", "a Camp caps its buildings: %s" % FortRules.build_problem(forts, camp, [], "smithy", "smithy"))
	_check(FortRules.build_problem(forts, camp, [], "range", "range") == "", "a Camp raises its Shooting Range to 3")
	_check(FortRules.build_problem(forts, {"keep": {"kind": "keep", "level": 4}}, [], "keep", "keep") == "It is at its highest level", "a Castle is the last tier")
	var fort_q := {"keep": {"kind": "keep", "level": 1}}
	var three := [{"plot": "range", "kind": "range", "level": 1}, {"plot": "range", "kind": "range", "level": 2}, {"plot": "smithy", "kind": "smithy", "level": 1}]
	_check(FortRules.build_problem(forts, fort_q, three, "yard", "yard") == "The fort's builders have 3 levels queued already", "three queued: no more")
	_check(FortRules.build_problem(forts, fort_q, three.slice(0, 2), "range", "range") == "", "a third level queued on top of two")
	_check(FortRules.build_problem(forts, fort_q, three, "range", "range").begins_with("The fort's builders"), "queue checked first")
	_check(FortRules.level_of(FortRules.planned_plots(fort_q, three), "range") == 2, "levels as they will stand")
	var fort_data := {"forts": forts.forts, "units": {"units": {"spearman": {"name": "Spearman"}, "archer": {"name": "Archer"}, "horseman": {"name": "Horseman"}}}}
	var keep_text := FortText.effect(fort_data, "keep", "keep", 1)
	_check(keep_text.begins_with("A Camp: its buildings rise to level 3, 0 wall rings, a zone of 1 hexes. Level 2: a Fort: its buildings rise to level 5, 1 wall rings"), "the Keep, now and next: %s" % keep_text)
	_check(FortText.effect(fort_data, "granary", "granary", 2) == "Keeps 4000 grain. Level 3: keeps 5000 grain.", "the Granary: %s" % FortText.effect(fort_data, "granary", "granary", 2))
	_check(FortText.effect(fort_data, "smithy", "smithy", 0).begins_with("Not built yet. Level 1: troops fighting at the fort strike 2% harder"), "a Blacksmith not built yet")
	_check(FortText.defenders_at(fort_data, 1) == 5 and FortText.defenders_at(fort_data, 10) == 373, "the Garrison keeps up with the hordes: %d at 10" % FortText.defenders_at(fort_data, 10))
	var bundled := BundledData.load_data()
	_check(FortRules.wall_integrity(bundled, 5) == 1680 and FortRules.wall_integrity(bundled, 0) == 0, "a fort wall holds the longer at each level: %d" % FortRules.wall_integrity(bundled, 5))
	var gives := FortRules.bonuses(forts, camp)
	_check(is_equal_approx(float(gives["attack.all"]), 0.06) and is_equal_approx(float(gives["attack.archers"]), 0.08), "the fort's Blacksmith and Range: %s" % gives)
	_check(FortRules.zone_radius(forts, camp) == 1 and FortRules.zone_radius(forts, {"keep": {"kind": "keep", "level": 3}}) == 3, "a tier widens the zone")
	var units := {"units": {"units": {"spearman": {"upkeepPerHour": 1}}}}
	var fed := {"status": "stationed", "units": {"spearman": 2}, "supply": 48.0, "supplyAt": "2026-06-01T00:00:00Z", "hungrySince": null}
	var start := TimeUtil.parse_iso("2026-06-01T00:00:00Z")
	_check(is_equal_approx(ArmyText.supply_left(units, fed, 1.0, start + 6 * 3600.0), 36.0), "an army's grain left after six hours")
	_check(ArmyText.supply_left(units, fed, 1.0, start + 30 * 3600.0) == 0.0, "none left once it has run out")
	var udata := {"units": {"units": {"spearman": {"upkeepPerHour": 1, "supplyHours": 24}, "horseman": {"upkeepPerHour": 2, "supplyHours": 36}}},
		"armies": {"attrition": {"slowFactor": 0.75, "lossAfterHours": 8, "lossShare": 0.05, "lostAfterHours": 24, "checkHours": 1}}}
	_check(ArmyText.full_supply(udata, {"spearman": 2, "horseman": 1}) == 120.0 and ArmyText.upkeep(udata, {"spearman": 2, "horseman": 1}) == 4.0, "an army's full load: each unit its own hours")
	_check(ArmyText.fatigue(udata, fed, 1.0, start + 6 * 3600.0) == 0.0 and ArmyText.fatigue_text(udata, fed, 1.0, start) == "Fed: no fatigue", "fed: no fatigue")
	_check(is_equal_approx(ArmyText.fatigue(udata, fed, 1.0, start + 30 * 3600.0), 0.25) and ArmyText.fatigue_text(udata, fed, 1.0, start + 30 * 3600.0).begins_with("Hungry"), "six hours hungry: a quarter worn, slower")
	_check(ArmyText.fatigue_text(udata, fed, 1.0, start + 40 * 3600.0).begins_with("Starving") and ArmyText.fatigue(udata, fed, 1.0, start + 60 * 3600.0) == 1.0, "starving, then lost")
	var hold := {"orders": "hold", "status": "stationed", "targetVillageId": null, "target": [2, -1]}
	_check(ArmyText.held_hex(hold) == Vector2i(2, -1), "held hex")
	_check(ArmyText.status(hold, ArmyText.target_name(hold, func(_id: Variant) -> String: return "?"), 0.0) == "Holding (2, -1)", "hold status")
	_check(ArmyText.target_name({"targetVillageId": null, "target": [0, 0]}, func(_id: Variant) -> String: return "?") == "the Holy City", "troops holding the Holy City say so")
	var battle := {"villageId": null, "q": 2, "r": -1, "status": "raided", "rounds": [], "setup": {"ambush": true, "fort": true}}
	_check(BattleText.setup_text(battle) == "Ambush, Fort", "setup text: %s" % BattleText.setup_text(battle))
	_check(BattleText.outcome(battle, "(2, -1)").begins_with("Our army fell back from (2, -1)"), "field battle lost")


func _test_fronts() -> void:
	var data := {"enemies": {"fronts": {"east": {"faction": "Nomad Horde", "signature": "Fast."}}}}
	var lines := WaveMath.front_lines(data, ["east", "west"])
	_check(lines.size() == 1 and lines[0] == "Nomad Horde (East): Fast.", "front lines: %s" % lines)
	_check(WaveMath.front_color("south") == WaveMath.front_color("west") and WaveMath.front_color("east") != WaveMath.front_color("north"), "front colours")


func _test_horde() -> void:
	var data := {
		"buildings": {"buildings": {"farm": {"cost": {"wood": 100, "stone": 0, "grain": 0, "iron": 0}, "costGrowth": 2.0}}},
		"horde": {"ruins": {"rebuildCostShare": 0.5}, "holyCity": {"sanctity": 100}},
	}
	var cost := HordeText.rebuild_cost(data, {"f0": {"building": "farm", "level": 2}, "c1": {"building": null, "level": 0}})
	_check(cost.wood == 150 and cost.stone == 0, "rebuild cost: %s" % cost)
	_check(HordeText.decision({"decision": {"choice": "raze", "reasons": ["help is far", "it is strong"]}}) == "Razed: help is far, it is strong.", "raze text")
	_check(HordeText.decision({"decision": null}) == "", "no decision")
	_check(HordeText.camp({"kind": "lair", "size": 12}, "Monsters of the North") == "Monster lair of the Monsters of the North · 12 strong", "camp text")
	_check(HordeText.sanctity({"sanctity": 87}, data) == "Sanctity 87 / 100", "sanctity text")

	_check(HordeText.ambush({"q": 2, "r": -1, "beatenOff": false, "lost": {"wood": 200}}) == "Ambushed near (2, -1): lost Wood 200", "ambush text")
	_check(HordeText.ambush({"q": 2, "r": -1, "beatenOff": true, "lost": {}}) == "Its escort beat off an ambush near (2, -1)", "beaten off text")
	_check(HordeText.assault({"q": 3, "r": 1, "status": "cleared"}, {"attacker": 9, "defender": 2}) == "Cleared the camp at (3, 1): 9 fell, we lost 2.", "assault text")
	_check(ArmyText.status({"orders": "clear", "status": "returning", "loot": {"wood": 5}, "returnsAt": "2026-01-01T00:00:00.000Z"}, "(3, 1)", TimeUtil.parse_iso("2026-01-01T00:00:00.000Z")).begins_with("Coming home from (3, 1) with loot"), "clear army status")


func _test_group() -> void:
	_check(GroupText.quiet(null) == "No quiet hours: hordes may arrive any time", "no quiet hours")
	_check(GroupText.quiet({"start": 1320, "end": 360, "utcOffsetMinutes": 120}) == "Hordes hold off 22:00–06:00 (UTC+02:00)", "quiet hours: %s" % GroupText.quiet({"start": 1320, "end": 360, "utcOffsetMinutes": 120}))
	_check(GroupText.offset_text(-300) == "UTC−05:00", "negative offset")
	_check(GroupText.difficulty({"difficulty": {"presets": {"hard": {"name": "Hard"}}}}, "hard") == "Hard", "difficulty name")
	var titles: Dictionary = {"difficulty": JSON.parse_string(FileAccess.get_file_as_string(ProjectSettings.globalize_path("res://").path_join("../data/difficulty.json")))}
	var about := GroupText.difficulty_info(titles)
	_check(GroupText.DIFFICULTIES.size() == 5 and GroupText.DIFFICULTIES[0] == "baron" and GroupText.DIFFICULTIES[4] == "duke", "five titles, Baron first")
	_check(about.find("Baron:") < about.find("Duke:") and about.find("Baron:") >= 0, "the info lists every title, easiest first: %s" % about.left(200))
	_check(about.contains("Grace: 5 hordes only plunder before any may burn a village.") and about.contains("Even the first horde may burn a village."), "the info spells out the grace")
	# A new world's peaceful hours: off first (the default), then each window.
	_check(GroupText.hour_labels().size() == 24 and GroupText.hour_labels()[22] == "22:00", "peaceful hours by the hour")
	_check(GroupText.quiet_window(false, 22, 6) == null, "peaceful hours off by default")
	_check(GroupText.quiet_window(true, 22, 6) == {"start": 1320, "end": 360}, "peaceful hours 22–06: %s" % GroupText.quiet_window(true, 22, 6))
	_check(GroupText.quiet_span(22, 10) == 12 and GroupText.quiet_problem(22, 10) == "", "twelve hours over midnight")
	_check(GroupText.quiet_problem(22, 11) != "" and GroupText.quiet_window(true, 22, 11) == null, "but no more")
	_check(GroupText.quiet_problem(5, 5) != "", "an end apart from the start")


func _test_next_round() -> void:
	var data := {"battle": {"roundMinutes": 15}}
	var battle := {"startedAt": "2026-01-01T10:00:00.000Z", "round": 2}
	_check(BattleText.next_round_at(data, battle) == TimeUtil.parse_iso("2026-01-01T10:45:00.000Z"), "round 3 comes 3 rounds after the start")
	_check(BattleText.next_round_at(data, {"startedAt": "2026-01-01T10:00:00.000Z", "round": 0}) == TimeUtil.parse_iso("2026-01-01T10:15:00.000Z"), "the first round one round after the start")


func _test_horde_table() -> void:
	var waves := [
		{"id": 1, "front": "north", "status": "scheduled", "threat": "Low", "spawnAt": "2026-01-01T05:00:00.000Z", "targetVillageId": null, "spawn": null,
			"forecast": {"spawn": {"q": 9, "r": -3}, "targetVillageId": 7, "arrivesAt": "2026-01-01T09:00:00.000Z"}},
		{"id": 2, "front": "east", "status": "marching", "threat": "High", "spawnAt": "2026-01-01T01:00:00.000Z", "targetVillageId": 4, "spawn": {"q": -9, "r": 2},
			"arrivesAt": "2026-01-01T03:00:00.000Z", "forecast": null},
		{"id": 3, "front": "south", "status": "scheduled", "threat": "Low", "spawnAt": "2026-01-02T00:00:00.000Z", "targetVillageId": null, "spawn": null, "forecast": null},
	]
	var rows := HordeTable.rows(waves)
	_check(rows[0].target == 7 and rows[0].source == Vector2i(9, -3) and rows[0].known, "a scheduled horde: its forecast's target and where it sets out")
	_check(rows[1].target == 4 and rows[1].source == Vector2i(-9, 2) and rows[1].arrives == TimeUtil.parse_iso("2026-01-01T03:00:00.000Z"), "a marching horde: its own target, spawn and arrival")
	_check(not rows[2].known and rows[2].arrives < 0.0 and rows[2].source == null, "no forecast: target and arrival not known")
	var names := {7: "Zora", 4: "Brod"}
	var name_of := func(id: Variant) -> String: return "the Holy City" if id == null else String(names.get(int(id), "?"))
	var front_name := func(front: String) -> String: return front.capitalize()
	var ids := func(list: Array) -> Array: return list.map(func(r: Dictionary) -> int: return r.id)
	_check(ids.call(HordeTable.sorted(rows, "departs", true, name_of, front_name)) == [2, 1, 3], "by when it sets out")
	_check(ids.call(HordeTable.sorted(rows, "departs", false, name_of, front_name)) == [3, 1, 2], "by when it sets out, latest first")
	_check(ids.call(HordeTable.sorted(rows, "arrives", true, name_of, front_name)) == [2, 1, 3], "by arrival, unknown last")
	_check(ids.call(HordeTable.sorted(rows, "target", true, name_of, front_name)) == [2, 1, 3], "by target name, unknown last")
	_check(ids.call(HordeTable.sorted(rows, "front", true, name_of, front_name)) == [2, 1, 3], "by front name")
	_check(ids.call(HordeTable.sorted(rows, "front", false, name_of, front_name)) == [3, 1, 2], "by front name, Z first")


func _test_raid_text() -> void:
	var data := {"raids": {"stageHours": 3, "fronts": {"east": {"stronghold": "Nomad Encampment"}}},
		"units": {"units": {"spearman": {"family": "infantry", "upkeepPerHour": 1, "carry": 40}, "scout": {"family": "scout", "upkeepPerHour": 1, "carry": 0},
			"supply_wagon": {"family": "cavalry", "supplyGrain": 200, "upkeepPerHour": 0.5, "carry": 400}}}}
	_check(RaidText.capacity(data, {"spearman": 10, "scout": 3, "supply_wagon": 2}) == 1200, "raid carry: each unit's own carry, wagons the most")
	_check(RaidText.plan(data, "east", 2) == "2 fields, then the Nomad Encampment", "raid plan")
	_check(is_equal_approx(RaidText.stage_hours(data, 2), 9.0), "raid hours beyond the edge")
	_check(is_equal_approx(RaidText.upkeep(data, {"spearman": 4, "supply_wagon": 2}), 5.0), "raid upkeep")
	var army := {"status": "stationed", "raid": {"front": "east", "depth": 2, "stage": 1, "battles": [{"name": "Open Steppe", "won": true, "stronghold": false, "kills": 12, "lost": 3}], "finds": []}}
	_check(RaidText.progress(army) == "Beyond the edge: 1 of 3 battles fought", "raid progress")
	_check(RaidText.battles(army.raid) == ["Won at the Open Steppe: 12 killed, 3 lost"], "raid battles")
	var battle := {"status": "repelled", "setup": {"raid": {"front": "east", "name": "Nomad Encampment", "stronghold": true}}}
	_check(RaidText.report(battle, {"attacker": 5, "defender": 9}) == "Raid on the East: thrown back from the Nomad Encampment; 5 of them fell, we lost 9.", "raid report")
	_check(RaidText.report({"status": "cleared", "setup": {}}, {"attacker": 1, "defender": 1}) == "", "not a raid battle")


func _test_group_research() -> void:
	var research := [{"accountId": 1, "tech": "felling_axes", "status": "done"}, {"accountId": 2, "tech": "spear_drill", "status": "done"},
		{"accountId": 2, "tech": "bog_iron", "status": "funding", "cost": {"wood": 600, "stone": 600, "grain": 300, "iron": 180}, "paid": {"wood": 600, "stone": 0, "grain": 300, "iron": 0}}]
	var group := ResearchRules.group(research)
	_check(group.done.has("felling_axes") and group.done.has("spear_drill"), "research known by any member is the group's")
	_check(group.current.tech == "bog_iron", "the group's tech under way")
	_check(is_equal_approx(ResearchRules.paid_share(group.current), 900.0 / 1680.0), "share of a tech's cost paid")
	_check(ResearchRules.still_needed(group.current) == {"stone": 600, "iron": 180}, "what a tech still needs")
	_check(is_equal_approx(ResearchRules.paid_share({"status": "researching"}), 1.0), "research from before sharing counts as paid")


func _test_events() -> void:
	var data := {"events": {"kinds": {"shipyard": {"buildHours": 24, "raidEveryHours": 8}}}}
	var now := TimeUtil.parse_iso("2026-06-01T12:00:00.000Z")
	var yard := {"q": 2, "r": -1, "status": "building", "cost": {"wood": 900, "stone": 300}, "paid": {"wood": 900, "stone": 300},
		"completesAt": "2026-06-02T00:00:00.000Z", "nextRaidAt": "2026-06-01T14:00:00.000Z", "raiders": 5}
	_check(is_equal_approx(EventText.build_share(data, yard, now, 1.0), 0.5), "boat half built")
	_check(is_equal_approx(EventText.raid_share(data, yard, now, 1.0), 0.75), "raiders three quarters of the way")
	_check(is_equal_approx(EventText.paid_share({"cost": {"wood": 900, "stone": 300}, "paid": {"wood": 300, "stone": 0}}), 0.25), "a quarter paid")
	_check(EventText.raid_share(data, {"status": "open"}, now, 1.0) < 0.0, "no raiders while it is paid for")
	# The trading places: each its own rules, name, art and trade.
	var game := BundledData.load_data()
	var fortress := {"kind": "forest_fortress", "q": 1, "r": 2}
	_check(EventText.is_city(fortress) and EventText.is_city({"kind": "mountain_mine"}) and not EventText.is_city({"kind": "boat"}), "the trading places are projects of their own")
	_check(EventText.project_rules(game, fortress) == game.events.kinds.forest_fortress, "a forest fortress by its own rules")
	_check(String(EventText.trade(game, fortress).resource) == "wood" and int(EventText.trade(game, fortress).perGrain) == 1, "a forest fortress trades wood for grain, one for one")
	_check(String(EventText.trade(game, {"kind": "mountain_mine"}).resource) == "iron", "a mine trades iron for grain")
	_check(String(EventText.trade(game, {"kind": "mountain_city"}).resource) == "stone", "a mountain city trades stone for grain")
	_check(EventText.place_name(fortress) == "Forest fortress" and EventText.place_name({"kind": "mountain_mine"}) == "Great mountain mine", "trading places by name")
	_check(EventText.strike_line(fortress, 8, "2h") == "8 beasts strike in 2h" and EventText.strike_line({"kind": "mountain_mine"}, 8, "2h", true) == "8 monsters strike here in 2h", "beasts strike a fortress, monsters a mine")
	_check(EventText.place_about(game, {"kind": "mountain_mine"}).contains("1 iron for each"), "a mine's about says what it trades")
	_check(EventText.trade_load_text(game, fortress, 300) == "The forest fortress trades 1 wood for each grain: this load brings back 300 wood.", "a load of grain to a fortress, in wood")
	_check(EventText.place_to({"kind": "mountain_mine", "q": 3, "r": -2}) == "the great mountain mine at (3, -2)", "a caravan to a mine")
	# A lake only where a river runs: along the hex or at a corner of its edge.
	var rivers := [[0, 0, 1, 0, "none", 1]]
	_check(TerraformRules.touches_river(rivers, Vector2i(0, 0)) and TerraformRules.touches_river(rivers, Vector2i(1, 0)), "a river along a hex touches it")
	_check(TerraformRules.touches_river(rivers, Vector2i(1, -1)) and TerraformRules.touches_river(rivers, Vector2i(0, 1)), "and at its ends")
	_check(not TerraformRules.touches_river(rivers, Vector2i(3, 0)), "but not a hex further off")
	_check(TerraformRules.lake_fits([], {Vector2i(4, 0): "lake"}, Vector2i(3, 0)) and not TerraformRules.lake_fits([], {Vector2i(5, 0): "lake"}, Vector2i(3, 0)), "a lake grows from a lake beside it")
	_check(TerraformRules.problem(game, "flood", "plains", 2, false, false, false, false, false) != "", "no lake away from a river")
	_check(TerraformRules.problem(game, "flood", "plains", 2, false, false, false, false, true) == "", "a lake on a river")
	_check(TerraformRules.problem(game, "flood", "hills", 2, false, false, false, false, true) != "" and TerraformRules.problem(game, "flood", "mountain", 2, false, false, false, false, true) != "", "never on hills or mountains")
	var events := EventText.active([{"kind": "captives", "q": -2, "r": 1, "endsAt": "2026-06-01T13:00:00.000Z"}, {"kind": "bandit", "q": 0, "r": 3}],
		[{"q": 4, "r": 0, "status": "unexplored", "hard": true, "endsAt": "2026-06-02T13:00:00.000Z"}, {"q": 5, "r": 0, "status": "unexplored"}], [yard])
	_check(events.size() == 3, "captives, a hard ruin and a shipyard are events")
	_check(events[0].kind == "captives" and events[1].kind == "shipyard" and events[2].kind == "ruin", "soonest first")
	_check(EventText.title(events[0]) == "Captives at (-2, 1)", "event title with its hex")


func _test_sites() -> void:
	var data := {
		"heroes": {"items": {"perun_axe": {"name": "Axe of Perun"}}},
		"lore": {"scrolls": {"stribog_winds": {"name": "Winds of Stribog", "description": "Teaches the Wind Riders."}}},
		"research": {"techs": {"wind_riders": {"name": "Wind Riders", "academyLevel": 3, "requires": [], "requiresScroll": "stribog_winds"}}},
	}
	_check(SiteText.find(data, {"type": "gear", "item": "perun_axe"}) == "Axe of Perun", "gear find")
	_check(SiteText.find(data, {"type": "scroll", "scroll": "stribog_winds"}) == "the scroll “Winds of Stribog”", "scroll find")
	_check(SiteText.find(data, {"type": "resources", "resources": {"wood": 600, "iron": 0}}) == "Wood 600", "resource find")
	_check(SiteText.status(data, {"status": "unexplored", "guardians": null}, "?") == "Unexplored · Whether anything guards it is unknown", "unexplored site")
	_check(SiteText.status(data, {"status": "explored", "find": {"type": "ember"}}, "Vesna") == "Explored by Vesna: found a Svarog's Ember", "explored site")
	_check(ResearchRules.problem(data, "wind_riders", 5, {}, false) == "Needs the Winds of Stribog scroll.", "rare tech locked")
	_check(ResearchRules.problem(data, "wind_riders", 5, {}, false, {"stribog_winds": true}) == "", "rare tech open")
	_check(ArmyText.status({"orders": "explore", "status": "stationed"}, "(4, -2)", 0.0) == "Searching the site at (4, -2)", "exploring army")


func _test_bridge() -> void:
	var data := {"bridge": {
		"stages": [{"name": "Foundation Stones", "story": "Old stones.", "cost": {"wood": 100, "stone": 200, "grain": 0, "iron": 0}, "embers": 1, "quests": [{"kind": "site", "story": "Bring a relic."}]}],
		"quests": {"site": {"name": "Bring back a relic"}},
	}}
	var bridge := {"stage": 0, "status": "open", "donated": {"wood": 100, "stone": 50}, "embers": 0, "quests": {}}
	_check(BridgeText.title(data, bridge) == "Stage 1 of 1: Foundation Stones", "bridge title")
	_check(BridgeText.progress(data, bridge) == "Wood 100 / 100, Stone 50 / 200, Ember 0 / 1", "bridge progress: %s" % BridgeText.progress(data, bridge))
	_check(BridgeText.missing(data, bridge).stone == 150 and BridgeText.embers_missing(data, bridge) == 1, "bridge missing")
	_check(BridgeText.quests(data, bridge) == [[false, "Bring back a relic", "Bring a relic."]], "bridge quests")
	_check(BridgeText.title(data, {"status": "complete", "stage": 1}) == "The Kalinov Bridge stands", "bridge done")


func _test_run() -> void:
	var data := {"bridge": {"endings": {"won": {"title": "The Kalinov Bridge holds", "story": "…"}, "lost": {"title": "The Holy City has fallen", "story": "…"}}}}
	_check(not RunText.is_over({"status": "running"}) and RunText.is_over({"status": "lost"}), "run over")
	_check(RunText.ending(data, {"status": "won"}).title == "The Kalinov Bridge holds", "run ending")
	_check(RunText.ending(data, {"status": "running"}).is_empty(), "no ending while running")
	var now := TimeUtil.parse_iso("2026-01-01T00:00:00.000Z")
	_check(RunText.ritual_line({"status": "running", "ritualAt": null}, now) == "", "no ritual yet")
	data.bridge.endings.lesser = {"title": "The city holds", "story": "…"}
	data.events = {"blessings": {"patrons": {"perun": {"god": "Perun", "name": "Perun's thunder", "story": "…", "effects": {"attack.all": 0.1}}}}}
	_check(RunText.patron_line(data, {"patron": "perun"}) == "Patron of the run: Perun's thunder (+10% attack)", "the run's patron: %s" % RunText.patron_line(data, {"patron": "perun"}))
	_check(RunText.patron_line(data, {"patron": null}) == "", "no patron yet")
	_check(RunText.badge_art("count", 3, 2) == ["badge/count_3", "badge/swords_2"], "a crowned eagle with two swords")
	_check(RunText.badge_art("duke", 0, 2) == ["badge/duke_0"], "a red stamp has no swords")
	_check(RunText.badge_art("emperor", 1, 0) == ["badge/baron_1"], "an unknown title falls back")
	for id in RunText.badge_art("marquess", 2, 1):
		_check(Art.has(id), "badge art %s" % id)
	_check(RunText.grade_of({"status": "lost", "grade": null}) == 0 and RunText.grade_of({"status": "won", "grade": null}) == 1 and RunText.grade_of({"status": "won", "grade": 3}) == 3, "grades")
	data.bridge.oaths = {"list": {"unbroken": {"name": "No village falls"}, "holy_ground": {"name": "The Holy City untouched"}}}
	_check(RunText.oath_lines(data, ["unbroken", "holy_ground"], ["unbroken"]) == PackedStringArray(["✓ No village falls", "✗ The Holy City untouched"]), "oaths kept and broken")
	_check(RunText.oath_lines(data, ["unbroken"], null) == PackedStringArray(["○ No village falls"]), "oaths sworn")
	_check(RunText.moment_line({"kind": "stronghold", "front": "north", "accountId": 2}, {2: "Mila"}) == "Mila sacked the north's stronghold", "a chronicle line")
	_check(RunText.moment_line({"kind": "stage", "day": 12.5, "name": "The Oak Piers"}, {}) == "Day 12.5: The Oak Piers raised", "a stage in the chronicle")
	_check(RunText.tally_line({"first_defense": 3, "field_victory": 2, "vault": 4000}) == "5 hordes held · 4000 sent to the vault", "a member's deeds: %s" % RunText.tally_line({"first_defense": 3, "field_victory": 2, "vault": 4000}))
	var works_data := {"horde": {"holyCity": {"works": {"minStages": 1, "walls": {"cost": {"wood": 100, "stone": 200, "grain": 0, "iron": 10}, "costGrowth": 2.0, "hours": 8, "hoursGrowth": 1.5}}}}}
	var walls := WorksText.cost(works_data, "walls", 2, 2.0)
	_check(walls.cost == {"wood": 200, "stone": 400, "grain": 0, "iron": 20} and is_equal_approx(walls.seconds, 8.0 * 1.5 * 3600.0 / 2.0), "a work's second level")
	_check(WorksText.cost_line(walls.cost) == "Wood 200, Stone 400, Iron 20", "a work's cost: %s" % WorksText.cost_line(walls.cost))
	_check(WorksText.level({"levels": {"walls": 2}}, "walls") == 2 and WorksText.level({}, "fire") == 0, "work levels")
	var queued := {"levels": {"walls": 1}, "queue": [{"work": "walls", "level": 2, "until": "x"}, {"work": "fire", "level": 1, "until": "y"}]}
	_check(WorksText.queue(queued).size() == 2 and WorksText.planned_level(queued, "walls") == 2 and WorksText.planned_level(queued, "hall") == 0, "the works' queue")
	_check(WorksText.queue({"building": {"work": "fire", "level": 1, "until": "x"}}).size() == 1, "an older world's one work being raised")
	_check(not WorksText.open(works_data, {"stage": 0}) and WorksText.open(works_data, {"stage": 1}), "the works open with the first stage")
	_check(WorksText.affordable({"wood": 200, "stone": 400, "grain": 0, "iron": 20}, walls.cost) and not WorksText.affordable({"wood": 199}, walls.cost), "the vault holds it, or not")
	data.bridge.blackMoon = {"omens": [{"daysLeft": 42, "title": "A moon foretold"}, {"daysLeft": 7, "title": "Seven nights"}, {"daysLeft": 1, "title": "The last night"}]}
	_check(RunText.ending(data, {"status": "won", "victory": "lesser"}).title == "The city holds", "the lesser victory")
	var moon := {"status": "running", "ritualAt": null, "speed": 2.0, "blackMoonAt": "2026-01-03T00:00:00.000Z"}
	_check(RunText.black_moon_line(moon, now).begins_with("The Black Moon rises in"), "black moon countdown")
	_check(is_equal_approx(RunText.black_moon_days(moon, now), 4.0), "black moon in game days: %s" % RunText.black_moon_days(moon, now))
	_check(RunText.last_omen(data, moon, now).title == "Seven nights", "the latest omen")
	_check(RunText.black_moon_line({"status": "running", "ritualAt": "2026-01-02T00:00:00.000Z", "blackMoonAt": "2026-01-03T00:00:00.000Z"}, now) == "", "no countdown once the night is called")
	data.bridge.ritualNight = {"chooseHours": 24, "minLeadHours": 1, "watches": {"dusk": {"atHours": 0}, "midnight": {"atHours": 8}, "dawn": {"atHours": 16}}}
	var night := {"status": "running", "speed": 2.0, "ritualAt": "2026-01-01T03:00:00.000Z", "ritualCalledAt": "2026-01-01T00:00:00.000Z", "ritualWatch": "called"}
	var times := RunText.watch_times(data, night)
	_check(times.size() == 3 and times[1][0] == "midnight" and is_equal_approx(times[1][1] - times[0][1], 4.0 * 3600.0), "the watches at world speed")
	var hours := RunText.ritual_hours(data, night, now)
	_check(not hours.is_empty() and hours[0] >= now + 1800.0 and hours[-1] <= now + 12.0 * 3600.0 and hours.size() <= 24, "hours to choose: %d" % hours.size())
	night.ritualWatch = "midnight"
	_check(RunText.ritual_hours(data, night, now).is_empty(), "no hour to choose once it has begun")
	_check(RunText.ritual_line(night, now + 5.0 * 3600.0) == "Ritual Night · the midnight watch", "the watch it has reached")
	_check(RunText.ritual_line({"status": "running", "ritualAt": "2026-01-01T02:00:00.000Z"}, now).begins_with("Ritual Night · in"), "ritual countdown: %s" % RunText.ritual_line({"status": "running", "ritualAt": "2026-01-01T02:00:00.000Z"}, now))
	_check(RunText.ritual_line({"status": "running", "ritualAt": "2025-12-31T23:00:00.000Z"}, now) == "Ritual Night", "ritual under way")
	var run := {"days": 12.5, "wavesBeaten": 9, "wavesFaced": 11, "battlesWon": 14, "campsCleared": 3, "sitesExplored": 4, "scrolls": 2, "villagesFounded": 5, "villagesLost": 1}
	var lines := RunText.stats(run)
	_check(lines[0] == "Lasted %s" % TimeUtil.format_duration(12.5 * 86400.0) and lines[1] == "Hordes beaten: 9 of 11", "run stats: %s" % lines)
	_check(RunText.stats({"days": 3.0, "wavesBeaten": 0, "wavesFaced": 0, "battlesWon": 0, "campsCleared": 0, "sitesExplored": 0, "scrolls": 0, "villagesFounded": 1, "villagesLost": 0}, 24.0)[0] == "Lasted %s" % TimeUtil.format_duration(3.0 * 3600.0), "a run's length in real time")
	_check(RunText.member_line({"displayName": "Mila", "villages": 3, "villagesLost": 1}) == "Mila: 3 villages, 1 lost", "member line")
	_check(RunText.member_line({"displayName": "Rusa", "villages": 1, "villagesLost": 0}) == "Rusa: 1 village", "member line one")


func _test_clans() -> void:
	var data := {
		"clans": {"clans": {"rys": {"name": "Rod Rysa", "animal": "Lynx", "best": "Wood", "weakness": "Slower research", "unique": {"unit": "forest_archer"}}}},
		"units": {"units": {"forest_archer": {"name": "Forest Archer", "clan": "rys"}}},
		"buildings": {"buildings": {}},
	}
	_check(ClanText.title(data, "rys") == "Rod Rysa (Lynx)", "clan title")
	_check(ClanText.title(data, null) == "No clan", "no clan")
	_check(ClanText.perks(data, "rys") == "Best at: Wood · Weakness: Slower research · Own: Forest Archer (unit)", "clan perks: %s" % ClanText.perks(data, "rys"))
	_check(ClanText.allowed({"name": "Spearman"}, {}), "common unit allowed")
	_check(not ClanText.allowed({"clan": "rys"}, {"clan.sokol": 1}), "other clan's unit hidden")
	_check(ClanText.allowed({"clan": "rys"}, {"clan.rys": 1}), "own clan's unit allowed")
	_check(FieldRules.fort_cost({"field": {"fort": {"cost": {"wood": 600, "stone": 900}}}}, {"fortCost": 0.3}) == {"wood": 780, "stone": 1170}, "fort cost by clan")


func _test_delegation() -> void:
	var now := TimeUtil.parse_iso("2026-01-01T00:00:00.000Z")
	var delegations := [{"ownerAccountId": 1, "delegateAccountId": 2, "since": "2025-12-31T00:00:00.000Z", "until": "2026-01-02T00:00:00.000Z"}]
	_check(DelegationText.commands(delegations, 1, 1, now), "owner commands")
	_check(DelegationText.commands(delegations, 1, 2, now), "delegate commands")
	_check(not DelegationText.commands(delegations, 1, 3, now), "others don't")
	_check(not DelegationText.commands(delegations, 1, 2, now + 2 * 86400), "hand-over runs out")
	_check(DelegationText.owners_for(delegations, 2, now) == [1], "owners for delegate")
	var e := {"ownerAccountId": 1, "delegateAccountId": 2, "villageId": 7, "action": "queued a build", "at": "2026-01-01T00:00:00.000Z"}
	_check(DelegationText.entry(e, {1: "Mila", 2: "Goran"}, {7: "Mila's village"}) == "Goran (for Mila) queued a build in Mila's village", "delegation entry")


func _test_george_bar() -> void:
	_check(is_equal_approx(GeorgeBar.new(4.75, 9.5).ratio, 0.5), "george bar: half the costs raised, half way")
	_check(GeorgeBar.new(20.0, 9.5).ratio == 1.0 and GeorgeBar.new(0.0, 0.0).ratio == 1.0, "george bar: costs met (or none), he reaches the dragon")
	_check(GeorgeBar.new(-3.0, 9.5).ratio == 0.0, "george bar: never behind the start")
	for id in ["ui/george", "ui/dragon"]:
		_check(Art.texture(id) != null, "george bar: art %s" % id)


func _test_sound_cues() -> void:
	var now := 1_000_000.0
	var soon := Time.get_datetime_string_from_unix_time(int(now + 600), false) + "Z"
	var later := Time.get_datetime_string_from_unix_time(int(now + 7200), false) + "Z"
	var waves := [
		{"id": 1, "status": "marching", "targetVillageId": 5, "arrivesAt": later},
		{"id": 2, "status": "marching", "targetVillageId": 9, "arrivesAt": soon},
		{"id": 3, "status": "spawning", "targetVillageId": null},
	]
	_check(SoundCues.incoming(waves, [5]) == [1], "sound: hordes marching on my villages")
	_check(not SoundCues.threatened(waves, [5], now), "sound: a horde two hours off is not near")
	_check(SoundCues.threatened(waves, [9], now), "sound: a horde ten minutes off is near")
	_check(SoundCues.threatened([{"id": 4, "status": "battling", "targetVillageId": 5}], [5], now), "sound: a battle at my village is near")
	_check(not SoundCues.threatened([{"id": 4, "status": "battling", "targetVillageId": 6}], [5], now), "sound: someone else's battle is not")
	_check(SoundCues.track("map", "running", false) == "map", "sound: calm map music")
	_check(SoundCues.track("village", "running", true) == "threat", "sound: tense music when a horde is near")
	_check(SoundCues.track("battle", "running", true) == "battle", "sound: battle music on the battle map")
	_check(SoundCues.track("battle", "won", false) == "won", "sound: the run's ending wins out")
	_check(SoundCues.new_hordes([1], [1, 2]) == [2], "sound: a horn for each new horde")
	_check(SoundCues.new_hordes([1, 2], [2]).is_empty(), "sound: no horn when a horde is gone")


func _test_chat() -> void:
	var game: Node = root.get_node("Game")
	var now := TimeUtil.parse_iso("2026-06-01T10:05:00.000Z")
	var message := {"id": 3, "accountId": 7, "name": "Ana", "body": "Hold the ford!", "at": "2026-06-01T10:00:00.000Z"}
	_check(ChatText.header(message, false, now).begins_with("Ana · "), "chat: a message is headed by its writer")
	_check(ChatText.header(message, true, now).begins_with("You · "), "chat: your own says You")
	# Another's message is unread; one already there or your own is not counted.
	game.world = {"id": 9}
	game.set_chat(9, [], 0, 0)
	game.add_chat(9, message)
	game.add_chat(9, message)
	_check(game.chat.size() == 1 and game.chat_unread == 1, "chat: a message arrives once, unread")
	game.add_chat(8, {"id": 4, "accountId": 7, "name": "Ana", "body": "x", "at": message.at})
	_check(game.chat.size() == 1, "chat: another world's message is ignored")
	game.read_chat(3)
	_check(game.chat_unread == 0 and game.chat_last_read == 3, "chat: read up to the newest")
	game.world = {}


func _difference(a: Variant, b: Variant, path: String) -> String:
	if (a is int or a is float) and (b is int or b is float):
		return "" if absf(float(a) - float(b)) <= 1e-9 * maxf(1.0, absf(float(b))) else "%s: %s != %s" % [path, a, b]
	if a is Dictionary and b is Dictionary:
		for key in b:
			if not a.has(key):
				return "%s.%s missing" % [path, key]
			var d := _difference(a[key], b[key], "%s.%s" % [path, key])
			if d != "":
				return d
		for key in a:
			if not b.has(key):
				return "%s.%s extra" % [path, key]
		return ""
	if a is Array and b is Array:
		if a.size() != b.size():
			return "%s: %d items != %d" % [path, a.size(), b.size()]
		for i in a.size():
			var d := _difference(a[i], b[i], "%s[%d]" % [path, i])
			if d != "":
				return d
		return ""
	if a is String and b is String:
		return "" if a == b else "%s: %s != %s" % [path, a, b]
	if a == null and b == null:
		return ""
	if typeof(a) == typeof(b) and a == b:
		return ""
	return "%s: %s != %s" % [path, a, b]


func _test_onboarding_almanac() -> void:
	var data := {"onboarding": {"steps": [
		{"id": "build", "title": "Raise a building", "how": ["Tap Village.", "Tap a plot."], "reward": {"wood": 150, "stone": 0, "grain": 100, "iron": 0}},
		{"id": "train", "title": "Train defenders", "reward": {"wood": 0, "stone": 0, "grain": 0, "iron": 50}},
	]}}
	_check(OnboardingText.next_step(data, {"onboarding": {}}).id == "build", "first step")
	_check(OnboardingText.next_step(data, {"onboarding": {"build": "x"}}).id == "train", "next step")
	var gift := {"id": "gift", "title": "Gift a teammate", "how": ["Send it to a teammate."], "solo": {"title": "Fill the vault", "how": ["Send it to the vault."]}}
	_check(OnboardingText.worded(gift, true).title == "Fill the vault" and OnboardingText.worded(gift, true).id == "gift", "a solo world words a step its own way")
	_check(OnboardingText.worded(gift, false).title == "Gift a teammate", "a group's world keeps the step's words")
	_check(OnboardingText.next_step(data, {"onboarding": {"build": "x", "train": "y"}}).is_empty(), "all done")
	_check(OnboardingText.progress(data, {"onboarding": {"build": "x"}, "onboardingClaimed": {"build": "x"}}) == "Getting started 1 of 2", "progress counts claims")
	_check(OnboardingText.progress(data, {"onboarding": {"build": "x"}}) == "Getting started 0 of 2", "not claimed yet")
	var waiting := {"onboarding": {"train": "x"}, "onboardingClaimed": {}}
	_check(OnboardingText.current(data, waiting).id == "train" and OnboardingText.claimable(waiting, data.onboarding.steps[1]), "a reward waits")
	_check(OnboardingText.current(data, {"onboarding": {"train": "x"}, "onboardingClaimed": {"train": "x"}}).id == "build", "back to the next step")
	_check(OnboardingText.how(data.onboarding.steps[0]) == PackedStringArray(["1. Tap Village.", "2. Tap a plot."]), "how-to lines")
	_check(OnboardingText.reward(data.onboarding.steps[0]) == "Reward: Wood 150, Grain 100", "reward")
	data.onboarding.chains = [{"id": "defence", "title": "Hold the line", "steps": [{"id": "walls", "title": "Raise the walls"}], "finale": {}}]
	var early := {"onboarding": {"build": "x", "walls": "x"}, "onboardingClaimed": {"build": "x"}}
	_check(OnboardingText.current(data, early).id == "train", "a later chain's step waits for its chain")
	var opened := {"onboarding": {"build": "x", "train": "x", "walls": "x"}, "onboardingClaimed": {"build": "x", "train": "x", "finale": "x"}}
	_check(OnboardingText.current(data, opened).id == "walls" and OnboardingText.progress(data, opened) == "Hold the line 0 of 1", "the next chain opens: %s" % OnboardingText.progress(data, opened))
	_check(OnboardingText.chain_of(data, "walls").finaleKey == "finale:defence", "a chain's finale key")
	opened.onboardingClaimed["finale:defence"] = "x"
	_check(OnboardingText.current(data, opened).is_empty(), "every chain over")
	var full := {
		"units": {"units": {"spearman": {"name": "Spearman", "family": "infantry", "building": "barracks", "requiresLevel": 1, "attack": 20, "defense": 40, "health": 285, "speed": 5, "carry": 40, "upkeepPerHour": 1}}},
		"buildings": {"buildings": {"barracks": {"name": "Barracks", "kind": "center", "maxLevel": 10}}},
		"battle": {"stances": {"offensive": {"name": "Offensive", "attack": 1.2, "defense": 0.85, "retreatAt": 0.45, "charge": true}}, "counters": {"infantry": {"cavalry": 1.5}}},
	}
	var units := AlmanacText.entries(full, "Units")
	_check(units[0][0] == "Spearman" and units[0][1].begins_with("Infantry · attack 20 · defense 40 · health 285"), "almanac unit: %s" % units[0][1])
	_check(AlmanacText.entries(full, "Buildings")[0][1] == "Building in the village · up to level 10", "almanac building")
	var stances := AlmanacText.entries(full, "Stances")
	_check(stances[0][1] == "attack ×1.20 · defense ×0.85 · breaks at 45% losses · charges in the opening round", "almanac stance: %s" % stances[0][1])
	_check(stances[1][0] == "To the last man" and stances[1][1].ends_with("passes 100%."), "almanac last stand: %s" % stances[1][1])
	_check(stances[2][1] == "Infantry beat cavalry (×1.5)", "almanac counters")


func _test_art() -> void:
	_check(Art.ids().size() >= 40, "art manifest read: %d ids" % Art.ids().size())
	# The almanac's tabs and entries show pictures that exist.
	var real := BundledData.load_data()
	var no_picture := []
	for section in AlmanacText.SECTIONS:
		if not Art.has(AlmanacText.ART[section]):
			no_picture.append(AlmanacText.ART[section])
		for entry in AlmanacText.entries(real, section):
			if entry.size() > 2 and entry[2] != "" and not Art.has(entry[2]):
				no_picture.append(entry[2])
	_check(no_picture.is_empty(), "almanac pictures exist: %s" % [no_picture])
	_check(AlmanacText.entries(real, "Units").all(func(entry: Array) -> bool: return entry[2] != ""), "every unit has its picture")
	# Side tabs are pictures of the size asked, the open one pressed.
	var column := UI.side_tabs([["a", "unit/spearman", "A"], ["b", "icon/map", "B"]], "b", func(_key: String) -> void: pass, 64.0)
	var tab: Button = column.get_child(0)
	_check(tab.custom_minimum_size == Vector2(64, 64) * UiTheme.text_scale and tab.tooltip_text == "A" and not tab.disabled and column.get_child(1).disabled, "side tabs sized and open")
	column.free()
	var missing := []
	for id in Art.ids():
		if Art.texture(id) == null and not id in Art.OPTIONAL:
			missing.append(id)
	_check(missing.is_empty(), "every art id loads: %s" % [missing])
	_check(Art.has("brand/logo") and Art.has("brand/emblem") and Art.has("ui/hero") and Art.has("ui/wood"), "the brand, the start painting and the wood")
	for terrain in ["plains", "forest", "hills", "mountain", "swamp", "lake", "holy_city", "ocean", "dark_forest", "ice", "steppe", "hallowed"]:
		_check(Terrain.COLORS.has(terrain) and Terrain.HEIGHTS.has(terrain), "ground for %s" % terrain)
		for kind in MapFeatures.FEATURES.get(terrain, []):
			_check(Art.has(kind[0]), "%s on %s" % [kind[0], terrain])
	_check(Art.texture("no/such") == null, "missing art is null")
	# The map's features are drawn in strips: every grid edge once, every
	# feature in one strip, the strips top to bottom.
	var features := MapFeatures.new()
	var flower := {Vector2i.ZERO: "forest"}
	for n in HexMath.neighbors(Vector2i.ZERO):
		flower[n] = "plains"
	features.build(flower, 48.0, {})
	var edges := 0
	var placed := 0
	var last_y := -INF
	var ordered := true
	for strip in features.get_children():
		edges += strip.grid.size() / 2
		placed += strip.placed.size()
		for entry in strip.placed:
			ordered = ordered and float(entry[0]) >= last_y
			last_y = float(entry[0])
	_check(edges == 30, "seven hexes: 30 grid edges, each once (%d)" % edges)
	_check(placed == features._placed.size() and placed > 0, "every feature in a strip")
	_check(ordered, "strips run top to bottom, back to front")
	features.free()
	_check(Art.settlement_id(1) == "settlement/village_1" and Art.settlement_id(2) == "settlement/village_1", "hall 1-2: stage 1")
	_check(Art.settlement_id(5) == "settlement/village_3" and Art.settlement_id(10) == "settlement/village_5", "hall 5: stage 3, hall 10: stage 5")
	_check(Art.settlement_id(0) == "settlement/village_1" and Art.settlement_id(14) == "settlement/village_5", "stages clamp")
	_check(ArmyText.main_unit({"units": {"spearman": 4, "archer": 9, "scout": 1}}) == "archer", "army's main unit")
	_check(ArmyText.main_unit({"units": {}}) == "", "empty army")
	_check(Art.building_id("barracks", 1) == "building/barracks_1" and Art.building_id("barracks", 4) == "building/barracks_2" and Art.building_id("barracks", 8) == "building/barracks_3", "building stages")
	_check(Art.building_id("farm", 10, true) == "field/farm_3", "field stages")
	var missing_art := []
	for b in ["elder_hall", "storehouse", "barracks", "scout_lodge", "caravan_yard", "settlers_lodge", "academy", "granary_temple", "stone_redoubt", "longhouse_hall"]:
		for level in [1, 5, 10]:
			if not Art.has(Art.building_id(b, level)):
				missing_art.append(Art.building_id(b, level))
	for f in ["woodcutter", "quarry", "farm", "iron_mine"]:
		if not Art.has(Art.building_id(f, 2, true)):
			missing_art.append(f)
	for material in ["wood", "timber", "stone", "fortress"]:
		if not Art.has(Art.building_id("wall", 1, false, material)):
			missing_art.append(material)
	var root := ProjectSettings.globalize_path("res://").path_join("../data")
	var fronts: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(root.path_join("enemies.json"))).fronts
	for front in fronts:
		for unit in fronts[front].units:
			if not Art.has("unit/" + unit):
				missing_art.append("unit/" + unit)
	for b in ["archer_tower", "gate_tower", "ballista", "murder_holes", "ditch", "watchtower"]:
		for level in [1, 5, 10]:
			if not Art.has(Art.building_id(b, level)):
				missing_art.append(Art.building_id(b, level))
	_check(missing_art.is_empty(), "art for every village building, wall material and enemy unit: %s" % [missing_art])
	var theme := UiTheme.build()
	var panel := theme.get_stylebox("panel", "PanelContainer")
	_check(panel is Parchment and Art.texture("ui/parchment") != null, "sheets are torn parchment")
	var open_tab := theme.get_stylebox("disabled", "TabButton")
	_check(open_tab is StyleBoxFlat and (open_tab as StyleBoxFlat).border_width_bottom == 4 and (open_tab as StyleBoxFlat).border_color == UiTheme.MADDER, "open tab underlined in madder")
	_check(theme.get_stylebox("focus", "Button") is StyleBoxFlat, "keyboard focus is visible")
	_check(theme.get_stylebox("normal", "Primary") is StyleBoxFlat, "a gold primary button")
	_check(theme.get_font("font", "Heading") != null and theme.default_font != null, "fonts loaded")
	var heading_font := theme.get_font("font", "Heading")
	_check(heading_font.has_char("Č".unicode_at(0)) and heading_font.has_char("ђ".unicode_at(0)), "heading font covers Serbian")
	_check(UI.costs({"wood": 320, "stone": 0, "grain": 5, "iron": 1}).contains("[img=30]res://art/generated/resource/wood.svg[/img] 320"), "costs with icons")
	var flat := StyleBoxFlat.new()
	_check(UiTheme.frame("no/such", 64, 16, 10, flat) == flat, "the vector style without the art")
	_check(UiTheme.frame("icon/map", 64, 16, 10, flat) is FrameStyle, "art replaces the style")


func _test_battle_story() -> void:
	var data := {
		"units": {"units": {"spearman": {"name": "Spearman", "family": "infantry"}, "archer": {"name": "Archer", "family": "archers"}}},
		"enemies": {"fronts": {"north": {"units": {"grey_wolf": {"name": "Grey Wolf", "family": "cavalry"}}}}},
	}
	var battle := {
		"id": 3, "status": "defended", "attackerStance": "offensive", "villageId": 1,
		"attackerInitial": {"grey_wolf": 40}, "defenderInitial": {"spearman": 20, "archer": 10},
		"rounds": [
			{"round": 1, "attackerLosses": {"grey_wolf": 12}, "defenderLosses": {"spearman": 3}},
			{"round": 2, "attackerLosses": {"grey_wolf": 20}, "defenderLosses": {"archer": 1}, "joined": [{"armyId": 9, "villageId": 2, "orders": "pincer", "units": {"spearman": 5}, "bonus": 0.2}]},
		],
	}
	var start := BattleStory.units_at(battle, 0)
	var after := BattleStory.units_at(battle, 2)
	_check(start.attacker.grey_wolf == 40 and start.defender.spearman == 20, "battle: the start")
	_check(after.attacker.grey_wolf == 8 and after.defender.spearman == 22 and after.defender.archer == 9, "battle: losses and help after two rounds")
	var squads := BattleStory.squads(data, start.defender, after.defender)
	_check(squads.size() == 2 and squads[0].unit == "spearman" and squads[1].unit == "archer", "squads front to back by family")
	_check(BattleStory.per_block({"grey_wolf": 40}) == 5 and BattleStory.squads(data, start.attacker, after.attacker)[0].alive == 2, "blocks of five wolves, two left")
	_check(BattleStory.units_text(data, {"grey_wolf": 2, "spearman": 1}) == "2 Grey Wolves and 1 Spearman", "unit list in words")
	_check(BattleStory.plural("Spearman", 3) == "Spearmen", "plural men")
	var ctx := {"place": "Vesna's village", "enemy": "the Monsters of the North", "village_name": func(_id: Variant) -> String: return "Mila's village"}
	_check(BattleStory.opening(data, battle, ctx).begins_with("The Monsters of the North came on, offensive, with 40 Grey Wolves."), "battle opening")
	var two := BattleStory.narrate(data, battle, 2, ctx)
	_check(two.contains("Help from Mila's village struck from behind with 5 Spearmen (+20%)") and two.contains("20 Grey Wolves fell") and two.ends_with("The field is ours."), "round two told: %s" % two)
	_check(BattleStory.narrate(data, battle, 3, ctx) == "", "no third round")
	# A siege run out of rounds: the walls fall and the fight goes on in the open.
	var siege := battle.duplicate(true)
	siege.status = "ongoing"
	siege.rounds[1]["wallsFell"] = true
	_check(BattleStory.narrate(data, siege, 2, ctx).contains("the siege is over, the battle goes on in the open."), "walls fall in a siege")
	_check(not BattleStory.narrate(data, siege, 1, ctx).contains("the siege is over"), "walls stand before")
	# Run down as they fled: theirs and ours.
	var routed := battle.duplicate(true)
	routed.rounds[1]["rout"] = {"side": "attacker", "lost": {"grey_wolf": 4}}
	_check(BattleStory.narrate(data, routed, 2, ctx).contains("we cut down 4 Grey Wolves as they ran."), "their rout told")
	routed.rounds[1]["rout"] = {"side": "defender", "lost": {"spearman": 2}}
	_check(BattleStory.narrate(data, routed, 2, ctx).contains("Our line broke, and 2 Spearmen were cut down as we fled."), "our rout told")


func _test_leaders() -> void:
	var chief := {"id": 4, "front": "east", "title": "Khan Konchak", "level": 5, "status": "alive", "woundedUntil": null,
		"battles": 3, "wins": 2, "losses": 1, "razed": 1, "kills": 14, "grudgeVillageId": 7,
		"effects": {"attack": 0.08, "defense": 0.0, "nerve": 0.06, "loot": 0.24}, "diedAt": null}
	_check(LeaderText.name_line(chief) == "Khan Konchak · level 5", "leader name line")
	_check(LeaderText.record(chief) == "3 battles: 2 won, 1 lost · 1 village razed · 14 of ours slain", "leader record")
	_check(LeaderText.effects(chief) == "+8% attack, holds 6% longer, +24% plunder", "leader effects")
	_check(LeaderText.state(chief, 0.0) == "Ready to ride", "leader ready")
	var data := {"leaders": {"grudge": {"attack": 0.15}}}
	_check(LeaderText.grudge(data, chief, func(_id: Variant) -> String: return "Vesna's village") == "Swore revenge on Vesna's village (+15% attack there)", "leader grudge")
	var battle := {"status": "defended", "endedAt": "2030-01-01T10:00:00.000Z"}
	_check(LeaderText.after_battle(chief, battle, "Vesna's village") == "Khan Konchak fled the field wounded, swearing revenge on Vesna's village.", "leader fled")
	var dead := chief.duplicate()
	dead.status = "dead"
	dead.diedAt = "2030-01-01T10:00:00.000Z"
	_check(LeaderText.after_battle(dead, battle, "x") == "Khan Konchak fell with the last of them.", "leader fell")
	_check(LeaderText.after_battle(chief, {"status": "raided"}, "x") == "Khan Konchak rode on, prouder.", "leader won")


func _test_translation() -> void:
	var before := TranslationServer.get_locale()
	TranslationServer.set_locale("sr_Latn")
	_check(UI.t("Play as guest") == "Igraj kao gost", "Serbian: %s" % UI.t("Play as guest"))
	_check(UI.tn("%d player", "%d players", 1) == "%d igrač" and UI.tn("%d player", "%d players", 3) == "%d igrača" and UI.tn("%d player", "%d players", 5) == "%d igrača", "Serbian plurals")
	_check(UI.t("{name} the Hungry").replace("{name}", "Mara") == "Mara Gladni", "data strings translated")
	TranslationServer.set_locale("en")
	_check(UI.t("Play as guest") == "Play as guest", "English is the source")
	TranslationServer.set_locale(before)


## Front maps (server/src/sim/frontMap.ts): routes tapped out, leg hours.
func _test_season_clock() -> void:
	var data := {"seasons": {"dayHours": 24, "order": ["spring", "summer", "autumn", "winter"], "seasons": {"spring": {"name": "Spring"}}}}
	# Started at 15:30 in Belgrade (UTC+2), as the server's seasons-clock test.
	var start := TimeUtil.parse_iso("2026-06-01T13:30:00Z")
	var world := {"startedAt": "2026-06-01T13:30:00Z", "speed": 1, "clockUtcOffset": 120}
	var spring := SeasonText.at(data, world, start + 3600.0)
	_check(spring.season == "spring" and is_equal_approx(float(spring.endsAt), TimeUtil.parse_iso("2026-06-02T22:00:00Z")), "a short first day: a long spring, to midnight the day after: %s" % spring)
	_check(SeasonText.at(data, world, TimeUtil.parse_iso("2026-06-02T22:00:00Z")).season == "summer", "summer at midnight")
	_check(SeasonText.at(data, world, TimeUtil.parse_iso("2026-06-05T22:30:00Z")).season == "spring", "a season a day after that")
	var midnight := {"startedAt": "2026-06-01T22:00:00Z", "speed": 1, "clockUtcOffset": 120}
	var whole := SeasonText.at(data, midnight, TimeUtil.parse_iso("2026-06-01T23:00:00Z"))
	_check(whole.season == "spring" and is_equal_approx(float(whole.endsAt), TimeUtil.parse_iso("2026-06-02T22:00:00Z")), "started at midnight: a spring of one day: %s" % whole)
	_check(SeasonText.time_left(data, world, start) == "", "no countdown on the long spring's first day: %s" % SeasonText.time_left(data, world, start))
	var last_day := TimeUtil.parse_iso("2026-06-02T12:30:00Z")
	_check(SeasonText.time_left(data, world, last_day) == "09:30", "on its last day, to the host's midnight: %s" % SeasonText.time_left(data, world, last_day))
	var fast := {"startedAt": "2026-06-01T13:30:00Z", "speed": 2, "clockUtcOffset": 120}
	var quick := SeasonText.at(data, fast, start + 3600.0)
	_check(quick.season == "spring" and is_equal_approx(float(quick.endsAt), start + 12 * 3600.0), "a faster world's seasons run from its start: %s" % quick)
	_check(SeasonText.at(data, fast, start + 13 * 3600.0).season == "summer", "and are as short as its days")
	_check(SeasonText.time_left(data, fast, start + 6 * 3600.0) == "06:00", "its countdown is in real time: %s" % SeasonText.time_left(data, fast, start + 6 * 3600.0))
	_check(SeasonText.line(data, world, last_day).ends_with(" · 09:30") and not SeasonText.line(data, world, start).contains("·"), "the line: %s / %s" % [SeasonText.line(data, world, start), SeasonText.line(data, world, last_day)])


func _test_safe_area() -> void:
	var none := SafeArea.insets(null)
	_check(none.top == 0.0 and none.bottom == 0.0 and none.left == 0.0 and none.right == 0.0, "no cutouts off a phone")
	SafeArea.override = {"top": 48.0}
	var notched := SafeArea.insets(null)
	SafeArea.override = {}
	_check(notched.top == 48.0 and notched.bottom == 0.0, "a phone's cutout keeps the top clear: %s" % notched)


func _test_front_maps() -> void:
	var data := BundledData.load_data()
	# Two lanes, two rows: 0 1 in the first row, 2 3 behind; a fort at 3.
	var map := {"front": "east", "lanes": 2, "rows": 2, "number": 0, "day": 1,
		"cells": [{"id": 0, "lane": 0, "row": 0, "band": 1, "known": true, "kind": null},
			{"id": 1, "lane": 1, "row": 0, "band": 1, "known": true, "kind": "camp", "wallTier": 0},
			{"id": 2, "lane": 0, "row": 1, "band": 4, "known": false},
			{"id": 3, "lane": 1, "row": 1, "band": 4, "known": true, "kind": "fort", "wallTier": 1}],
		"paths": [{"a": 0, "b": 2, "hours": null, "ford": null}, {"a": 0, "b": 3, "hours": 3, "ford": true},
			{"a": 1, "b": 2, "hours": null, "ford": null}, {"a": 1, "b": 3, "hours": 4, "ford": false}],
		"patrols": [{"id": 0, "path": 3, "units": {"a": 3}, "scouts": 3}]}
	_check(FrontMapRules.path_index(map, 3, 1) == 3 and FrontMapRules.path_index(map, 1, 1) == -1, "a path either way round")
	_check(FrontMapRules.tap(map, [], 3) == [], "a route starts in the first row")
	_check(FrontMapRules.tap(map, [], 1) == [1], "tap a first-row place: the route starts there")
	_check(FrontMapRules.tap(map, [1], 3) == [1, 3], "tap a place joined to the route's end: added")
	_check(FrontMapRules.tap(map, [1, 3], 1) == [1], "tap a place on the route: cut back to it")
	_check(FrontMapRules.tap(map, [1, 3], 3) == [1], "tap the route's end: dropped")
	_check(FrontMapRules.tap(map, [1, 3], 0) == [0], "a first-row place starts afresh: roads only go deeper")
	_check(FrontMapRules.next_cells(map, []) == [0, 1] and FrontMapRules.next_cells(map, [1]) == [2, 3] and FrontMapRules.next_cells(map, [1, 3]).is_empty(), "where a route can go next")
	_check(FrontMapRules.tap(map, [1, 3], 1, 2) == [1, 3] and FrontMapRules.tap(map, [1, 3], 0, 1) == [1, 3], "the places kept stay")
	_check(FrontMapRules.tap(map, [1, 3], 3, 1) == [1] and FrontMapRules.tap(map, [1], 2, 1) == [1, 2], "past them, the route changes")
	var rules: Dictionary = data.enemyLands.frontMap.paths
	var gate := FrontMapRules.gate_hours(data, 1)
	_check(gate > 0.0 and FrontMapRules.gate_hours(data, 0) == 0.0, "a wall's gate takes hours to break: %s" % gate)
	var pace := float(rules.pace)
	_check(is_equal_approx(FrontMapRules.leg_hours(data, map, -1, 1, pace), float(rules.entryHours)), "in from the edge")
	_check(is_equal_approx(FrontMapRules.leg_hours(data, map, 0, 3, pace), 3.0 + float(rules.fordHours) + gate), "a ford and a gate")
	_check(is_equal_approx(FrontMapRules.leg_hours(data, map, 0, 3, pace * 2.0, false), 1.5 + float(rules.fordHours)), "twice as fast, no gate back")
	_check(FrontMapRules.leg_hours(data, map, 1, 2, pace) < 0.0, "a path into fog has no hours")
	var sums := FrontMapRules.route_hours(data, map, [1, 3], pace)
	_check(is_equal_approx(float(sums.in), float(rules.entryHours) + 4.0 + gate) and is_equal_approx(float(sums.out), float(rules.entryHours) + 4.0) and int(sums.fogged) == 0,
		"a route's hours in and out: %s" % [sums])
	_check(int(FrontMapRules.route_hours(data, map, [1, 2], pace).fogged) == 1, "a leg into fog counted")
	_check(FrontMapRules.patrol_on(map, 3).id == 0 and FrontMapRules.patrol_on(map, 0).is_empty(), "a patrol on its path")
	var army := {}
	for unit in data.units.units:
		if data.units.units[unit].family == "scout":
			army[unit] = int(data.enemyLands.frontMap.fog.scoutsPerRow) * 2
			break
	_check(FrontMapRules.rows_seen(data, FrontMapRules.scouts(data, army)) == 2, "scouts see rows deeper")
	_check(FrontMapText.route(data, map, [1, 3], pace, 1.0).contains("1 patrol"), "the route's patrols counted")
	_check(FrontMapText.cell(data, map, 3, 1.0, 0.0).contains("walls tier 1") and FrontMapText.cell(data, map, 2, 1.0, 0.0).begins_with("Fog"), "what a place is")
	var view := FrontMapView.new()
	view.size = Vector2(200, 200)
	view.map = map
	_check(view.custom_minimum_size.y == FrontMapView.height_for(2), "the view is as tall as the rows")
	_check(view.cell_at(view.cell_center(map.cells[3])) == 3 and view.cell_at(Vector2(-50, -50)) == -1, "a tap finds its place")
	view.free()


func _test_walls() -> void:
	var root := ProjectSettings.globalize_path("res://").path_join("../data")
	var data := {"walls": JSON.parse_string(FileAccess.get_file_as_string(root.path_join("walls.json"))),
		"enemies": JSON.parse_string(FileAccess.get_file_as_string(root.path_join("enemies.json"))),
		"buildings": {"village": {"centerSlots": 12, "slotsUnlockedAtStart": 4, "slotsPerHallLevel": 1}}}
	var village := {"levels": {"elder_hall": 1}, "plots": {"w": {"building": "wall", "level": 3}, "t0": {"building": null, "level": 0}, "t1": {"building": null, "level": 0}, "t2": {"building": null, "level": 0}, "c5": {"building": null, "level": 0}, "f0": {"building": "farm", "level": 0}}}
	_check(Rules.open_tower_slots(data, 3) == 2 and Rules.tower_unlock_level(data, 2) == 5, "wall slots open with the walls")
	_check(not Rules.is_locked(data, village, "t1") and Rules.is_locked(data, village, "t2"), "wall slot locks")
	_check(Rules.is_locked(data, village, "c5") and not Rules.is_locked(data, village, "w") and not Rules.is_locked(data, village, "f0"), "other plots lock as before")
	_check(Rules.plot_ids(village) == ["f0", "c5", "w", "t0", "t1", "t2"], "plots in layout order: %s" % [Rules.plot_ids(village)])
	_check(WallText.tier(data, 2) == "Palisade" and WallText.tier(data, 3) == "Timber Rampart" and WallText.tier(data, 8) == "Fortress Walls" and WallText.tier(data, 0) == "", "wall tiers")
	_check(WallText.material(data, 1) == "wood" and WallText.material(data, 6) == "stone" and WallText.material(data, 0) == "", "wall materials")
	_check(WallText.integrity(data, 5, 2) == roundi(120 * 5 * 1.35 * 1.16), "wall integrity by material, with a gate tower: %d" % WallText.integrity(data, 5, 2))
	_check(WallText.capacity(data, 4) == 120, "the walls hold 30 men a level")
	_check(not WallText.moat_water(data, 3) and WallText.moat_water(data, 4), "the moat holds water from level 4")
	_check(WallText.tower_effect(data, "ditch", 1).begins_with("A dry moat with stakes keeps off 5% of the battering and 6% of the climbers"), "moat effect: %s" % WallText.tower_effect(data, "ditch", 1))
	_check(WallText.round_text({"setup": {"wall": {"max": 720}}}, {"wallLeft": 700, "over": 0.25}).ends_with("carried 25% of them onto the walls."), "climbers in the battle story")
	_check(BattleStory.is_engine(data, "siege_tower") and BattleStory.escalade(data, "scaling_ladders") == 8.0 and not BattleStory.is_engine(data, "zealot"), "engines and climbers")
	_check(WallText.tower_effect(data, "watchtower", 2).begins_with("Warns of a horde 2h 00m earlier."), "watchtower effect: %s" % WallText.tower_effect(data, "watchtower", 2))
	# At its last level a tower or wall tells of no next one.
	_check(WallText.tower_effect(data, "ditch", 9).contains("Level 10:") and not WallText.tower_effect(data, "ditch", 10).contains("Level 11"), "a tower at its last level: %s" % WallText.tower_effect(data, "ditch", 10))
	_check(WallText.wall_effect(data, 9).contains("Level 10:") and not WallText.wall_effect(data, 10).contains("Level 11"), "walls at their last level")
	# A Hero's Hall keeps one general, and one more every two levels.
	var heroes := {"heroes": JSON.parse_string(FileAccess.get_file_as_string(root.path_join("heroes.json")))}
	_check(GeneralText.limit(heroes, [1]) == 1 and GeneralText.limit(heroes, [3]) == 2 and GeneralText.limit(heroes, [9]) == 5 and GeneralText.limit(heroes, [1, 2, 0]) == 2, "generals a Hall keeps")
	_check(GeneralText.hall_gives(heroes, 3) == "keeps 2 generals · the hero heals 24% faster", "a Hall's level: %s" % GeneralText.hall_gives(heroes, 3))
	# The warning is in game hours, which pass 10 times faster in a speed-10 world.
	_check(WallText.tower_effect(data, "watchtower", 2, 10.0).begins_with("Warns of a horde 12m 00s earlier."), "watchtower effect at speed 10: %s" % WallText.tower_effect(data, "watchtower", 2, 10.0))
	_check(WallText.round_text({"setup": {"wall": {"max": 720}}}, {"wallLeft": 540}) == "The walls hold: 540 of 720 left." and WallText.round_text({}, {"wallLeft": 0, "breach": true}) == "The walls are breached!", "walls in the battle story")
	# Every village's own outline keeps its plots clear of each other.
	var clear := true
	var differ := false
	for seed in range(0, 200, 7):
		var rects := VillageView.layout(Vector2(1000, 1000), 12, 12, 5, seed)
		var keys := rects.keys()
		for i in keys.size():
			for j in range(i + 1, keys.size()):
				if (rects[keys[i]] as Rect2).intersects(rects[keys[j]]):
					clear = false
					printerr("overlap at seed ", seed, ": ", keys[i], " ", keys[j])
		differ = differ or not (rects["f3"] as Rect2).is_equal_approx(VillageView.layout(Vector2(1000, 1000), 12, 12, 5, 0)["f3"])
	_check(clear, "walls and slots laid out clear of the rest, for any village")
	_check(differ, "each village has its own outline")


## The map's lines drawn in few draws (MapLines, VectorBatch): river edges
## joined into runs, sharp bends rounded, flat shapes gathered into one.
func _test_map_drawing() -> void:
	# An enemy war band as the server sends it ([q, r, atMs] steps): where it
	# is before it sets out, on its road and once there. (Its steps made into
	# dictionaries crashed the exported game, which doesn't check types.)
	var departs := 1_800_000_000.0
	var band := {"departsAt": TimeUtil.to_iso(departs), "path": [[0, 0, 0], [1, 0, 3_600_000], [2, 0, 7_200_000]]}
	var resting := WaveMath.band_progress(band, departs - 600.0)
	_check(resting.get("from") == Vector2i(0, 0) and float(resting.get("t", -1.0)) == 0.0, "a war band rests on its first step before it sets out: %s" % [resting])
	var on := WaveMath.band_progress(band, departs + 5400.0)
	_check(on.get("from") == Vector2i(1, 0) and on.get("to") == Vector2i(2, 0) and is_equal_approx(float(on.get("t", -1.0)), 0.5), "a war band halfway along its second leg: %s" % [on])
	var there := WaveMath.band_progress(band, departs + 9000.0)
	_check(there.get("from") == Vector2i(2, 0) and float(there.get("t", -1.0)) == 1.0, "a war band at the end of its road: %s" % [there])
	_check(WaveMath.band_progress({"departsAt": band.departsAt, "path": []}, departs).is_empty(), "a war band without a road isn't placed")

	var a := PackedVector2Array([Vector2(0, 0), Vector2(5, 1), Vector2(10, 0)])
	var b := PackedVector2Array([Vector2(20, 0), Vector2(15, -1), Vector2(10, 0.2)])
	var c := PackedVector2Array([Vector2(20, 0), Vector2(25, 1), Vector2(30, 0)])
	var apart := PackedVector2Array([Vector2(100, 100), Vector2(110, 100)])
	var runs := MapLines.chain([a, b, c, apart])
	_check(runs.size() == 2, "lines meeting end to end join, whichever way round: %d runs" % runs.size())
	var long: PackedVector2Array = runs[0] if runs[0].size() > runs[1].size() else runs[1]
	_check(long.size() == 7 and long[0].is_equal_approx(Vector2(0, 0)) != long[6].is_equal_approx(Vector2(0, 0)), "a run keeps every point once: %s" % [long])
	# Every edge's points follow on MEANDER_STEPS apart in a run, so the glint
	# finds each edge's corners.
	var edges := []
	for i in 3:
		var line := PackedVector2Array()
		for k in MapLines.MEANDER_STEPS + 1:
			line.append(Vector2(i * 12 + k, 0))
		edges.append(line)
	var joined: PackedVector2Array = MapLines.chain(edges)[0]
	_check(joined.size() == MapLines.MEANDER_STEPS * 3 + 1 and is_equal_approx(fmod(absf(joined[MapLines.MEANDER_STEPS].x), 12.0), 0.0), "edges' corners MEANDER_STEPS apart in a run")
	# A hex corner is rounded off; a gentle bend is left.
	var corner := MapLines.rounded(PackedVector2Array([Vector2(0, 0), Vector2(10, 0), Vector2(15, 8.66)]), 2.0)
	_check(corner.size() == 2 + MapLines.ROUNDING_STEPS + 1 and corner[0] == Vector2(0, 0) and corner[corner.size() - 1] == Vector2(15, 8.66), "a sharp bend rounded: %d points" % corner.size())
	var bends_ok := true
	for i in range(1, corner.size() - 1):
		bends_ok = bends_ok and absf((corner[i] - corner[i - 1]).angle_to(corner[i + 1] - corner[i])) <= MapLines.SHARP_BEND + 0.01
	_check(bends_ok, "no turn sharper than SHARP_BEND left")
	_check(MapLines.rounded(PackedVector2Array([Vector2(0, 0), Vector2(10, 0.5), Vector2(20, 0)]), 2.0).size() == 3, "a gentle bend left as it is")
	# Shapes gathered into one triangle list.
	var batch := VectorBatch.new()
	batch.rect(Rect2(0, 0, 10, 10), Color.RED)
	batch.circle(Vector2(5, 5), 4.0, Color.WHITE, 1.0, 12)
	batch.arc_band(Vector2.ZERO, 3.0, 5.0, 0.0, PI, 6, Color.WHITE, Color.BLACK)
	var in_range := true
	for i in batch.indices:
		in_range = in_range and i >= 0 and i < batch.points.size()
	_check(batch.indices.size() % 3 == 0 and in_range and batch.colors.size() == batch.points.size(), "a batch's triangles index its points")
	_check(batch.indices.size() == (2 + 12 + 24 + 12) * 3, "a rect, a feathered disc and a band: %d triangles" % (batch.indices.size() / 3))
