import { z } from "zod";

export const sanitizedTextSchema = z
  .object({
    cbsCount: z.number().int().nonnegative(),
    len: z.number().int().positive(),
    stateReadCbsCount: z.number().int().nonnegative(),
    volatileCbsCount: z.number().int().nonnegative(),
  })
  .strict();

export const sanitizedCardSchema = z
  .object({
    chatAsOriginalOnSystem: z.literal(true).optional(),
    defaultText: sanitizedTextSchema.optional(),
    depth: z.number().finite().optional(),
    innerFormat: sanitizedTextSchema.optional(),
    rangeEnd: z.union([z.number().finite(), z.literal("end")]).optional(),
    rangeStart: z.number().finite().optional(),
    role: z.enum(["user", "bot", "assistant", "system", "all"]).optional(),
    role2: z.enum(["user", "bot", "system"]).optional(),
    text: sanitizedTextSchema.optional(),
    type: z.string().min(1),
    type2: z.enum(["normal", "globalNote", "main"]).optional(),
  })
  .strict();

const sanitizedPromptSettingsSchema = z
  .object({
    customChainOfThought: z.boolean().optional(),
    maxThoughtTagDepth: z.number().finite().optional(),
    postEndInnerFormatLen: z.number().int().nonnegative().optional(),
    sendChatAsSystem: z.boolean().optional(),
    sendName: z.boolean().optional(),
    trimStartNewChat: z.boolean().optional(),
    utilOverride: z.boolean().optional(),
  })
  .strict();

const sanitizedLegacyLayoutSchema = z
  .object({
    file: z.string().min(1),
    format: z.literal("legacy"),
    formatingOrder: z.array(z.string()).optional(),
    globalNote: sanitizedTextSchema.optional(),
    jailbreak: sanitizedTextSchema.optional(),
    mainPrompt: sanitizedTextSchema.optional(),
  })
  .strict();

const sanitizedTemplateLayoutSchema = z
  .object({
    cardCount: z.number().int().nonnegative(),
    cards: z.array(sanitizedCardSchema),
    file: z.string().min(1),
    format: z.literal("template"),
    promptSettings: sanitizedPromptSettingsSchema.optional(),
    signature: z.string(),
  })
  .strict();

export const sanitizedPresetLayoutSchema = z.discriminatedUnion("format", [
  sanitizedLegacyLayoutSchema,
  sanitizedTemplateLayoutSchema,
]);

export type SanitizedText = z.infer<typeof sanitizedTextSchema>;
export type SanitizedCard = z.infer<typeof sanitizedCardSchema>;
export type SanitizedPresetLayout = z.infer<typeof sanitizedPresetLayoutSchema>;

function textReadsState(text: SanitizedText | undefined): boolean {
  return (text?.stateReadCbsCount ?? 0) > 0;
}

export function layoutReadsState(layout: SanitizedPresetLayout): boolean {
  if (layout.format === "template") {
    return layout.cards.some(
      (card) =>
        textReadsState(card.text) ||
        textReadsState(card.innerFormat) ||
        textReadsState(card.defaultText),
    );
  }
  return (
    textReadsState(layout.mainPrompt) ||
    textReadsState(layout.jailbreak) ||
    textReadsState(layout.globalNote)
  );
}

