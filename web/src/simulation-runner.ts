import {
  createProductionCachePolicy,
  simulate,
  type LlmMessage,
  type ReplayResult,
  type SimulationReport,
  type SimulationScenario,
  type StandaloneReplayResult,
  type StandaloneSimulationReport,
} from "@simulator";
import {
  createStaticBreakpointPolicy,
  limitBreakpointPlacements,
  resolveBreakpointRequest,
  type BreakpointDiagnostic,
  type BreakpointPlacement,
  type BreakpointPlacementResolution,
} from "./breakpoint-policy";
import { layoutReadsState, type SanitizedPresetLayout } from "./preset";
import {
  assessScenarioPresetAvailability,
  createPresetScenarioId,
  DEFAULT_LEGACY_FORMATTING_ORDER,
  SCENARIO_PRESETS,
  synthesizeScenarioBatch,
  synthesisOptionsSchema,
  type ScenarioEventMap,
  type ScenarioRequestCardMessageMap,
  type StateReadBehavior,
  type SynthesizedScenario,
} from "./scenario";
import type { SimulationVariantResult } from "./worker-contract";

const COST_MODEL = {
  readTokenSavingsRate: 0.9,
  writeTokenPremiumRate: 0.25,
};
const CACHE_BACKEND_PRESETS = [
  "calibrated",
  "pessimistic",
  "optimistic",
] as const;
const MINIMUM_CACHEABLE_PREFIX_TOKENS = 1_024;
interface StateReadBehaviorRun {
  behavior: StateReadBehavior;
  label: string;
}

interface MutableBreakpointDiagnostic {
  assistantFallbackCount: number;
  belowMinimumRequestCount: number;
  cardIndex: number;
  hadReuse: boolean;
  hadWrite: boolean;
  id: string;
  ignored: boolean;
  unmarkedRequestCount: number;
}

