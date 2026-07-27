export type JsonPrimitive = string | number | boolean | null;

export type JsonArray = readonly JsonValue[];

export interface JsonObject {
  [key: string]: JsonValue | undefined;
}

export type JsonValue = JsonPrimitive | JsonObject | JsonArray;

export type LlmMessageRole = "system" | "user" | "assistant" | "tool";

export interface LlmPromptCacheBreakpoint extends JsonObject {
  mode: "explicit";
}

export interface LlmTextPart extends JsonObject {
  cacheBreakpoint?: LlmPromptCacheBreakpoint;
  text: string;
  type: "text";
}

export interface LlmImagePart extends JsonObject {
  cacheBreakpoint?: LlmPromptCacheBreakpoint;
  source: JsonObject;
  type: "image";
}

export interface LlmStructuredPart extends JsonObject {
  type: string;
}

export type LlmContentPart = LlmTextPart | LlmImagePart | LlmStructuredPart;

export interface LlmMessage {
  content: readonly LlmContentPart[];
  role: LlmMessageRole;
}
