import { describe, expect, it } from "vitest";
import type { SanitizedPresetLayout } from "../preset";
import {
  DEFAULT_BEHAVIOR_PROFILE,
  synthesizeScenarioBatch,
  synthesizeScenarios,
} from "./synthesize";

const TEXT_SUMMARY = {
  cbsCount: 0,
  len: 40,
  stateReadCbsCount: 0,
  volatileCbsCount: 0,
};

const LAYOUT: SanitizedPresetLayout = {
  cardCount: 4,
  cards: [
    {
      role: "system",
      text: TEXT_SUMMARY,
      type: "plain",
      type2: "main",
    },
    { rangeEnd: "end", rangeStart: 0, type: "chat" },
    {
      role: "system",
      text: {
        ...TEXT_SUMMARY,
        cbsCount: 1,
        volatileCbsCount: 1,
      },
      type: "plain",
      type2: "normal",
    },
    {
      role: "system",
      text: {
        ...TEXT_SUMMARY,
        cbsCount: 1,
        stateReadCbsCount: 1,
      },
      type: "plain",
      type2: "normal",
    },
  ],
  file: "synthetic.risup",
  format: "template",
  signature: "plain > chat[0..end] > plain~ > plain",
};

const OPTIONS = {
  responseTokens: 100,
  sessionCount: 1,
  stateReadBehavior: "fixed",
  turnCount: 2,
};

