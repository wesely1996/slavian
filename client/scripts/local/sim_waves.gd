class_name LocalWaves
extends RefCounted
## Enemy waves for the local engine: the planning half of
## server/src/sim/waves.ts, waveStance from battle.ts and waveFactor from
## difficulty.ts. A planned wave: {index, front, spawnAt (ms), composition,
## threat, stance}. A context: {seed, activeFronts, playerCount, startedAt,
## worldSpeed, sizeFactor}.

const MASK := 0xffffffff


## JavaScript's Math.round: halves go up.
static func js_round(x: float) -> int:
	return int(floor(x + 0.5))


static func rng_for(seed_value: int, index: int, salt: int) -> LocalRng:
	return LocalRng.new((seed_value ^ LocalRng.imul(index + 1, 0x9e3779b1) ^ salt) & MASK)


static func wave_fronts(data: Dictionary, active_fronts: Array) -> Array:
	var out: Array = []
	for front in data.waves.enabledFronts:
		if front in active_fronts:
			out.append(front)
	return out


## Horde pressure (waves.json pressure, sim/waves.ts pressureDays): game
## days since the first horde was due at `at`, less pushDaysPerStage for
## every bridge stage standing.
static func pressure_days(data: Dictionary, ctx: Dictionary, at: int) -> float:
	var hours := (float(at - int(ctx.startedAt)) * float(ctx.worldSpeed)) / LocalTime.MS_PER_HOUR - float(data.waves.graceHours)
	return maxf(0.0, hours / 24.0 - float(data.waves.pressure.pushDaysPerStage) * float(ctx.get("bridgeStages", 0)))


## How many hordes set out together `days` into the pressure, and the share
## of the usual gap between volleys (sim/waves.ts pressureAt). {hordes, gap}.
static func pressure_at(data: Dictionary, days: float) -> Dictionary:
	var phases: Array = data.waves.pressure.phases
	var i := 0
	while i + 1 < phases.size() and days >= float(phases[i + 1].fromDay):
		i += 1
	var phase: Dictionary = phases[i]
	if i + 1 >= phases.size():
		return {"hordes": int(phase.hordes), "gap": 1.0}
	var next: Dictionary = phases[i + 1]
	var progress := minf(1.0, maxf(0.0, (days - float(phase.fromDay)) / (float(next.fromDay) - float(phase.fromDay))))
	return {"hordes": int(phase.hordes), "gap": 1.0 - (1.0 - float(phase.hordes) / float(next.hordes)) * progress}


## When wave `index` sets out: the first after the grace; then with the
## previous one while its volley (ctx.alongside, the fronts already setting
## out then) is not full, else the usual gap after it, shrunk by the pressure.
static func spawn_time(data: Dictionary, ctx: Dictionary, index: int, previous_spawn_at: Variant) -> int:
	if index == 0 or previous_spawn_at == null:
		return LocalTime.ms(int(ctx.startedAt) + (float(data.waves.graceHours) * LocalTime.MS_PER_HOUR) / float(ctx.worldSpeed))
	var pressure := pressure_at(data, pressure_days(data, ctx, int(previous_spawn_at)))
	var alongside: Array = ctx.get("alongside", [null])
	if alongside.size() < int(pressure.hordes):
		return int(previous_spawn_at)
	var low := float(data.waves.intervalHours[0])
	var high := float(data.waves.intervalHours[1])
	var hours := (low + (high - low) * rng_for(int(ctx.seed), index, 0x51).next()) * float(pressure.gap)
	return LocalTime.ms(int(previous_spawn_at) + (hours * LocalTime.MS_PER_HOUR) / float(ctx.worldSpeed))


## How far on the hordes setting out at `at` are (sim/waves.ts waveLevel):
## one level for every usual gap since the first was due.
static func wave_level(data: Dictionary, started_at: int, world_speed: float, at: int) -> int:
	var hours := (float(at - started_at) * world_speed) / LocalTime.MS_PER_HOUR - float(data.waves.graceHours)
	var mean := (float(data.waves.intervalHours[0]) + float(data.waves.intervalHours[1])) / 2.0
	return maxi(0, js_round(hours / mean))


static func wave_size(data: Dictionary, index: int, player_count: int) -> int:
	var w: Dictionary = data.waves
	var players := 1.0 + float(w.perExtraPlayer) * maxi(0, player_count - 1)
	return maxi(1, js_round(float(w.baseUnits) * pow(float(w.growthPerWave), index) * players))


