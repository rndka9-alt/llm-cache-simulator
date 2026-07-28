/// <reference lib="webworker" />

import {
  decodeRisup,
  sanitizePreset,
  type SanitizedPresetLayout,
} from "./preset";
import { runSimulationVariants } from "./simulation-runner";
import type { WorkerRequest, WorkerResponse } from "./worker-contract";

declare const self: DedicatedWorkerGlobalScope;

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
  const variants = await runSimulationVariants(
    activeLayout,
    request.placements,
    (progress) => {
      postResponse({ ...progress, type: "progress" });
    },
  );
  postResponse({ type: "complete", variants });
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
