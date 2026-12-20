// Lazy resource ledger: amounts are stored together with the time they were
// last settled and the current rates. The current amount is computed when
// read; it is written back only when rates change or resources are spent.
// Production is credited once a minute: a minute's worth at every whole
// minute (UTC) passed since the ledger was settled, so settling never gains
// or loses anything.

export const RESOURCE_KINDS = ['wood', 'stone', 'grain', 'iron'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type Resources = Record<ResourceKind, number>;

export interface ResourceLedger {
  readonly amounts: Resources;
  readonly ratesPerHour: Resources;
  readonly capacity: Resources;
  readonly settledAt: Date;
}

const MS_PER_MINUTE = 60_000;

// Whole minute marks passed between two times.
export function minutesBetween(from: Date, to: Date): number {
  return Math.floor(to.getTime() / MS_PER_MINUTE) - Math.floor(from.getTime() / MS_PER_MINUTE);
}

export function emptyResources(): Resources {
  return { wood: 0, stone: 0, grain: 0, iron: 0 };
}

export function mapResources(fn: (kind: ResourceKind) => number): Resources {
  return { wood: fn('wood'), stone: fn('stone'), grain: fn('grain'), iron: fn('iron') };
}

export class TimeTravelError extends Error {
  constructor(settledAt: Date, at: Date) {
    super(`Ledger settled at ${settledAt.toISOString()} cannot be read at earlier ${at.toISOString()}`);
  }
}

export class InsufficientResourcesError extends Error {
  constructor(readonly missing: Resources) {
    super(`Insufficient resources: missing ${JSON.stringify(missing)}`);
  }
}

export function amountsAt(ledger: ResourceLedger, at: Date): Resources {
  if (at.getTime() < ledger.settledAt.getTime()) throw new TimeTravelError(ledger.settledAt, at);
  const hours = minutesBetween(ledger.settledAt, at) / 60;
  return mapResources((kind) => {
    const amount = ledger.amounts[kind];
    const rate = ledger.ratesPerHour[kind];
    const cap = ledger.capacity[kind];
    const projected = amount + rate * hours;
    if (rate > 0) {
      // Production never pushes past capacity, but never removes a surplus
      // that arrived some other way (e.g. a caravan) either.
      return Math.max(amount, Math.min(projected, cap));
    }
    return Math.max(0, projected);
  });
}

export function settle(ledger: ResourceLedger, at: Date): ResourceLedger {
  return { ...ledger, amounts: amountsAt(ledger, at), settledAt: at };
}

export function withRates(
  ledger: ResourceLedger,
  at: Date,
  ratesPerHour: Resources,
  capacity: Resources = ledger.capacity,
): ResourceLedger {
  return { ...settle(ledger, at), ratesPerHour, capacity };
}

export function missingFor(amounts: Resources, cost: Resources): Resources {
  return mapResources((kind) => Math.max(0, cost[kind] - amounts[kind]));
}

export function spend(ledger: ResourceLedger, at: Date, cost: Resources): ResourceLedger {
  const settled = settle(ledger, at);
  const missing = missingFor(settled.amounts, cost);
  if (RESOURCE_KINDS.some((kind) => missing[kind] > 0)) throw new InsufficientResourcesError(missing);
  return {
    ...settled,
    amounts: mapResources((kind) => settled.amounts[kind] - cost[kind]),
  };
}

// Takes up to `amounts` (e.g. raiders' loot); never goes below zero.
export function take(ledger: ResourceLedger, at: Date, amounts: Resources): ResourceLedger {
  const settled = settle(ledger, at);
  return { ...settled, amounts: mapResources((kind) => Math.max(0, settled.amounts[kind] - amounts[kind])) };
}

// Who gave what to a group goal (the vault, a shipyard, research): account
// id -> what they gave.
export type Donors = Record<string, Resources>;

// `donors` with `given` added to what `accountId` gave.
export function addDonation(donors: Donors, accountId: number | null, given: Resources): Donors {
  if (accountId === null || RESOURCE_KINDS.every((k) => given[k] <= 0)) return donors;
  const before = donors[String(accountId)] ?? emptyResources();
  return { ...donors, [String(accountId)]: mapResources((k) => before[k] + Math.max(0, given[k])) };
}