## The units a wave of `index` draws from, with their weights: a tier joins
## from tiers.minWave, and each tier unlocked after a unit's own halves (by
## tiers.fade) how common it is.
static func wave_units(data: Dictionary, front: String, index: int, player_count := 1) -> Array:
	var tiers: Dictionary = data.enemies.tiers
	var unlocked := 0
	for wave in tiers.minWave:
		if int(wave) <= index:
			unlocked += 1
	var out: Array = []
	var defs: Dictionary = data.enemies.fronts[front].units
	for id in defs:
		var def: Dictionary = defs[id]
		var tier := int(def.get("tier", 0)) if def.get("tier") != null else 0
		var from := int(tiers.minWave[tier - 1]) if tier > 0 else int(def.get("minWave", 0))
		# Engines built on site (weight 0) never set out with a wave.
		if float(def.weight) <= 0 or from > index or int(def.get("minPlayers", 1) if def.get("minPlayers") != null else 1) > player_count:
			continue
		out.append([id, float(def.weight) * pow(float(tiers.fade), unlocked - tier) if tier > 0 else float(def.weight)])
	return out


## Splits the size between the front's units by weight, the rest at random.
## `level`: the troops it draws from (wave_units), when not its index.
static func compose_wave(data: Dictionary, front: String, index: int, size: int, seed_value: int, player_count := 1, level := -1) -> Dictionary:
	var units := wave_units(data, front, index if level < 0 else level, player_count)
	var total_weight := 0.0
	for u in units:
		total_weight += u[1]
	var composition := {}
	var assigned := 0
	for u in units:
		var count := floori((size * u[1]) / total_weight)
		if count > 0:
			composition[u[0]] = count
		assigned += count
	var rng := rng_for(seed_value, index, 0xc0)
	while assigned < size:
		var roll := rng.next() * total_weight
		var picked: String = units[-1][0]
		for u in units:
			roll -= u[1]
			if roll < 0:
				picked = u[0]
				break
		composition[picked] = int(composition.get(picked, 0)) + 1
		assigned += 1
	return composition


## The band a hating horde sends out (sim/waves.ts splitBand): `share` of
## each of its units (rounded down), or one of its most numerous if that is
## none; and what is left. {band, rest}.
static func split_band(composition: Dictionary, share: float) -> Dictionary:
	var band := {}
	var total := 0
	for unit in composition:
		total += int(composition[unit])
		var taken := floori(int(composition[unit]) * share)
		if taken > 0:
			band[unit] = taken
	if band.is_empty() and total >= 2:
		var most := ""
		for unit in composition:
			if most == "" or int(composition[unit]) > int(composition[most]) or (int(composition[unit]) == int(composition[most]) and String(unit) < most):
				most = unit
		band[most] = 1
	var rest := {}
	for unit in composition:
		var left := int(composition[unit]) - int(band.get(unit, 0))
		if left > 0:
			rest[unit] = left
	return {"band": band, "rest": rest}


## How many whole hundreds of hatred a rise passes (sim/waves.ts).
static func hatred_crossings(before: float, after: float) -> int:
	return maxi(0, floori(after + 1e-9) - floori(before + 1e-9))


## The hex a horde on the march is in at `at` (the last it entered).
static func wave_hex_at(wave: Dictionary, at: int) -> Variant:
	if wave.get("path") == null or wave.path.is_empty():
		return null
	var elapsed := at - int(wave.spawnAt)
	var step: Dictionary = wave.path[0]
	for s in wave.path:
		if int(s.atMs) <= elapsed:
			step = s
	return Vector2i(int(step.q), int(step.r))


static func threat_of(data: Dictionary, composition: Dictionary) -> String:
	var count := 0
	for n in composition.values():
		count += int(n)
	for t in data.waves.threatLevels:
		if t.maxUnits == null or count <= int(t.maxUnits):
			return t.name
	return data.waves.threatLevels[-1].name


static func wave_stance(data: Dictionary, front: String, seed_value: int, index: int) -> String:
	var stances: Dictionary = data.enemies.fronts.get(front, {}).get("stances", {})
	if stances.is_empty():
		return "balanced"
	var total_weight := 0.0
	for s in stances:
		total_weight += float(stances[s])
	var roll := LocalRng.new((seed_value ^ LocalRng.imul(index + 1, 0x27d4eb2f) ^ 0x57a7) & MASK).next() * total_weight
	for s in stances:
		roll -= float(stances[s])
		if roll < 0:
			return s
	return stances.keys()[-1]


