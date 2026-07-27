import type { LlmMessage } from "../../../sim";
import { markCacheBreakpoints } from "./cache/breakpoint/mark-cache-breakpoints";
import { fingerprintMessage } from "./cache/planner/fingerprint-message";
import { planCacheAnchorsFromFingerprints } from "./cache/planner/plan-cache-anchors";
import {
  createNextCacheAnchorBankSnapshot,
  selectCacheAnchorBankState,
} from "./cache/state/bank/select-cache-anchor-bank-state";
import type { CacheAnchorBankSnapshot } from "./cache/state/bank/schema";

export interface ProductionV016CacheTransition {
  readonly nextSnapshot: CacheAnchorBankSnapshot;
  readonly requestMessages: readonly LlmMessage[];
}

export function createEmptyProductionV016CacheSnapshot(): CacheAnchorBankSnapshot {
  return {
    consecutiveBankMisses: 0,
    lruSlots: [],
    statesBySlot: new Map(),
    unpersistedSlots: new Set(),
  };
}

// v0.16 provider의 storage 생명주기는 제외하고 당시 production planner 조립만 고정한다.
export function createProductionV016CacheTransition(options: {
  messages: readonly LlmMessage[];
  previousSnapshot: CacheAnchorBankSnapshot;
}): ProductionV016CacheTransition {
  const { messages, previousSnapshot } = options;
  const fingerprints = messages.map(fingerprintMessage);
  const selection = selectCacheAnchorBankState(previousSnapshot, fingerprints);
  const plan = planCacheAnchorsFromFingerprints(
    selection.previousState,
    fingerprints,
  );
  const nextSnapshot = createNextCacheAnchorBankSnapshot(
    previousSnapshot,
    selection,
    plan.nextState,
  );

  return {
    nextSnapshot,
    requestMessages: markCacheBreakpoints(
      [...messages],
      plan,
      nextSnapshot.consecutiveBankMisses,
    ),
  };
}