describe("layout-derived scenario synthesizer", () => {
  it("행동 프로파일을 생략하면 기존 혼합 동작을 유지한다", () => {
    expect(synthesizeScenarios(LAYOUT, OPTIONS)).toEqual(
      synthesizeScenarios(LAYOUT, {
        ...OPTIONS,
        behaviorProfile: DEFAULT_BEHAVIOR_PROFILE,
      }),
    );
  });

  it("카드 순서·크기와 선택한 상태 읽기 가정을 반영한다", () => {
    const scenarios = synthesizeScenarios(LAYOUT, OPTIONS);

    expect(scenarios.map((scenario) => scenario.id)).toEqual([
      "layout-1-fixed",
    ]);
    const firstMessages = scenarios[0].requests[0].messages;
    expect(firstMessages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "system",
      "system",
    ]);
    expect(
      firstMessages[0].content.length * (firstMessages[0].repeat ?? 1),
    ).toBe(40);
  });

  it("요청마다 카드가 만든 메시지와 카드 뒤 경계 인덱스를 기록한다", () => {
    const batch = synthesizeScenarioBatch(LAYOUT, {
      ...OPTIONS,
      behaviorProfile: {
        ...DEFAULT_BEHAVIOR_PROFILE,
        rerollProbability: 0,
      },
    });
    const scenario = batch.scenarios[0];
    if (scenario === undefined) {
      throw new Error("Expected a synthesized scenario.");
    }
    const cardMessages = batch.cardMessages[scenario.id];
    if (cardMessages === undefined) {
      throw new Error("Expected card message positions.");
    }

    expect(cardMessages[0]).toEqual({
      0: { afterMessageIndex: 0, messageIndexes: [0] },
      1: { afterMessageIndex: 1, messageIndexes: [1] },
      2: { afterMessageIndex: 2, messageIndexes: [2] },
      3: { afterMessageIndex: 3, messageIndexes: [3] },
    });
    expect(cardMessages[1][1]).toEqual({
      afterMessageIndex: 3,
      messageIndexes: [1, 2, 3],
    });
  });

  it("휘발 CBS는 요청마다 바꾸고 고정 상태 읽기는 세션에서 유지한다", () => {
    const [fixedScenario] = synthesizeScenarios(LAYOUT, OPTIONS);
    const [perTurnScenario] = synthesizeScenarios(LAYOUT, {
      ...OPTIONS,
      stateReadBehavior: "per-turn",
    });
    const fixedFirst = fixedScenario.requests[0].messages;
    const fixedLast = fixedScenario.requests.at(-1)?.messages;
    const perTurnFirst = perTurnScenario.requests[0].messages;
    const perTurnLast = perTurnScenario.requests.at(-1)?.messages;
    if (fixedLast === undefined || perTurnLast === undefined) {
      throw new Error("Expected synthesized requests.");
    }

    expect(fixedFirst.at(-2)?.content).not.toBe(fixedLast.at(-2)?.content);
    expect(fixedFirst.at(-1)?.content).toBe(fixedLast.at(-1)?.content);
    expect(perTurnFirst.at(-1)?.content).not.toBe(perTurnLast.at(-1)?.content);
  });

  it("휘발 CBS 카드가 없을 때 첫 내용 카드를 대용으로 흔들지 않는다", () => {
    const layout: SanitizedPresetLayout = {
      cardCount: 2,
      cards: [
        {
          role: "system",
          text: TEXT_SUMMARY,
          type: "plain",
          type2: "main",
        },
        { rangeEnd: "end", rangeStart: 0, type: "chat" },
      ],
      file: "synthetic.risup",
      format: "template",
      signature: "plain > chat[0..end]",
    };
    const [scenario] = synthesizeScenarios(layout, {
      ...OPTIONS,
      behaviorProfile: {
        ...DEFAULT_BEHAVIOR_PROFILE,
        cbsVolatileBehavior: "single-per-request",
        rerollProbability: 0,
      },
      stateReadBehavior: "fixed",
    });

    expect(scenario.requests[0].messages[0].content).toBe(
      scenario.requests[1].messages[0].content,
    );
  });

  it("발생한 구조 이벤트를 해당 요청 인덱스에 기록한다", () => {
    const eventLayout: SanitizedPresetLayout = {
      cardCount: 5,
      cards: [
        {
          role: "system",
          text: {
            ...TEXT_SUMMARY,
            cbsCount: 1,
            volatileCbsCount: 1,
          },
          type: "plain",
        },
        {
          innerFormat: TEXT_SUMMARY,
          type: "lorebook",
        },
        {
          innerFormat: TEXT_SUMMARY,
          type: "memory",
        },
        {
          innerFormat: TEXT_SUMMARY,
          type: "description",
        },
        { rangeEnd: "end", rangeStart: 0, type: "chat" },
      ],
      file: "synthetic.risup",
      format: "template",
      signature: "synthetic",
    };
    const batch = synthesizeScenarioBatch(eventLayout, {
      ...OPTIONS,
      behaviorProfile: {
        ...DEFAULT_BEHAVIOR_PROFILE,
        conditionalLore: { mode: "round-robin" },
        gap: { maximumMinutes: 1, minimumMinutes: 1, mode: "range" },
        groupSpeakerSwapProbability: 0,
        longIdle: {
          everyTurns: 2,
          maximumMinutes: 35,
          minimumMinutes: 35,
          mode: "scheduled",
        },
        memoryUpdate: {
          everyTurns: 2,
          growthTokens: 20,
          mode: "fixed",
        },
        midEdit: { everyTurns: 6, mode: "scheduled" },
        rerollProbability: 0,
        rollbackProbability: 0,
        room: { everyTurns: 2, mode: "ping-pong" },
        trimBudget: { mode: "fixed", tokens: 100_000 },
      },
      turnCount: 6,
    });
    const scenario = batch.scenarios[0];
    if (scenario === undefined) {
      throw new Error("Expected a synthesized scenario.");
    }
    const events = batch.events[scenario.id];
    if (events === undefined) {
      throw new Error("Expected synthesized events.");
    }

    expect(events[0].map((event) => event.type)).toEqual([
      "lore-toggle",
      "volatile-cbs",
    ]);
    expect(events[1].map((event) => event.type)).toEqual([
      "lore-toggle",
      "memory-update",
      "long-idle",
      "volatile-cbs",
    ]);
    expect(events[2].map((event) => event.type)).toContain("room-change");
    expect(events[5].map((event) => event.type)).toContain("mid-edit");
  });

  it("롤백·트림·리롤을 실제 분기가 실행된 요청에만 기록한다", () => {
    const quietBehavior = {
      ...DEFAULT_BEHAVIOR_PROFILE,
      cbsVolatileBehavior: "fixed" as const,
      conditionalLore: { mode: "fixed" as const },
      gap: {
        maximumMinutes: 1,
        minimumMinutes: 1,
        mode: "range" as const,
      },
      groupSpeakerSwapProbability: 0,
      longIdle: { mode: "off" as const },
      memoryUpdate: { mode: "off" as const },
      midEdit: { mode: "off" as const },
      room: { mode: "off" as const },
    };
    const rollbackBatch = synthesizeScenarioBatch(LAYOUT, {
      ...OPTIONS,
      behaviorProfile: {
        ...quietBehavior,
        rerollProbability: 0,
        rollbackProbability: 1,
        trimBudget: { mode: "fixed", tokens: 100_000 },
      },
      turnCount: 3,
    });
    const rollbackScenario = rollbackBatch.scenarios[0];
    if (rollbackScenario === undefined) {
      throw new Error("Expected a rollback scenario.");
    }
    const rollbackEvents = rollbackBatch.events[rollbackScenario.id];
    if (rollbackEvents === undefined) {
      throw new Error("Expected rollback events.");
    }

    expect(rollbackEvents[0]).toEqual([]);
    expect(rollbackEvents[1]).toEqual([]);
    expect(rollbackEvents[2]).toContainEqual({
      cacheImpact: "loss",
      label: "롤백",
      type: "rollback",
    });

    const trimBatch = synthesizeScenarioBatch(LAYOUT, {
      ...OPTIONS,
      behaviorProfile: {
        ...quietBehavior,
        rerollProbability: 0,
        rollbackProbability: 0,
        trimBudget: { mode: "fixed", tokens: 10 },
      },
      turnCount: 3,
    });
    const trimScenario = trimBatch.scenarios[0];
    if (trimScenario === undefined) {
      throw new Error("Expected a trim scenario.");
    }
    const trimEvents = trimBatch.events[trimScenario.id];
    if (trimEvents === undefined) {
      throw new Error("Expected trim events.");
    }
    expect(trimEvents[2].map((event) => event.type)).toContain("trim");

    const rerollBatch = synthesizeScenarioBatch(LAYOUT, {
      ...OPTIONS,
      behaviorProfile: {
        ...quietBehavior,
        rerollProbability: 1,
        rollbackProbability: 0,
        trimBudget: { mode: "fixed", tokens: 100_000 },
      },
    });
    const rerollScenario = rerollBatch.scenarios[0];
    if (rerollScenario === undefined) {
      throw new Error("Expected a reroll scenario.");
    }
    const rerollEvents = rerollBatch.events[rerollScenario.id];
    if (rerollEvents === undefined) {
      throw new Error("Expected reroll events.");
    }
    const rerollEventCount = Object.values(rerollEvents).filter((events) =>
      events.some((event) => event.type === "reroll"),
    ).length;

    expect(rerollEventCount).toBe(rerollScenario.requests.length - 2);
  });
});
