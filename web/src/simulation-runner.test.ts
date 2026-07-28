import type {
  StandaloneSimulationInput,
  StandaloneSimulationReport,
} from "@simulator";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SanitizedPresetLayout } from "./preset";
import {
  runSimulationVariants,
  type SimulationProgress,
} from "./simulation-runner";

const runStandaloneSimulationMock = vi.hoisted(() => vi.fn());

vi.mock("@simulator", () => ({
  runStandaloneSimulation: runStandaloneSimulationMock,
}));

function legacyLayout(stateReadCbsCount: number): SanitizedPresetLayout {
  return {
    file: "synthetic.risup",
    format: "legacy",
    mainPrompt: {
      cbsCount: stateReadCbsCount,
      len: 8_000,
      stateReadCbsCount,
      volatileCbsCount: 0,
    },
  };
}

describe("simulation runner", () => {
  beforeEach(() => {
    runStandaloneSimulationMock.mockReset();
    runStandaloneSimulationMock.mockImplementation(
      async (
        input: StandaloneSimulationInput,
      ): Promise<StandaloneSimulationReport> => {
        const scenario = input.scenarios[0];
        return {
          costModel: input.costModel,
          results: input.cacheBackendPresets.map((backend) => ({
            cacheHitSimulatorName: backend,
            policyName: "production",
            requests: [],
            scenarioId: scenario.id,
            scenarioLabel: scenario.label,
            totalInputTokens: 0,
            totalNetSavedTokens: 0,
            totalReadTokens: 0,
            totalWriteTokens: 0,
          })),
          schemaVersion: 1,
        };
      },
    );
  });

  it("상태 읽기 CBS가 있으면 비관과 낙관을 한 실행에서 모두 계산한다", async () => {
    const progress: SimulationProgress[] = [];
    const variants = await runSimulationVariants(
      legacyLayout(1),
      (nextProgress) => progress.push(nextProgress),
    );

    expect(variants.map((variant) => variant.stateReadBehavior)).toEqual([
      "per-turn",
      "fixed",
    ]);
    expect(progress[0].completedRuns).toBe(0);
    expect(progress.at(-1)).toMatchObject({
      completedRuns: progress[0].totalRuns,
      currentRunLabel: null,
    });
    expect(progress[0].totalRuns).toBeGreaterThan(0);
    expect(progress[0].totalRuns % 2).toBe(0);
  });

  it("상태 읽기 CBS가 없으면 같은 결과를 두 번 계산하지 않는다", async () => {
    const progress: SimulationProgress[] = [];
    const variants = await runSimulationVariants(
      legacyLayout(0),
      (nextProgress) => progress.push(nextProgress),
    );

    expect(variants.map((variant) => variant.stateReadBehavior)).toEqual([
      "per-turn",
    ]);
    expect(progress.at(-1)).toMatchObject({
      completedRuns: progress[0].totalRuns,
      currentRunLabel: null,
    });
  });
});