## sim/waves.ts pickFront: the front of a horde setting out in `season`,
## drawn by the season's weights; were they all nothing, in turn.
static func pick_front(data: Dictionary, fronts: Array, season: String, rng: LocalRng, index: int) -> String:
	var weights: Array = fronts.map(func(f: String) -> float: return LocalSeasons.front_weight(data, season, f))
	var sum := 0.0
	for w in weights:
		sum += float(w)
	if sum <= 0.0:
		return fronts[index % fronts.size()]
	var roll := rng.next() * sum
	for i in fronts.size():
		roll -= float(weights[i])
		if roll < 0.0 and float(weights[i]) > 0.0:
			return fronts[i]
	for i in range(fronts.size() - 1, -1, -1):
		if float(weights[i]) > 0.0:
			return fronts[i]
	return fronts[0]


## `forced`: from that front, whatever the season (Ritual Night's hordes);
## `at`: setting out then (Ritual Night). A horde joining a volley comes
## from a front not already in it, while there is one.
static func plan_wave(data: Dictionary, ctx: Dictionary, index: int, previous_spawn_at: Variant, forced := "", at: Variant = null) -> Dictionary:
	var fronts := wave_fronts(data, ctx.activeFronts)
	var spawn_at := int(at) if at != null else spawn_time(data, ctx, index, previous_spawn_at)
	var season := String(LocalSeasons.season_at(data, {"startedAt": ctx.startedAt, "speed": ctx.worldSpeed}, spawn_at).season)
	var joining: Array = ctx.get("alongside", []) if previous_spawn_at != null and spawn_at == int(previous_spawn_at) else []
	var free: Array = fronts.filter(func(f: String) -> bool: return not f in joining)
	var front := forced if forced != "" else pick_front(data, free if not free.is_empty() else fronts, season, rng_for(int(ctx.seed), index, 0x5e), index)
	var level := wave_level(data, int(ctx.startedAt), float(ctx.worldSpeed), spawn_at)
	var size := maxi(1, js_round(wave_size(data, level, int(ctx.playerCount)) * float(ctx.get("sizeFactor", 1.0))))
	var composition := compose_wave(data, front, index, size, int(ctx.seed), int(ctx.playerCount), level)
	return {
		"index": index,
		"front": front,
		"spawnAt": spawn_at,
		"composition": composition,
		"threat": threat_of(data, composition),
		"stance": wave_stance(data, front, int(ctx.seed), index),
	}


## How much bigger than its base size a wave comes (difficulty.ts).
static func wave_factor(data: Dictionary, difficulty: String, power: Dictionary) -> float:
	var p: Dictionary = data.difficulty.presets[difficulty]
	var bridge := 1.0 + float(data.bridge.powerPerStage) * float(power.get("bridgeStages", 0))
	var factor := float(p.waveScale) * _strength(data, difficulty, power) * bridge
	return minf(float(p.maxFactor), maxf(float(p.floor), factor))


## difficulty.ts strength: how much stronger than expected the group is.
static func _strength(data: Dictionary, difficulty: String, power: Dictionary) -> float:
	var p: Dictionary = data.difficulty.presets[difficulty]
	var players := maxf(1.0, float(power.players))
	var extra_villages := maxf(0.0, float(power.villages) / players - 1.0)
	var expected := players * float(data.difficulty.power.perPlayer) * (1.0 + float(data.difficulty.power.growthPerWave) * int(power.waveIndex))
	var extra_army := maxf(0.0, float(power.armyPower) / expected - 1.0)
	return 1.0 + float(p.powerWeight) * (extra_villages + extra_army)


## difficulty.ts campFactor: how much bigger camps rising after a wave come.
static func camp_factor(data: Dictionary, difficulty: String, power: Dictionary) -> float:
	return minf(float(data.difficulty.presets[difficulty].maxFactor), maxf(1.0, _strength(data, difficulty, power)))


## difficulty.ts unitPower: one unit's share of the group's collective power.
static func unit_power(data: Dictionary, unit: String) -> float:
	var def: Dictionary = data.units.units.get(unit, {})
	if def.is_empty():
		return 0.0
	var w: Dictionary = data.difficulty.power.weights
	return float(def.attack) * float(w.attack) + float(def.defense) * float(w.defense) + float(def.health) * float(w.health)


## scheduler/camps.ts grownCampSize: a camp rising after wave `index`.
static func grown_camp_size(data: Dictionary, difficulty: String, power: Dictionary, index: int) -> int:
	return maxi(1, js_round(float(LocalCamps.camp_size(data, index)) * camp_factor(data, difficulty, power)))
