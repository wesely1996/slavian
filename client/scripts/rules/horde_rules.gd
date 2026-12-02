class_name HordeRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_horde.gd (the server decides). Kept from the local engine.


## sim/horde.ts rebuildsFree: none of the player's villages stands (only
## ruins and a refugee camp), and none of their ruins is being rebuilt.
static func rebuilds_free(villages: Array, account_id: int) -> bool:
	for v in villages:
		if v.get("ownerAccountId") == null or int(v.ownerAccountId) != account_id:
			continue
		if v.get("ruin") == null and v.get("refuge") != true:
			return false
		if v.get("ruin") != null and v.ruin.get("rebuildingUntil") != null:
			return false
	return true
