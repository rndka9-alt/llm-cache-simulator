import {
  runStandaloneSimulation,
  type StandaloneReplayResult,
  type StandaloneSimulationInput,
  type StandaloneSimulationReport,
} from "@simulator";
import { layoutReadsState, type SanitizedPresetLayout } from "./preset";
import {
  assessScenarioPresetAvailability,
  createPresetScenarioId,
  SCENARIO_PRESETS,
  synthesizeScenarioBatch,
  synthesisOptionsSchema,
  type ScenarioEventMap,
  type StateReadBehavior,
} from "./scenario";
import type { SimulationVariantResult } from "./worker-contract";

const COST_MODEL = {
  readTokenSavingsRate: 0.9,
  writeTokenPremiumRate: 0.25,
};

interface StateReadBehaviorRun {
  behavior: StateReadBehavior;
  label: string;
}

interface SimulationAccumulator {
  behavior: StateReadBehavior;
  events: ScenarioEventMap;
  results: StandaloneReplayResult[];
}

interface SimulationTask {
  accumulatorIndex: number;
  behaviorRun: StateReadBehaviorRun;
  preset: (typeof SCENARIO_PRESETS)[number];
}

export interface SimulationProgress {
  completedRuns: number;
  currentRunLabel: string | null;
  totalRuns: number;
}

const STATE_READ_BEHAVIOR_RUNS: readonly StateReadBehaviorRun[] = [
  { behavior: "per-turn", label: "비관" },
  { behavior: "fixed", label: "낙관" },
];

function taskLabel(task: SimulationTask, includesBothBehaviors: boolean) {
  return includesBothBehaviors
    ? `${task.behaviorRun.label} · ${task.preset.label}`
    : task.preset.label;
}

export async function runSimulationVariants(
  layout: SanitizedPresetLayout,
  reportProgress: (progress: SimulationProgress) => void,
): Promise<readonly SimulationVariantResult[]> {
  const applicablePresets = SCENARIO_PRESETS.filter(
    (preset) => assessScenarioPresetAvailability(layout, preset).available,
  );
  const behaviorRuns = layoutReadsState(layout)
    ? STATE_READ_BEHAVIOR_RUNS
    : STATE_READ_BEHAVIOR_RUNS.slice(0, 1);
  const accumulators: SimulationAccumulator[] = behaviorRuns.map(
    (behaviorRun) => ({
      behavior: behaviorRun.behavior,
      events: {},
      results: [],
    }),
  );
  const tasks = behaviorRuns.flatMap((behaviorRun, accumulatorIndex) =>
    applicablePresets.map((preset) => ({
      accumulatorIndex,
      behaviorRun,
      preset,
    })),
  );
  const includesBothBehaviors = behaviorRuns.length === 2;

  reportProgress({
    completedRuns: 0,
    currentRunLabel:
      tasks[0] === undefined
        ? null
        : taskLabel(tasks[0], includesBothBehaviors),
    totalRuns: tasks.length,
  });

  for (let taskIndex = 0; taskIndex < tasks.length; taskIndex += 1) {
    const task = tasks[taskIndex];
    const accumulator = accumulators[task.accumulatorIndex];
    const options = synthesisOptionsSchema.parse({
      ...task.preset.options,
      stateReadBehavior: task.behaviorRun.behavior,
    });
    const synthesized = synthesizeScenarioBatch(layout, options);
    for (const scenario of synthesized.scenarios) {
      const scenarioEvents = synthesized.events[scenario.id];
      if (scenarioEvents === undefined) {
        throw new Error(`Missing synthesized events for ${scenario.id}.`);
      }
      const scenarioId = createPresetScenarioId(task.preset.id, scenario.id);
      accumulator.events[scenarioId] = scenarioEvents;
      const input: StandaloneSimulationInput = {
        cacheBackendPresets: ["calibrated", "pessimistic", "optimistic"],
        costModel: COST_MODEL,
        policies: ["production"],
        scenarios: [
          {
            ...scenario,
            id: scenarioId,
            label: `${task.preset.label} · ${scenario.label}`,
          },
        ],
        schemaVersion: 1,
      };
      const scenarioReport = await runStandaloneSimulation(input);
      accumulator.results.push(...scenarioReport.results);
    }

    const nextTask = tasks[taskIndex + 1];
    reportProgress({
      completedRuns: taskIndex + 1,
      currentRunLabel:
        nextTask === undefined
          ? null
          : taskLabel(nextTask, includesBothBehaviors),
      totalRuns: tasks.length,
    });
  }

  return accumulators.map((accumulator) => {
    const report: StandaloneSimulationReport = {
      costModel: COST_MODEL,
      results: accumulator.results,
      schemaVersion: 1,
    };
    return {
      events: accumulator.events,
      report,
      stateReadBehavior: accumulator.behavior,
    };
  });
}
