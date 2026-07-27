import type { LlmContentPart, LlmTextPart } from "../../../../../sim";

export function isTextPart(part: LlmContentPart): part is LlmTextPart {
  return part.type === "text";
}
