class_name GeneralRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_generals.gd (the server decides). Kept from the local engine.


## The Hero's Hall in a village shortens the hero's wounds healed there.
static func hall_recovery(data: Dictionary, hall_level: int) -> float:
	if hall_level <= 0:
		return 1.0
	return maxf(0.1, 1.0 - float(data.heroes.generals.hallRecoveryPerLevel) * hall_level)


# --- Lookups (db/generals.ts) ---------------------------------------------------------
