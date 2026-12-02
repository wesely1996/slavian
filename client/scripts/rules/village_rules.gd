class_name VillageRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_village.gd (the server decides). Kept from the local engine.

const KINDS := ["wood", "stone", "grain", "iron"]


static func resources(fn: Callable) -> Dictionary:
	var out := {}
	for kind in KINDS:
		out[kind] = fn.call(kind)
	return out


# --- research.ts, clans.ts, training.ts ---------------------------------------


static func bonus(bonuses: Dictionary, key: String) -> float:
	return float(bonuses.get(key, 0.0))


static func upkeep_per_hour(data: Dictionary, units: Dictionary, world_speed: float) -> float:
	var total := 0.0
	for unit in units:
		total += float(data.units.units.get(unit, {}).get("upkeepPerHour", 0)) * int(units[unit])
	return total * world_speed


# --- village.ts ---------------------------------------------------------------


## sim/village.ts marketRate: better by level and by the `connected`
## villages joined to it by roads, times a trading clan's bonus, never
## better than maxRate.
static func market_rate(data: Dictionary, market_level: int, connected := 0, bonuses: Dictionary = {}) -> float:
	var market: Dictionary = data.buildings.village.market
	if market_level <= 0:
		return 0.0
	return minf(float(market.maxRate), (float(market.baseRate) + float(market.ratePerLevel) * (market_level - 1) + float(market.perConnectedCity) * connected) \
		* (1.0 + float(bonuses.get("marketRate", 0.0))))


## training.ts trainingFirstLevel: the first level at which a building
## trains any unit (the Hospital's Shaman needs level 2).
static func training_first_level(data: Dictionary, building: String) -> int:
	var first := 0
	for unit in data.units.units:
		var def: Dictionary = data.units.units[unit]
		if def.building == building and (first == 0 or int(def.get("requiresLevel", 1)) < first):
			first = int(def.get("requiresLevel", 1))
	return maxi(1, first)


## training.ts trainingSpeedFactor: trainingSpeedup for each level above the
## first the building trains anything at.
static func training_speed_factor(data: Dictionary, building: String, building_level: int) -> float:
	return pow(float(data.units.trainingSpeedup), maxi(0, building_level - training_first_level(data, building)))
