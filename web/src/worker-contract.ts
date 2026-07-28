import type { StandaloneSimulationReport } from "@simulator";
import type { SanitizedPresetLayout } from "./preset";
import type { ScenarioEventMap, StateReadBehavior } from "./scenario";

export interface DecodeWorkerRequest {
  bytes: ArrayBuffer;
  fileName: string;
  type: "decode";
}

export interface RunWorkerRequest {
  stateReadBehavior: StateReadBehavior;
  type: "run";
}

export type WorkerRequest = DecodeWorkerRequest | RunWorkerRequest;

export interface LayoutWorkerResponse {
  layout: SanitizedPresetLayout;
  type: "layout";
}

export interface ProgressWorkerResponse {
  completedSets: number;
  currentSetLabel: string | null;
  totalSets: number;
  type: "progress";
}

export interface CompleteWorkerResponse {
  events: ScenarioEventMap;
  report: StandaloneSimulationReport;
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
