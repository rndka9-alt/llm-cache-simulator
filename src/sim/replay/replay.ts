import {
  CacheHitSimulator,
  type CacheHitSimulationResult,
} from "../cache-backend/cache-hit-simulator";
import type {
  CacheCostModel,
  ReplayCachePolicy,
  SimulationScenario,
} from "../contracts";
import type { JsonObject, LlmMessage } from "../message-types";
import { createSimulationRequestBody } from "../wire/create-simulation-request-body";

export interface ReplayRequestLog extends CacheHitSimulationResult {
  anchorIndexes: readonly number[];
  atMinute: number;
  consecutiveEpochResets: number;
  elapsedMinutes: number;
  netSavedTokens: number;
  policyMarkerCount: number;
  policyMarkerRoles: readonly string[];
  promptCacheKey: string;
  requestBody: JsonObject;
  requestIndex: number;
}

export interface ReplayResult {
  cacheHitSimulatorName: string;
  logs: readonly ReplayRequestLog[];
  policyName: string;
  totalInputTokens: number;
  totalNetSavedTokens: number;
  totalReadTokens: number;
  totalWriteTokens: number;
  scenarioId: string;
  scenarioLabel: string;
}

function countPolicyMarkers(messages: readonly LlmMessage[]): {
  count: number;
  roles: readonly string[];
} {
  let count = 0;
  const roles: string[] = [];
  messages.forEach((message) => {
    message.content.forEach((part) => {
      if (part.type === "text" && part.cacheBreakpoint !== undefined) {
        count += 1;
        roles.push(message.role);
      }
    });
  });
  return { count, roles };
}

function validateRate(name: string, rate: number): void {
  if (!Number.isFinite(rate) || rate < 0) {
    throw new RangeError(
      `Cache cost model ${name} must be a non-negative finite number.`,
    );
  }
}

function calculateRequestNetSavedTokens(
  readTokens: number,
  writeTokens: number,
  costModel: CacheCostModel,
): number {
  return (
    readTokens * costModel.readTokenSavingsRate -
    writeTokens * costModel.writeTokenPremiumRate
  );
}

export interface ReplayScenarioOptions {
  cacheHitSimulator: CacheHitSimulator;
  costModel: CacheCostModel;
  policy: ReplayCachePolicy;
  scenario: SimulationScenario;
}

export async function replayScenario(
  options: ReplayScenarioOptions,
): Promise<ReplayResult> {
  const { cacheHitSimulator, costModel, policy, scenario } = options;
  validateRate("readTokenSavingsRate", costModel.readTokenSavingsRate);
  validateRate("writeTokenPremiumRate", costModel.writeTokenPremiumRate);
  const logs: ReplayRequestLog[] = [];
  let atMinute = 0;

  for (
    let requestIndex = 0;
    requestIndex < scenario.requests.length;
    requestIndex += 1
  ) {
    const request = scenario.requests[requestIndex];
    if (
      !Number.isFinite(request.elapsedMinutes) ||
      request.elapsedMinutes < 0
    ) {
      throw new RangeError(
        `Scenario ${scenario.id} request ${requestIndex} has invalid elapsedMinutes.`,
      );
    }
    atMinute += request.elapsedMinutes;
    const decision = await policy.apply(request.messages, { atMinute });
    const markerObservation = countPolicyMarkers(decision.messages);
    const requestBody = createSimulationRequestBody({
      messages: decision.messages,
      promptCacheKey: decision.promptCacheKey,
    });
    const accounting = cacheHitSimulator.process({
      atMinute,
      promptCacheKey: decision.promptCacheKey,
      requestBody,
    });
    logs.push({
      ...accounting,
      anchorIndexes: decision.anchorIndexes,
      atMinute,
      consecutiveEpochResets: decision.consecutiveEpochResets,
      elapsedMinutes: request.elapsedMinutes,
      netSavedTokens: calculateRequestNetSavedTokens(
        accounting.readTokens,
        accounting.writeTokens,
        costModel,
      ),
      policyMarkerCount: markerObservation.count,
      policyMarkerRoles: markerObservation.roles,
      promptCacheKey: decision.promptCacheKey,
      requestBody,
      requestIndex,
    });
  }

  return {
    cacheHitSimulatorName: cacheHitSimulator.name,
    logs,
    policyName: policy.name,
    totalInputTokens: logs.reduce((total, log) => total + log.inputTokens, 0),
    totalNetSavedTokens: logs.reduce(
      (total, log) => total + log.netSavedTokens,
      0,
    ),
    totalReadTokens: logs.reduce((total, log) => total + log.readTokens, 0),
    totalWriteTokens: logs.reduce((total, log) => total + log.writeTokens, 0),
    scenarioId: scenario.id,
    scenarioLabel: scenario.label,
  };
}