interface SimulationAccumulator {
  behavior: StateReadBehavior;
  diagnostics: Record<string, MutableBreakpointDiagnostic[]>;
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

function toLlmMessage(
  message: SynthesizedScenario["requests"][number]["messages"][number],
): LlmMessage {
  return {
    content: [
      { text: message.content.repeat(message.repeat ?? 1), type: "text" },
    ],
    role: message.role,
  };
}

function toSimulationScenario(
  scenario: SynthesizedScenario,
  id: string,
  label: string,
): SimulationScenario {
  return {
    id,
    label,
    requests: scenario.requests.map((request) => ({
      elapsedMinutes: request.elapsedMinutes,
      messages: request.messages.map(toLlmMessage),
    })),
  };
}

function toStandaloneReplayResult(
  result: ReplayResult,
): StandaloneReplayResult {
  return {
    cacheHitSimulatorName: result.cacheHitSimulatorName,
    policyName: result.policyName,
    requests: result.logs.map((log) => ({
      anchorIndexes: log.anchorIndexes,
      atMinute: log.atMinute,
      elapsedMinutes: log.elapsedMinutes,
      inputTokens: log.inputTokens,
      markerPrefixTokens: log.markerPrefixTokens,
      netSavedTokens: log.netSavedTokens,
      policyMarkerCount: log.policyMarkerCount,
      readTokens: log.readTokens,
      requestIndex: log.requestIndex,
      wireMarkerCount: log.wireMarkerCount,
      writeTokens: log.writeTokens,
    })),
    scenarioId: result.scenarioId,
    scenarioLabel: result.scenarioLabel,
    totalInputTokens: result.totalInputTokens,
    totalNetSavedTokens: result.totalNetSavedTokens,
    totalReadTokens: result.totalReadTokens,
    totalWriteTokens: result.totalWriteTokens,
  };
}

function chatCardIndexes(layout: SanitizedPresetLayout): ReadonlySet<number> {
  if (layout.format === "template") {
    return new Set(
      layout.cards.flatMap((card, cardIndex) =>
        card.type === "chat" ? [cardIndex] : [],
      ),
    );
  }
  const order = layout.formatingOrder ?? DEFAULT_LEGACY_FORMATTING_ORDER;
  return new Set(
    order.flatMap((key, cardIndex) =>
      key === "chats" || key === "lastChat" ? [cardIndex] : [],
    ),
  );
}

function createMutableDiagnostics(
  placements: readonly BreakpointPlacement[],
): MutableBreakpointDiagnostic[] {
  const ids = placements.map((placement) => placement.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error("Breakpoint placement ids must be unique.");
  }
  const limited = limitBreakpointPlacements(placements);
  const appliedIds = new Set(limited.applied.map((placement) => placement.id));
  return placements.map((placement) => ({
    assistantFallbackCount: 0,
    belowMinimumRequestCount: 0,
    cardIndex: placement.cardIndex,
    hadReuse: false,
    hadWrite: false,
    id: placement.id,
    ignored: !appliedIds.has(placement.id),
    unmarkedRequestCount: 0,
  }));
}

function createDiagnosticsByPreset(
  presetIds: readonly string[],
  placements: readonly BreakpointPlacement[],
): Record<string, MutableBreakpointDiagnostic[]> {
  return Object.fromEntries(
    presetIds.map((presetId) => [
      presetId,
      createMutableDiagnostics(placements),
    ]),
  );
}

function requirePresetDiagnostics(
  diagnostics: Record<string, MutableBreakpointDiagnostic[]>,
  presetId: string,
): MutableBreakpointDiagnostic[] {
  const presetDiagnostics = diagnostics[presetId];
  if (presetDiagnostics === undefined) {
    throw new Error(`Missing breakpoint diagnostics for preset ${presetId}.`);
  }
  return presetDiagnostics;
}

function requireMutableDiagnostic(
  diagnostics: readonly MutableBreakpointDiagnostic[],
  placementId: string,
): MutableBreakpointDiagnostic {
  const diagnostic = diagnostics.find(
    (candidate) => candidate.id === placementId,
  );
  if (diagnostic === undefined) {
    throw new Error(`Missing breakpoint diagnostic for ${placementId}.`);
  }
  return diagnostic;
}

function requirePlacementResolution(
  resolutions: readonly BreakpointPlacementResolution[],
  placementId: string,
): BreakpointPlacementResolution {
  const resolution = resolutions.find(
    (candidate) => candidate.id === placementId,
  );
  if (resolution === undefined) {
    throw new Error(`Missing breakpoint resolution for ${placementId}.`);
  }
  return resolution;
}

function collectBreakpointDiagnostics(
  diagnostics: readonly MutableBreakpointDiagnostic[],
  report: SimulationReport,
  scenario: SimulationScenario,
  requestCardMessages: ScenarioRequestCardMessageMap,
  placements: readonly BreakpointPlacement[],
  chatIndexes: ReadonlySet<number>,
): void {
  const calibratedResult = report.results.find(
    (result) => result.cacheHitSimulatorName === "calibrated",
  );
  if (calibratedResult === undefined) {
    throw new Error("Missing calibrated breakpoint simulation result.");
  }
  scenario.requests.forEach((request, requestIndex) => {
    const cardMessages = requestCardMessages[requestIndex];
    const log = calibratedResult.logs[requestIndex];
    if (cardMessages === undefined || log === undefined) {
      throw new Error(
        `Missing breakpoint request data for request ${requestIndex}.`,
      );
    }
    const resolution = resolveBreakpointRequest(
      request.messages,
      cardMessages,
      placements,
      chatIndexes,
    );
    placements.forEach((placement) => {
      const diagnostic = requireMutableDiagnostic(diagnostics, placement.id);
      const placementResolution = requirePlacementResolution(
        resolution.placements,
        placement.id,
      );
      diagnostic.assistantFallbackCount +=
        placementResolution.assistantFallbackCount;
      if (placementResolution.anchorIndexes.length === 0) {
        diagnostic.unmarkedRequestCount += 1;
        return;
      }
      let requestWasBelowMinimum = false;
      placementResolution.anchorIndexes.forEach((anchorIndex) => {
        const markerPosition = log.anchorIndexes.indexOf(anchorIndex);
        const prefixTokens = log.markerPrefixTokens[markerPosition];
        if (markerPosition < 0 || prefixTokens === undefined) {
          throw new Error(
            `Missing marker observation for message ${anchorIndex}.`,
          );
        }
        if (prefixTokens < MINIMUM_CACHEABLE_PREFIX_TOKENS) {
          requestWasBelowMinimum = true;
          return;
        }
        if (log.readTokens >= prefixTokens) {
          diagnostic.hadReuse = true;
        }
        if (log.writeTokens > 0 && prefixTokens > log.readTokens) {
          diagnostic.hadWrite = true;
        }
      });
      if (requestWasBelowMinimum) {
        diagnostic.belowMinimumRequestCount += 1;
      }
    });
  });
}

function finalizeDiagnostics(
  diagnostics: readonly MutableBreakpointDiagnostic[],
): readonly BreakpointDiagnostic[] {
  return diagnostics.map((diagnostic) => ({
    assistantFallbackCount: diagnostic.assistantFallbackCount,
    belowMinimumRequestCount: diagnostic.belowMinimumRequestCount,
    cardIndex: diagnostic.cardIndex,
    id: diagnostic.id,
    status: diagnostic.ignored
      ? "ignored"
      : diagnostic.hadReuse
        ? "effective"
        : diagnostic.hadWrite
          ? "no-reuse"
          : "no-write",
    unmarkedRequestCount: diagnostic.unmarkedRequestCount,
  }));
}

function finalizeDiagnosticsByPreset(
  diagnostics: Record<string, MutableBreakpointDiagnostic[]>,
): Record<string, readonly BreakpointDiagnostic[]> {
  return Object.fromEntries(
    Object.entries(diagnostics).map(([presetId, presetDiagnostics]) => [
      presetId,
      finalizeDiagnostics(presetDiagnostics),
    ]),
  );
}

export async function runSimulationVariants(
  layout: SanitizedPresetLayout,
  placements: readonly BreakpointPlacement[],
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
      diagnostics: createDiagnosticsByPreset(
        applicablePresets.map((preset) => preset.id),
        placements,
      ),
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
  const limitedPlacements = limitBreakpointPlacements(placements).applied;
  const fixedBreakpointMode = limitedPlacements.length > 0;
  const chatIndexes = chatCardIndexes(layout);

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
      const requestCardMessages = synthesized.cardMessages[scenario.id];
      if (scenarioEvents === undefined || requestCardMessages === undefined) {
        throw new Error(`Missing synthesized metadata for ${scenario.id}.`);
      }
      const scenarioId = createPresetScenarioId(task.preset.id, scenario.id);
      const simulationScenario = toSimulationScenario(
        scenario,
        scenarioId,
        `${task.preset.label} · ${scenario.label}`,
      );
      accumulator.events[scenarioId] = scenarioEvents;
      const report = await simulate({
        cacheHitSimulatorPresets: CACHE_BACKEND_PRESETS,
        costModel: COST_MODEL,
        policyFactories: [
          fixedBreakpointMode
            ? () =>
                createStaticBreakpointPolicy(
                  limitedPlacements,
                  requestCardMessages,
                  chatIndexes,
                )
            : createProductionCachePolicy,
        ],
        prepareReplay() {},
        scenarios: [simulationScenario],
      });
      accumulator.results.push(...report.results.map(toStandaloneReplayResult));
      if (fixedBreakpointMode) {
        collectBreakpointDiagnostics(
          requirePresetDiagnostics(accumulator.diagnostics, task.preset.id),
          report,
          simulationScenario,
          requestCardMessages,
          limitedPlacements,
          chatIndexes,
        );
      }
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
      diagnostics: finalizeDiagnosticsByPreset(accumulator.diagnostics),
      events: accumulator.events,
      report,
      stateReadBehavior: accumulator.behavior,
    };
  });
}
