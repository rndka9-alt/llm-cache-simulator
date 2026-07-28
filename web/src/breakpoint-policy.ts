import {
  getProductionV016PromptCacheKey,
  type LlmMessage,
  type ReplayCachePolicy,
} from "@simulator";
import type {
  CardMessagePosition,
  ScenarioRequestCardMessageMap,
} from "./scenario";

export const MAX_STATIC_BREAKPOINTS = 4;

export interface BreakpointPlacement {
  cardIndex: number;
  depth: number;
  id: string;
}

export type BreakpointDiagnosticStatus =
  "effective" | "ignored" | "no-reuse" | "no-write";

export interface BreakpointDiagnostic {
  assistantFallbackCount: number;
  belowMinimumRequestCount: number;
  cardIndex: number;
  id: string;
  status: BreakpointDiagnosticStatus;
  unmarkedRequestCount: number;
}

export interface BreakpointPlacementResolution {
  anchorIndexes: readonly number[];
  assistantFallbackCount: number;
  id: string;
  intendedMessageIndexes: readonly number[];
}

export interface BreakpointRequestResolution {
  anchorIndexes: readonly number[];
  placements: readonly BreakpointPlacementResolution[];
}

export interface BreakpointPlacementLimit {
  applied: readonly BreakpointPlacement[];
  ignored: readonly BreakpointPlacement[];
}

function validatePlacement(placement: BreakpointPlacement): void {
  if (!Number.isInteger(placement.cardIndex) || placement.cardIndex < 0) {
    throw new RangeError(
      "Breakpoint cardIndex must be a non-negative integer.",
    );
  }
  if (!Number.isInteger(placement.depth) || placement.depth < 1) {
    throw new RangeError("Breakpoint depth must be a positive integer.");
  }
  if (placement.id.length === 0) {
    throw new Error("Breakpoint id must not be empty.");
  }
}

export function limitBreakpointPlacements(
  placements: readonly BreakpointPlacement[],
): BreakpointPlacementLimit {
  placements.forEach(validatePlacement);
  return {
    applied: placements.slice(0, MAX_STATIC_BREAKPOINTS),
    ignored: placements.slice(MAX_STATIC_BREAKPOINTS),
  };
}

function hasCacheableContent(message: LlmMessage): boolean {
  return message.content.some(
    (part) => part.type === "text" || part.type === "image",
  );
}

function toMarkableIndex(
  messages: readonly LlmMessage[],
  intendedIndex: number,
): number | null {
  // assistant의 breakpoint는 wire 직렬화 뒤 캐시 쓰기를 만들지 못하므로 앞쪽으로 물러난다.
  for (let messageIndex = intendedIndex; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex];
    if (
      (message.role === "system" || message.role === "user") &&
      hasCacheableContent(message)
    ) {
      return messageIndex;
    }
  }
  return null;
}

function intendedMessageIndexes(
  messages: readonly LlmMessage[],
  position: CardMessagePosition,
  placement: BreakpointPlacement,
  chatCardIndexes: ReadonlySet<number>,
): readonly number[] {
  if (position.afterMessageIndex === null) {
    return [];
  }
  if (!chatCardIndexes.has(placement.cardIndex)) {
    return [position.afterMessageIndex];
  }

  const indexes: number[] = [];
  for (
    let messageIndex = position.afterMessageIndex;
    messageIndex >= 0 && indexes.length < placement.depth;
    messageIndex -= 1
  ) {
    if (messages[messageIndex] !== undefined) {
      indexes.push(messageIndex);
    }
  }
  return indexes;
}

export function resolveBreakpointRequest(
  messages: readonly LlmMessage[],
  cardMessages: Record<number, CardMessagePosition>,
  placements: readonly BreakpointPlacement[],
  chatCardIndexes: ReadonlySet<number>,
): BreakpointRequestResolution {
  const placementResolutions = placements.map((placement) => {
    validatePlacement(placement);
    const position = cardMessages[placement.cardIndex];
    if (position === undefined) {
      throw new Error(
        `Missing card-to-message position for card ${placement.cardIndex}.`,
      );
    }
    const intendedIndexes = intendedMessageIndexes(
      messages,
      position,
      placement,
      chatCardIndexes,
    );
    let assistantFallbackCount = 0;
    const anchorIndexes = intendedIndexes.flatMap((intendedIndex) => {
      const markableIndex = toMarkableIndex(messages, intendedIndex);
      if (markableIndex === null) {
        return [];
      }
      if (
        messages[intendedIndex].role === "assistant" &&
        markableIndex < intendedIndex
      ) {
        assistantFallbackCount += 1;
      }
      return [markableIndex];
    });
    return {
      anchorIndexes: [...new Set(anchorIndexes)].sort(
        (left, right) => left - right,
      ),
      assistantFallbackCount,
      id: placement.id,
      intendedMessageIndexes: intendedIndexes,
    };
  });
  const anchorIndexes = [
    ...new Set(
      placementResolutions.flatMap((placement) => placement.anchorIndexes),
    ),
  ].sort((left, right) => left - right);
  return { anchorIndexes, placements: placementResolutions };
}

function markBreakpoint(message: LlmMessage): LlmMessage {
  let lastCacheablePartIndex = -1;
  message.content.forEach((part, partIndex) => {
    if (part.type === "text" || part.type === "image") {
      lastCacheablePartIndex = partIndex;
    }
  });
  if (lastCacheablePartIndex === -1) {
    return message;
  }
  return {
    ...message,
    content: message.content.map((part, partIndex) => {
      if (partIndex !== lastCacheablePartIndex) {
        return part;
      }
      if (part.type === "text" || part.type === "image") {
        return { ...part, cacheBreakpoint: { mode: "explicit" } };
      }
      return part;
    }),
  };
}

export function createStaticBreakpointPolicy(
  placements: readonly BreakpointPlacement[],
  requestCardMessages: ScenarioRequestCardMessageMap,
  chatCardIndexes: ReadonlySet<number>,
): ReplayCachePolicy {
  const limitedPlacements = limitBreakpointPlacements(placements).applied;
  let requestIndex = 0;
  return {
    name: "static-breakpoints",
    async apply(messages) {
      const cardMessages = requestCardMessages[requestIndex];
      if (cardMessages === undefined) {
        throw new Error(
          `Missing card-to-message positions for request ${requestIndex}.`,
        );
      }
      const resolution = resolveBreakpointRequest(
        messages,
        cardMessages,
        limitedPlacements,
        chatCardIndexes,
      );
      const anchorIndexes = new Set(resolution.anchorIndexes);
      requestIndex += 1;
      return {
        anchorIndexes: resolution.anchorIndexes,
        consecutiveEpochResets: 0,
        messages: messages.map((message, messageIndex) =>
          anchorIndexes.has(messageIndex) ? markBreakpoint(message) : message,
        ),
        promptCacheKey: getProductionV016PromptCacheKey("explicit"),
      };
    },
  };
}
