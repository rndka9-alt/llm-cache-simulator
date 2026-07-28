/// <reference lib="webworker" />

import {
  runStandaloneSimulation,
  type StandaloneReplayResult,
  type StandaloneSimulationInput,
  type StandaloneSimulationReport,
} from "@simulator";
import {
  decodeRisup,
  sanitizePreset,
  type SanitizedPresetLayout,
} from "./preset";
import {
  assessScenarioPresetAvailability,
  createPresetScenarioId,
  SCENARIO_PRESETS,
  synthesizeScenarioBatch,
  synthesisOptionsSchema,
  type ScenarioEventMap,
} from "./scenario";
import type { WorkerRequest, WorkerResponse } from "./worker-contract";

declare const self: DedicatedWorkerGlobalScope;

const COST_MODEL = {
  readTokenSavingsRate: 0.9,
  writeTokenPremiumRate: 0.25,
};

let activeLayout: SanitizedPresetLayout | null = null;

function postResponse(response: WorkerResponse): void {
  self.postMessage(response);
}

function safeErrorMessage(error: unknown, stage: "decode" | "run"): string {
  if (stage === "decode") {
    return "프리셋을 해석할 수 없어요. 지원되는 .risup 또는 .risupreset 파일인지 확인해 주세요.";
  }
  return error instanceof Error
    ? error.message
    : "시뮬레이션 중 알 수 없는 오류가 발생했어요.";
}

async function decodeRequest(
  request: Extract<WorkerRequest, { type: "decode" }>,
): Promise<void> {
  const sourceBytes = new Uint8Array(request.bytes);
  const decodedPreset = await decodeRisup(
    sourceBytes,
    request.fileName.toLowerCase().endsWith(".risup"),
  );
  const layout = sanitizePreset(decodedPreset, request.fileName);
  activeLayout = layout;
  postResponse({ layout, type: "layout" });
}

async function runRequest(
  request: Extract<WorkerRequest, { type: "run" }>,
): Promise<void> {
  if (activeLayout === null) {
    throw new Error("먼저 프리셋 파일을 불러와 주세요.");
  }
  const layout = activeLayout;
  const applicablePresets = SCENARIO_PRESETS.filter(
    (preset) => assessScenarioPresetAvailability(layout, preset).available,
  );
  const results: StandaloneReplayResult[] = [];
  const events: ScenarioEventMap = {};
  postResponse({
    completedSets: 0,
    currentSetLabel: applicablePresets[0]?.label ?? null,
    totalSets: applicablePresets.length,
    type: "progress",
  });

  for (
    let presetIndex = 0;
    presetIndex < applicablePresets.length;
    presetIndex += 1
  ) {
    const preset = applicablePresets[presetIndex];
    const options = synthesisOptionsSchema.parse({
      ...preset.options,
      stateReadBehavior: request.stateReadBehavior,
    });
    const synthesized = synthesizeScenarioBatch(layout, options);
    for (const scenario of synthesized.scenarios) {
      const scenarioEvents = synthesized.events[scenario.id];
      if (scenarioEvents === undefined) {
        throw new Error(`Missing synthesized events for ${scenario.id}.`);
      }
      const scenarioId = createPresetScenarioId(preset.id, scenario.id);
      events[scenarioId] = scenarioEvents;
      const input: StandaloneSimulationInput = {
        cacheBackendPresets: ["calibrated", "pessimistic", "optimistic"],
        costModel: COST_MODEL,
        policies: ["production"],
        scenarios: [
          {
            ...scenario,
            id: scenarioId,
            label: `${preset.label} · ${scenario.label}`,
          },
        ],
        schemaVersion: 1,
      };
      const scenarioReport = await runStandaloneSimulation(input);
      results.push(...scenarioReport.results);
    }
    postResponse({
      completedSets: presetIndex + 1,
      currentSetLabel: applicablePresets[presetIndex + 1]?.label ?? null,
      totalSets: applicablePresets.length,
      type: "progress",
    });
  }

  const report: StandaloneSimulationReport = {
    costModel: COST_MODEL,
    results,
    schemaVersion: 1,
  };
  postResponse({ events, report, type: "complete" });
}

self.addEventListener(
  "message",
  (messageEvent: MessageEvent<WorkerRequest>) => {
    const request = messageEvent.data;
    const stage = request.type === "decode" ? "decode" : "run";
    const operation =
      request.type === "decode" ? decodeRequest(request) : runRequest(request);
    void operation.catch((error: unknown) => {
      postResponse({
        message: safeErrorMessage(error, stage),
        stage,
        type: "error",
      });
    });
  },
);
