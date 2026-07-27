import type { ReplayCachePolicy } from "../../sim";
import {
  createEmptyProductionV016CacheSnapshot,
  createProductionV016CacheTransition,
  getProductionV016PromptCacheKey,
} from "../presets";

export function createProductionCachePolicy(): ReplayCachePolicy {
  let snapshot = createEmptyProductionV016CacheSnapshot();

  return {
    name: "production",
    async apply(messages) {
      const transition = createProductionV016CacheTransition({
        messages,
        previousSnapshot: snapshot,
      });
      snapshot = transition.nextSnapshot;
      return {
        anchorIndexes: [],
        consecutiveEpochResets: 0,
        messages: transition.requestMessages,
        promptCacheKey: getProductionV016PromptCacheKey("explicit"),
      };
    },
  };
}

export function createNoCachePolicy(): ReplayCachePolicy {
  return {
    name: "no-cache",
    async apply(messages) {
      return {
        anchorIndexes: [],
        consecutiveEpochResets: 0,
        messages: [...messages],
        promptCacheKey: getProductionV016PromptCacheKey("disabled"),
      };
    },
  };
}
