import { describe, expect, it } from "vitest";
import type { SanitizedPresetLayout } from "../preset";
import { synthesizeScenarios } from "./synthesize";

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
  stateReadBehavior: "both",
  turnCount: 2,
};

describe("layout-derived scenario synthesizer", () => {
  it("카드 순서·크기와 상태 읽기 양쪽 분기를 반영한다", () => {
    const scenarios = synthesizeScenarios(LAYOUT, OPTIONS);

    expect(scenarios.map((scenario) => scenario.id)).toEqual([
      "layout-1-fixed",
      "layout-1-per-turn",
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

  it("휘발 CBS는 요청마다 바꾸고 고정 상태 읽기는 세션에서 유지한다", () => {
    const [fixedScenario, perTurnScenario] = synthesizeScenarios(
      LAYOUT,
      OPTIONS,
    );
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
});
