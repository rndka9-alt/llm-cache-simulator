import type { LlmMessage } from "@simulator";
import { describe, expect, it } from "vitest";
import {
  createStaticBreakpointPolicy,
  limitBreakpointPlacements,
  resolveBreakpointRequest,
  type BreakpointPlacement,
} from "./breakpoint-policy";

const MESSAGES: readonly LlmMessage[] = [
  { content: [{ text: "system", type: "text" }], role: "system" },
  { content: [{ text: "user-1", type: "text" }], role: "user" },
  { content: [{ text: "assistant-1", type: "text" }], role: "assistant" },
  { content: [{ text: "user-2", type: "text" }], role: "user" },
  { content: [{ text: "assistant-2", type: "text" }], role: "assistant" },
];

const CHAT_PLACEMENT: BreakpointPlacement = {
  cardIndex: 2,
  depth: 3,
  id: "chat-breakpoint",
};

describe("static breakpoint policy", () => {
  it("chat depth만큼 끝에서 롤링하고 assistant 지점은 앞쪽 role로 물러난다", () => {
    const resolution = resolveBreakpointRequest(
      MESSAGES,
      {
        2: {
          afterMessageIndex: 4,
          messageIndexes: [1, 2, 3, 4],
        },
      },
      [CHAT_PLACEMENT],
      new Set([2]),
    );

    expect(resolution.placements[0]).toEqual({
      anchorIndexes: [1, 3],
      assistantFallbackCount: 2,
      id: "chat-breakpoint",
      intendedMessageIndexes: [4, 3, 2],
    });
    expect(resolution.anchorIndexes).toEqual([1, 3]);
  });

  it("결정한 system/user 메시지의 마지막 text part만 마킹한다", async () => {
    const policy = createStaticBreakpointPolicy(
      [CHAT_PLACEMENT],
      {
        0: {
          2: {
            afterMessageIndex: 4,
            messageIndexes: [1, 2, 3, 4],
          },
        },
      },
      new Set([2]),
    );
    const decision = await policy.apply(MESSAGES);

    expect(decision.anchorIndexes).toEqual([1, 3]);
    expect(decision.messages[1].content[0]).toMatchObject({
      cacheBreakpoint: { mode: "explicit" },
    });
    expect(decision.messages[3].content[0]).toMatchObject({
      cacheBreakpoint: { mode: "explicit" },
    });
    expect(decision.messages[2].content[0]).not.toHaveProperty(
      "cacheBreakpoint",
    );
  });

  it("다섯 번째 이후 배치는 정책 적용 대상에서 분리한다", () => {
    const placements = Array.from(
      { length: 6 },
      (_, cardIndex): BreakpointPlacement => ({
        cardIndex,
        depth: 1,
        id: `breakpoint-${cardIndex}`,
      }),
    );
    const limited = limitBreakpointPlacements(placements);

    expect(limited.applied.map((placement) => placement.id)).toEqual([
      "breakpoint-0",
      "breakpoint-1",
      "breakpoint-2",
      "breakpoint-3",
    ]);
    expect(limited.ignored.map((placement) => placement.id)).toEqual([
      "breakpoint-4",
      "breakpoint-5",
    ]);
  });
});
