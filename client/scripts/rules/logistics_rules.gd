class_name LogisticsRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_logistics.gd (the server decides). Kept from the local engine.


static func total(amounts: Dictionary) -> float:
	var sum := 0.0
	for kind in LedgerRules.KINDS:
		sum += float(amounts[kind])
	return sum
