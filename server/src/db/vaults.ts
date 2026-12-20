import type { Donors, Resources } from '../sim/resources.js';
import type { DbClient } from './pool.js';

export interface Vault {
  worldId: number;
  level: number;
  amounts: Resources;
  upgradingTo: number | null;
  upgradeCompletesAt: Date | null;
  // The Holy City's armory: hero gear sent there, for any player to fetch.
  armory: string[];
  // What each player brought in by caravan.
  donors: Donors;
}

interface VaultRow {
  world_id: number;
  level: number;
  amounts: Resources;
  upgrading_to: number | null;
  upgrade_completes_at: Date | null;
  armory: string[] | null;
  donors: Donors | null;
}

// Every world has one; it is created the first time anyone looks.
export async function loadVault(client: DbClient, worldId: number): Promise<Vault> {
  let { rows } = await client.query<VaultRow>('SELECT * FROM vaults WHERE world_id = $1', [worldId]);
  if (!rows[0]) {
    await client.query('INSERT INTO vaults (world_id) VALUES ($1) ON CONFLICT DO NOTHING', [worldId]);
    ({ rows } = await client.query<VaultRow>('SELECT * FROM vaults WHERE world_id = $1', [worldId]));
  }
  const row = rows[0]!;
  return {
    worldId: row.world_id,
    level: row.level,
    amounts: row.amounts,
    upgradingTo: row.upgrading_to,
    upgradeCompletesAt: row.upgrade_completes_at,
    armory: row.armory ?? [],
    donors: row.donors ?? {},
  };
}

export async function saveVault(client: DbClient, vault: Vault): Promise<void> {
  await client.query(
    `UPDATE vaults SET level = $2, amounts = $3, upgrading_to = $4, upgrade_completes_at = $5, armory = $6, donors = $7 WHERE world_id = $1`,
    [vault.worldId, vault.level, JSON.stringify(vault.amounts), vault.upgradingTo, vault.upgradeCompletesAt, JSON.stringify(vault.armory), JSON.stringify(vault.donors)],
  );
}
