export {
  CacheHitSimulator,
  createCacheHitSimulator,
  type CacheHitSimulationRequest,
  type CacheHitSimulationResult,
  type CacheHitSimulatorOptions,
  type CacheHitSimulatorPreset,
  type CacheHitSimulatorTokenizer,
  type CacheWindowScope,
  type MarkerMatchMode,
} from "./cache-backend/cache-hit-simulator";
export {
  type CacheCostModel,
  type CachePolicyDecision,
  type ReplayCachePolicy,
  type ReplayCachePolicyFactory,
  type ReplayPolicyContext,
  type ScenarioRequest,
  type SimulationScenario,
} from "./contracts";
export {
  type JsonArray,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type LlmContentPart,
  type LlmImagePart,
  type LlmMessage,
  type LlmMessageRole,
  type LlmPromptCacheBreakpoint,
  type LlmStructuredPart,
  type LlmTextPart,
} from "./message-types";
export {
  replayScenario,
  type ReplayRequestLog,
  type ReplayResult,
  type ReplayScenarioOptions,
} from "./replay/replay";
export {
  simulate,
  type SimulationConfig,
  type SimulationReplayContext,
  type SimulationReport,
} from "./sim";
export { createSimulationRequestBody } from "./wire/create-simulation-request-body";