const VOLATILE_CBS_PATTERN =
  /\{\{[#/]?(?:date|time|datetimeformat|isodate|isotime|unixtime|message_date|message_time|message_idle_duration|idle_duration|random|roll|dice|pick)\b/gi;
const STATE_READ_CBS_PATTERN =
  /\{\{[#/]?(?:getvar|getglobalvar|tempvar|gettempvar|dictelement|objectelement|arrayelement|arraylength|element|ele)\b/gi;
const ANY_CBS_PATTERN = /\{\{/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function summarizeText(value: unknown): SanitizedText | undefined {
  if (typeof value !== "string" || value.length === 0) {
    return undefined;
  }
  return {
    cbsCount: countMatches(value, ANY_CBS_PATTERN),
    len: value.length,
    stateReadCbsCount: countMatches(value, STATE_READ_CBS_PATTERN),
    volatileCbsCount: countMatches(value, VOLATILE_CBS_PATTERN),
  };
}

function promptRole(value: unknown): "user" | "bot" | "system" | undefined {
  if (value === "user" || value === "bot" || value === "system") {
    return value;
  }
  return undefined;
}

function cacheRole(
  value: unknown,
): "user" | "assistant" | "system" | "all" | undefined {
  if (
    value === "user" ||
    value === "assistant" ||
    value === "system" ||
    value === "all"
  ) {
    return value;
  }
  return undefined;
}

function promptType2(
  value: unknown,
): "normal" | "globalNote" | "main" | undefined {
  if (value === "normal" || value === "globalNote" || value === "main") {
    return value;
  }
  return undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function summarizeCard(value: unknown): SanitizedCard {
  if (!isRecord(value)) {
    return { type: "invalid" };
  }

  switch (value.type) {
    case "plain":
    case "jailbreak":
    case "cot":
      return {
        role: promptRole(value.role),
        text: summarizeText(value.text),
        type: value.type,
        type2: promptType2(value.type2),
      };
    case "chatML":
      return { text: summarizeText(value.text), type: value.type };
    case "persona":
    case "description":
    case "lorebook":
    case "postEverything":
    case "memory":
      return {
        innerFormat: summarizeText(value.innerFormat),
        role2: promptRole(value.role2),
        type: value.type,
      };
    case "authornote":
      return {
        defaultText: summarizeText(value.defaultText),
        innerFormat: summarizeText(value.innerFormat),
        role2: promptRole(value.role2),
        type: value.type,
      };
    case "chat":
      return {
        chatAsOriginalOnSystem:
          value.chatAsOriginalOnSystem === true ? true : undefined,
        rangeEnd:
          value.rangeEnd === "end" ? "end" : finiteNumber(value.rangeEnd),
        rangeStart: finiteNumber(value.rangeStart),
        type: value.type,
      };
    case "cache":
      return {
        depth: finiteNumber(value.depth),
        role: cacheRole(value.role),
        type: value.type,
      };
    default:
      return { type: `unknown:${String(value.type)}` };
  }
}

function layoutSignature(cards: readonly SanitizedCard[]): string {
  return cards
    .map((card) => {
      if (card.type === "chat") {
        return `chat[${String(card.rangeStart)}..${String(card.rangeEnd)}]`;
      }
      const volatileCount =
        (card.text?.volatileCbsCount ?? 0) +
        (card.innerFormat?.volatileCbsCount ?? 0);
      return volatileCount > 0 ? `${card.type}~` : card.type;
    })
    .join(" > ");
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function pickPromptSettings(
  value: unknown,
): z.infer<typeof sanitizedPromptSettingsSchema> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return {
    customChainOfThought: optionalBoolean(value.customChainOfThought),
    maxThoughtTagDepth: finiteNumber(value.maxThoughtTagDepth),
    postEndInnerFormatLen:
      typeof value.postEndInnerFormat === "string"
        ? value.postEndInnerFormat.length
        : undefined,
    sendChatAsSystem: optionalBoolean(value.sendChatAsSystem),
    sendName: optionalBoolean(value.sendName),
    trimStartNewChat: optionalBoolean(value.trimStartNewChat),
    utilOverride: optionalBoolean(value.utilOverride),
  };
}

function stringArray(value: unknown): string[] | undefined {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    return undefined;
  }
  return value;
}

export function sanitizePreset(
  rawPreset: unknown,
  fileName: string,
): SanitizedPresetLayout {
  if (!isRecord(rawPreset)) {
    throw new Error("The decoded preset is not an object.");
  }
  const promptTemplate = rawPreset.promptTemplate;
  if (!Array.isArray(promptTemplate) || promptTemplate.length === 0) {
    return sanitizedPresetLayoutSchema.parse({
      file: fileName,
      format: "legacy",
      formatingOrder: stringArray(rawPreset.formatingOrder),
      globalNote: summarizeText(rawPreset.globalNote),
      jailbreak: summarizeText(rawPreset.jailbreak),
      mainPrompt: summarizeText(rawPreset.mainPrompt),
    });
  }

  const cards = promptTemplate.map(summarizeCard);
  return sanitizedPresetLayoutSchema.parse({
    cardCount: cards.length,
    cards,
    file: fileName,
    format: "template",
    promptSettings: pickPromptSettings(rawPreset.promptSettings),
    signature: layoutSignature(cards),
  });
}
