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
import { synthesizeScenarios, synthesisOptionsSchema } from "./scenario";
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
  const options = synthesisOptionsSchema.parse(request.options);
  const scenarios = synthesizeScenarios(activeLayout, options);
  const results: StandaloneReplayResult[] = [];
  postResponse({
    completedScenarios: 0,
    totalScenarios: scenarios.length,
    type: "progress",
  });

  for (
    let scenarioIndex = 0;
    scenarioIndex < scenarios.length;
    scenarioIndex += 1
  ) {
    const input: StandaloneSimulationInput = {
      cacheBackendPresets: ["calibrated", "pessimistic", "optimistic"],
      costModel: COST_MODEL,
      policies: ["production", "no-cache"],
      scenarios: [scenarios[scenarioIndex]],
      schemaVersion: 1,
    };
    const scenarioReport = await runStandaloneSimulation(input);
    results.push(...scenarioReport.results);
    postResponse({
      completedScenarios: scenarioIndex + 1,
      totalScenarios: scenarios.length,
      type: "progress",
    });
  }

  const report: StandaloneSimulationReport = {
    costModel: COST_MODEL,
    results,
    schemaVersion: 1,
  };
  postResponse({ report, type: "complete" });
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
