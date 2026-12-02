class_name SettlementRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## enemy_settlements.gd (the server decides). Kept from the local engine.


## The highest tier its walls rise to at `level`.
static func wall_tier_cap(data: Dictionary, kind: String, level: int) -> int:
	var rules: Dictionary = data.enemyLands.settlements
	return mini(int(rules.kinds.get(kind, {}).get("wallTier", 0)), 1 + floori(float(level - 1) / float(rules.levelsPerWallTier)))
