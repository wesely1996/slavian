// The getting-started chains (data/onboarding.json): the first chain, then
// the later ones in order, each open once the one before is over (its
// finale claimed). Pure: the scheduler marks steps done and pays rewards
// (scheduler/onboarding.ts).
import type { GameData, OnboardingData } from '../data/index.js';

export type OnboardingStepDef = OnboardingData['steps'][number];

export interface OnboardingChain {
  id: string;
  steps: readonly OnboardingStepDef[];
  finale: OnboardingData['finale'];
  // What its finale is claimed as ("finale" for the first chain).
  finaleKey: string;
}

export function onboardingChains(data: GameData): OnboardingChain[] {
  return [
    { id: 'start', steps: data.onboarding.steps, finale: data.onboarding.finale, finaleKey: 'finale' },
    ...data.onboarding.chains.map((c) => ({ id: c.id, steps: c.steps, finale: c.finale, finaleKey: `finale:${c.id}` })),
  ];
}

// The chain a player is on: the first whose finale they haven't claimed
// (null: every chain is over).
export function openChain(data: GameData, claimed: Readonly<Record<string, unknown>>): OnboardingChain | null {
  return onboardingChains(data).find((c) => !claimed[c.finaleKey]) ?? null;
}

// A step and the chain it belongs to.
export function findStep(data: GameData, step: string): { def: OnboardingStepDef; chain: OnboardingChain } | null {
  for (const chain of onboardingChains(data)) {
    const def = chain.steps.find((s) => s.id === step);
    if (def) return { def, chain };
  }
  return null;
}
