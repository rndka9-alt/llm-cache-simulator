import type { StandaloneSimulationReport } from "@simulator";
import type { SanitizedPresetLayout } from "./preset";
import type { ScenarioEventMap, StateReadBehavior } from "./scenario";

export interface DecodeWorkerRequest {
  bytes: ArrayBuffer;
  fileName: string;
  type: "decode";
}

export interface RunWorkerRequest {
  type: "run";
}

export type WorkerRequest = DecodeWorkerRequest | RunWorkerRequest;

export interface LayoutWorkerResponse {
  layout: SanitizedPresetLayout;
  type: "layout";
}

export interface ProgressWorkerResponse {
  completedRuns: number;
  currentRunLabel: string | null;
  totalRuns: number;
  type: "progress";
}

export interface SimulationVariantResult {
  events: ScenarioEventMap;
  report: StandaloneSimulationReport;
  stateReadBehavior: StateReadBehavior;
}

export interface CompleteWorkerResponse {
  variants: readonly SimulationVariantResult[];
  type: "complete";
}

export interface ErrorWorkerResponse {
  message: string;
  stage: "decode" | "run";
  type: "error";
}

export type WorkerResponse =
  | LayoutWorkerResponse
  | ProgressWorkerResponse
  | CompleteWorkerResponse
  | ErrorWorkerResponse;
