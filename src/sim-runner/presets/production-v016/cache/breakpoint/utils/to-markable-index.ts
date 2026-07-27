import type { LlmMessage } from "../../../../../../sim";
import { isImagePart } from "../../utils/is-image-part";
import { isTextPart } from "../../utils/is-text-part";
import { MARKABLE_ROLES } from "../constants";

export function toMarkableIndex(
  messages: readonly LlmMessage[],
  index: number,
): number | null {
  for (let i = index; i >= 0; i -= 1) {
    if (
      MARKABLE_ROLES.has(messages[i].role) &&
      messages[i].content.some((part) => isTextPart(part) || isImagePart(part))
    ) {
      return i;
    }
  }
  return null;
}
