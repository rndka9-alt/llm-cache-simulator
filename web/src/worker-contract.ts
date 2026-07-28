import type { StandaloneSimulationReport } from "@simulator";
import type { SanitizedPresetLayout } from "./preset";
import type { SynthesisOptions } from "./scenario";

export interface DecodeWorkerRequest {
  bytes: ArrayBuffer;
  fileName: string;
  type: "decode";
}

export interface RunWorkerRequest {
  options: SynthesisOptions;
  type: "run";
}

export type WorkerRequest = DecodeWorkerRequest | RunWorkerRequest;

export interface LayoutWorkerResponse {
  layout: SanitizedPresetLayout;
  type: "layout";
}

export interface ProgressWorkerResponse {
  completedScenarios: number;
  totalScenarios: number;
  type: "progress";
}

export interface CompleteWorkerResponse {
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
