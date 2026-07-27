import type { LlmContentPart, LlmImagePart } from "../../../../../sim";

export function isImagePart(part: LlmContentPart): part is LlmImagePart {
  return part.type === "image";
}
