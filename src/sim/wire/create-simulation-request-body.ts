import type {
  JsonObject,
  LlmContentPart,
  LlmImagePart,
  LlmMessage,
  LlmTextPart,
} from "../message-types";

function isImagePart(part: LlmContentPart): part is LlmImagePart {
  return part.type === "image";
}

function isTextPart(part: LlmContentPart): part is LlmTextPart {
  return part.type === "text";
}

function toTextWirePart(part: LlmTextPart): JsonObject {
  const wirePart: JsonObject = {
    text: part.text,
    type: "text",
  };
  if (part.cacheBreakpoint !== undefined) {
    wirePart.prompt_cache_breakpoint = part.cacheBreakpoint;
  }
  return wirePart;
}

function toImageWirePart(part: LlmImagePart): JsonObject {
  const sourceType = part.source.type;
  const sourceUrl = part.source.url;
  if (sourceType !== "url" || typeof sourceUrl !== "string") {
    throw new Error(
      'Simulation image parts require a source with type "url" and a string url.',
    );
  }

  const wirePart: JsonObject = {
    image_url: { url: sourceUrl },
    type: "image_url",
  };
  if (part.cacheBreakpoint !== undefined) {
    wirePart.prompt_cache_breakpoint = part.cacheBreakpoint;
  }
  return wirePart;
}

function toStructuredWirePart(part: LlmContentPart): JsonObject {
  const wirePart: JsonObject = {};
  Object.entries(part).forEach(([key, value]) => {
    if (key === "cacheBreakpoint") {
      wirePart.prompt_cache_breakpoint = value;
      return;
    }
    wirePart[key] = value;
  });
  return wirePart;
}

function toWirePart(part: LlmContentPart): JsonObject {
  if (isTextPart(part)) {
    return toTextWirePart(part);
  }
  if (isImagePart(part)) {
    return toImageWirePart(part);
  }
  return toStructuredWirePart(part);
}

function toWireMessage(message: LlmMessage): JsonObject {
  const hasOnlyUnmarkedText = message.content.every(
    (part) => isTextPart(part) && part.cacheBreakpoint === undefined,
  );
  if (hasOnlyUnmarkedText) {
    return {
      content: message.content
        .filter((part): part is LlmTextPart => isTextPart(part))
        .map((part) => part.text)
        .join(""),
      role: message.role,
    };
  }

  return {
    content: message.content.map(toWirePart),
    role: message.role,
  };
}

// 캐시 backend가 관찰하는 wire shape만 만들며 실제 provider 요청 옵션은 다루지 않는다.
export function createSimulationRequestBody(options: {
  messages: readonly LlmMessage[];
  promptCacheKey: string;
}): JsonObject {
  return {
    messages: options.messages.map(toWireMessage),
    model: "offline-simulation-model",
    prompt_cache_key: options.promptCacheKey,
    prompt_cache_options: { mode: "explicit", ttl: "30m" },
  };
}
