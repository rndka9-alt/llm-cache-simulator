import { runStandaloneSimulation } from "@simulator";
import { describe, expect, it } from "vitest";
import { decodeRisup, encodeRisup, sanitizePreset } from "./preset";
import { synthesizeScenarios } from "./scenario";

describe("browser simulation pipeline", () => {
  it("합성 .risup을 숫자 레이아웃으로 환원해 코어 보고서까지 실행한다", async () => {
    const encoded = await encodeRisup(
      {
        promptTemplate: [
          {
            role: "system",
            text: "x".repeat(5_000),
            type: "plain",
            type2: "main",
          },
          { rangeEnd: "end", rangeStart: 0, type: "chat" },
        ],
      },
      true,
    );
    const decoded = await decodeRisup(encoded, true);
    const layout = sanitizePreset(decoded, "synthetic.risup");
    const scenarios = synthesizeScenarios(layout, {
      responseTokens: 100,
      sessionCount: 1,
      stateReadBehavior: "fixed",
      turnCount: 2,
    });

    const report = await runStandaloneSimulation({
      cacheBackendPresets: ["calibrated", "pessimistic", "optimistic"],
      costModel: {
        readTokenSavingsRate: 0.9,
        writeTokenPremiumRate: 0.25,
      },
      policies: ["production", "no-cache"],
      scenarios,
      schemaVersion: 1,
    });

    expect(report.results).toHaveLength(6);
    expect(report.results[0].requests[0]).not.toHaveProperty("requestBody");
    expect(layout).not.toHaveProperty("promptTemplate");
  });
});
