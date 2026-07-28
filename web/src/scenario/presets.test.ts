import { describe, expect, it } from "vitest";
import type { SanitizedPresetLayout } from "../preset";
import {
  assessScenarioPresetAvailability,
  createPresetScenarioId,
  presetIdFromScenarioId,
  SCENARIO_PRESETS,
} from "./presets";
import {
  synthesizeScenarios,
  synthesisOptionsSchema,
  type SynthesisOptions,
} from "./synthesize";

const LAYOUT: SanitizedPresetLayout = {
  cardCount: 2,
  cards: [
    {
      role: "system",
      text: {
        cbsCount: 0,
        len: 400,
        stateReadCbsCount: 0,
        volatileCbsCount: 0,
      },
      type: "plain",
      type2: "main",
    },
    { rangeEnd: "end", rangeStart: 0, type: "chat" },
  ],
  file: "synthetic.risup",
  format: "template",
  signature: "plain > chat[0..end]",
};

function requirePreset(id: string) {
  const preset = SCENARIO_PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) {
    throw new Error(`Missing scenario preset ${id}.`);
  }
  return preset;
}

function shortRun(
  options: Omit<SynthesisOptions, "stateReadBehavior">,
): SynthesisOptions {
  return {
    ...options,
    sessionCount: 1,
    stateReadBehavior: "fixed",
    turnCount: 6,
  };
}

describe("scenario behavior presets", () => {
  it("기본 혼합 다음에 11개 장기 행동 세트를 제공한다", () => {
    expect(SCENARIO_PRESETS).toHaveLength(12);
    expect(SCENARIO_PRESETS[0].id).toBe("default-mixed");
    SCENARIO_PRESETS.forEach((preset) => {
      expect(() =>
        synthesisOptionsSchema.parse({
          ...preset.options,
          stateReadBehavior: "fixed",
        }),
      ).not.toThrow();
      expect(preset.options).not.toHaveProperty("stateReadBehavior");
    });
    expect(
      synthesisOptionsSchema.safeParse({
        ...SCENARIO_PRESETS[0].options,
        stateReadBehavior: "both",
      }).success,
    ).toBe(false);
  });

  it("장기 세트의 행동 축을 각각 독립 옵션으로 매핑한다", () => {
    expect(
      requirePreset("lr02-reroll-heavy").options.behaviorProfile
        .rerollProbability,
    ).toBe(0.5);
    expect(
      requirePreset("lr03-lore-churn").options.behaviorProfile.conditionalLore
        .mode,
    ).toBe("round-robin");
    expect(
      requirePreset("lr04-cbs-volatile").options.behaviorProfile
        .cbsVolatileBehavior,
    ).toBe("single-per-request");
    expect(
      requirePreset("lr05-memory").options.behaviorProfile.memoryUpdate,
    ).toEqual({ everyTurns: 6, growthTokens: 200, mode: "fixed" });
    expect(
      requirePreset("lr06-trim-rolling").options.behaviorProfile.trimBudget,
    ).toEqual({ mode: "fixed", tokens: 30_000 });
    expect(
      requirePreset("lr07-group-swap").options.behaviorProfile
        .groupSpeakerSwapProbability,
    ).toBe(1);
    expect(
      requirePreset("lr08-room-pingpong").options.behaviorProfile.room,
    ).toEqual({ everyTurns: 6, mode: "ping-pong" });
    expect(
      requirePreset("lr09-depth-note").options.behaviorProfile.depthNote,
    ).toBe(true);
    expect(
      requirePreset("lr10-mid-edit").options.behaviorProfile.midEdit,
    ).toEqual({ everyTurns: 3, mode: "scheduled" });
    expect(
      requirePreset("lr11-long-idle").options.behaviorProfile.longIdle,
    ).toEqual({
      everyTurns: 5,
      maximumMinutes: 50,
      minimumMinutes: 35,
      mode: "scheduled",
    });
  });

  it("패턴의 고정 cardTokens 대신 사용자 레이아웃 크기를 유지한다", () => {
    const [scenario] = synthesizeScenarios(
      LAYOUT,
      shortRun(requirePreset("lr01-append").options),
    );
    const systemMessage = scenario.requests[0].messages.find(
      (message) => message.role === "system",
    );
    if (systemMessage === undefined) {
      throw new Error("Expected a layout-derived system message.");
    }
    const tokens =
      (systemMessage.content.length * (systemMessage.repeat ?? 1)) / 4;

    expect(tokens).toBe(100);
  });

  it("장기 자리비움 세트는 5턴 요청에서 30분 TTL을 넘긴다", () => {
    const [scenario] = synthesizeScenarios(
      LAYOUT,
      shortRun(requirePreset("lr11-long-idle").options),
    );

    expect(scenario.requests[4].elapsedMinutes).toBeGreaterThanOrEqual(35);
    expect(scenario.requests[4].elapsedMinutes).toBeLessThanOrEqual(50);
  });

  it("필수 카드 특성이 없는 세트만 해당 없음으로 판정한다", () => {
    const unavailablePresetIds = SCENARIO_PRESETS.filter(
      (preset) => !assessScenarioPresetAvailability(LAYOUT, preset).available,
    ).map((preset) => preset.id);

    expect(unavailablePresetIds).toEqual([
      "lr03-lore-churn",
      "lr04-cbs-volatile",
      "lr05-memory",
      "lr07-group-swap",
      "lr08-room-pingpong",
      "lr09-depth-note",
    ]);
  });

  it("필수 카드 특성이 있으면 모든 세트를 실행 대상으로 판정한다", () => {
    const featureLayout: SanitizedPresetLayout = {
      cardCount: 6,
      cards: [
        {
          innerFormat: {
            cbsCount: 0,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "lorebook",
        },
        {
          text: {
            cbsCount: 1,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 1,
          },
          type: "plain",
        },
        {
          innerFormat: {
            cbsCount: 0,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "memory",
        },
        {
          innerFormat: {
            cbsCount: 0,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "description",
        },
        {
          defaultText: {
            cbsCount: 0,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "authornote",
        },
        { rangeEnd: "end", rangeStart: 0, type: "chat" },
      ],
      file: "synthetic.risup",
      format: "template",
      signature: "synthetic",
    };

    expect(
      SCENARIO_PRESETS.every(
        (preset) =>
          assessScenarioPresetAvailability(featureLayout, preset).available,
      ),
    ).toBe(true);
  });

  it("결과 시나리오 id에서 세트 id를 손실 없이 복원한다", () => {
    const scenarioId = createPresetScenarioId("lr01-append", "layout-1-fixed");

    expect(presetIdFromScenarioId(scenarioId)).toBe("lr01-append");
  });
});
