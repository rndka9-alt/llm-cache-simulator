import type { LlmContentPart, LlmImagePart, LlmTextPart } from "llm-io";

export type {
  JsonArray,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  LlmContentPart,
  LlmImagePart,
  LlmMessage,
  LlmMessageRole,
  LlmPromptCacheBreakpoint,
  LlmTextPart,
} from "llm-io";

// 이전 공개 이름은 유지하되 실제 메시지 계약은 llm-io의 union을 기준으로 삼는다.
export type LlmStructuredPart = Exclude<
  LlmContentPart,
  LlmImagePart | LlmTextPart
>;
