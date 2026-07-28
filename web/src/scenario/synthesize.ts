import type { StandaloneSimulationInput } from "@simulator";
import { z } from "zod";
import {
  sanitizedPresetLayoutSchema,
  type SanitizedCard,
  type SanitizedPresetLayout,
  type SanitizedText,
} from "../preset";

export const stateReadBehaviorSchema = z.enum(["fixed", "per-turn"]);

export const DEFAULT_LEGACY_FORMATTING_ORDER: readonly string[] = [
  "main",
  "description",
  "personaPrompt",
  "chats",
  "lastChat",
  "jailbreak",
  "lorebook",
  "globalNote",
  "authorNote",
];

const probabilitySchema = z.number().finite().min(0).max(1);

const conditionalLoreBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fixed") }).strict(),
  z
    .object({
      initialActiveProbability: probabilitySchema,
      keepActiveProbability: probabilitySchema,
      mode: z.literal("probabilistic"),
      reactivateProbability: probabilitySchema,
    })
    .strict(),
  z.object({ mode: z.literal("round-robin") }).strict(),
]);

const gapBehaviorSchema = z.discriminatedUnion("mode", [
  z
    .object({
      longMaximumMinutes: z.number().finite().positive(),
      longMinimumMinutes: z.number().finite().positive(),
      mediumCumulativeProbability: probabilitySchema,
      mediumMaximumMinutes: z.number().finite().positive(),
      mediumMinimumMinutes: z.number().finite().positive(),
      mode: z.literal("mixed"),
      shortMaximumMinutes: z.number().finite().positive(),
      shortMinimumMinutes: z.number().finite().positive(),
      shortProbability: probabilitySchema,
    })
    .strict()
    .refine(
      (behavior) =>
        behavior.shortProbability <= behavior.mediumCumulativeProbability &&
        behavior.shortMinimumMinutes <= behavior.shortMaximumMinutes &&
        behavior.mediumMinimumMinutes <= behavior.mediumMaximumMinutes &&
        behavior.longMinimumMinutes <= behavior.longMaximumMinutes,
      "Mixed request gap probabilities and ranges must be ordered.",
    ),
  z
    .object({
      maximumMinutes: z.number().finite().positive(),
      minimumMinutes: z.number().finite().positive(),
      mode: z.literal("range"),
    })
    .strict()
    .refine(
      (behavior) => behavior.minimumMinutes <= behavior.maximumMinutes,
      "Request gap range must be ordered.",
    ),
]);

const longIdleBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off") }).strict(),
  z
    .object({
      everyTurns: z.number().int().positive().max(120),
      maximumMinutes: z.number().finite().positive(),
      minimumMinutes: z.number().finite().positive(),
      mode: z.literal("scheduled"),
    })
    .strict()
    .refine(
      (behavior) => behavior.minimumMinutes <= behavior.maximumMinutes,
      "Long idle range must be ordered.",
    ),
]);

const memoryUpdateBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off") }).strict(),
  z
    .object({
      everyTurns: z.number().int().positive().max(120),
      growthTokens: z.number().int().positive(),
      mode: z.literal("fixed"),
    })
    .strict(),
  z
    .object({
      growthMaximumRatio: z.number().finite().positive(),
      growthMinimumRatio: z.number().finite().positive(),
      maximumTurns: z.number().int().positive().max(120),
      minimumTurns: z.number().int().positive().max(120),
      mode: z.literal("relative-range"),
    })
    .strict()
    .refine(
      (behavior) =>
        behavior.minimumTurns <= behavior.maximumTurns &&
        behavior.growthMinimumRatio <= behavior.growthMaximumRatio,
      "Memory update ranges must be ordered.",
    ),
]);

const midEditBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off") }).strict(),
  z
    .object({
      everyTurns: z.number().int().positive().max(120),
      mode: z.literal("scheduled"),
    })
    .strict(),
  z
    .object({
      mode: z.literal("probabilistic"),
      probability: probabilitySchema,
    })
    .strict(),
]);

const roomBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off") }).strict(),
  z
    .object({
      maximumReturnTurns: z.number().int().positive().max(120),
      minimumReturnTurns: z.number().int().positive().max(120),
      mode: z.literal("single-switch"),
      returnProbability: probabilitySchema,
      switchProbability: probabilitySchema,
    })
    .strict()
    .refine(
      (behavior) => behavior.minimumReturnTurns <= behavior.maximumReturnTurns,
      "Room return range must be ordered.",
    ),
  z
    .object({
      everyTurns: z.number().int().positive().max(120),
      mode: z.literal("ping-pong"),
    })
    .strict(),
]);

const trimBudgetBehaviorSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("layout-derived") }).strict(),
  z
    .object({
      mode: z.literal("fixed"),
      tokens: z.number().int().positive(),
    })
    .strict(),
]);

export const behaviorProfileSchema = z
  .object({
    assistantMinimumTokens: z.number().int().positive(),
    assistantMultiplierMaximum: z.number().finite().positive(),
    assistantMultiplierMinimum: z.number().finite().positive(),
    cbsVolatileBehavior: z.enum([
      "layout-derived",
      "fixed",
      "single-per-request",
    ]),
    conditionalLore: conditionalLoreBehaviorSchema,
    depthNote: z.boolean(),
    gap: gapBehaviorSchema,
    groupSpeakerSwapProbability: probabilitySchema,
    longIdle: longIdleBehaviorSchema,
    memoryUpdate: memoryUpdateBehaviorSchema,
    midEdit: midEditBehaviorSchema,
    rerollProbability: probabilitySchema,
    rollbackProbability: probabilitySchema,
    room: roomBehaviorSchema,
    trimBudget: trimBudgetBehaviorSchema,
    userMaximumTokens: z.number().int().positive(),
    userMinimumTokens: z.number().int().positive(),
  })
  .strict()
  .refine(
    (profile) =>
      profile.assistantMultiplierMinimum <=
        profile.assistantMultiplierMaximum &&
      profile.userMinimumTokens <= profile.userMaximumTokens,
    "Assistant and user token ranges must be ordered.",
  );

export type BehaviorProfile = z.infer<typeof behaviorProfileSchema>;

export const DEFAULT_BEHAVIOR_PROFILE: BehaviorProfile = {
  assistantMinimumTokens: 50,
  assistantMultiplierMaximum: 1.5,
  assistantMultiplierMinimum: 0.5,
  cbsVolatileBehavior: "layout-derived",
  conditionalLore: {
    initialActiveProbability: 0.3,
    keepActiveProbability: 0.7,
    mode: "probabilistic",
    reactivateProbability: 0.3,
  },
  depthNote: false,
  gap: {
    longMaximumMinutes: 75,
    longMinimumMinutes: 32,
    mediumCumulativeProbability: 0.9,
    mediumMaximumMinutes: 25,
    mediumMinimumMinutes: 8,
    mode: "mixed",
    shortMaximumMinutes: 6,
    shortMinimumMinutes: 0.5,
    shortProbability: 0.7,
  },
  groupSpeakerSwapProbability: 0.12,
  longIdle: { mode: "off" },
  memoryUpdate: {
    growthMaximumRatio: 0.5,
    growthMinimumRatio: 0.125,
    maximumTurns: 8,
    minimumTurns: 5,
    mode: "relative-range",
  },
  midEdit: { mode: "probabilistic", probability: 0.06 },
  rerollProbability: 0.22,
  rollbackProbability: 0.04,
  room: {
    maximumReturnTurns: 4,
    minimumReturnTurns: 2,
    mode: "single-switch",
    returnProbability: 0.5,
    switchProbability: 0.12,
  },
  trimBudget: { mode: "layout-derived" },
  userMaximumTokens: 400,
  userMinimumTokens: 40,
};

export const synthesisOptionsSchema = z
  .object({
    behaviorProfile: behaviorProfileSchema.default(DEFAULT_BEHAVIOR_PROFILE),
    responseTokens: z.number().int().min(50).max(8_000),
    sessionCount: z.number().int().min(1).max(30),
    stateReadBehavior: stateReadBehaviorSchema,
    turnCount: z.number().int().min(2).max(120),
  })
  .strict();

export type StateReadBehavior = z.infer<typeof stateReadBehaviorSchema>;
export type SynthesisOptions = z.infer<typeof synthesisOptionsSchema>;
export type SynthesizedScenario =
  StandaloneSimulationInput["scenarios"][number];
export type ScenarioEventCacheImpact = "loss" | "neutral";
export type ScenarioEventType =
  | "long-idle"
  | "lore-toggle"
  | "memory-update"
  | "mid-edit"
  | "reroll"
  | "rollback"
  | "room-change"
  | "trim"
  | "volatile-cbs";

export interface ScenarioEvent {
  cacheImpact: ScenarioEventCacheImpact;
  label: string;
  type: ScenarioEventType;
}

export type ScenarioRequestEventMap = Record<number, readonly ScenarioEvent[]>;
export type ScenarioEventMap = Record<string, ScenarioRequestEventMap>;

export interface CardMessagePosition {
  afterMessageIndex: number | null;
  messageIndexes: readonly number[];
}

export type ScenarioRequestCardMessageMap = Record<
  number,
  Record<number, CardMessagePosition>
>;
export type ScenarioCardMessageMap = Record<
  string,
  ScenarioRequestCardMessageMap
>;

export interface SynthesizedScenarioBatch {
  cardMessages: ScenarioCardMessageMap;
  events: ScenarioEventMap;
  scenarios: readonly SynthesizedScenario[];
}

type SynthesizedMessage =
  SynthesizedScenario["requests"][number]["messages"][number];
type SynthesizedRole = SynthesizedMessage["role"];

interface BuiltScenario {
  cardMessages: ScenarioRequestCardMessageMap;
  events: ScenarioRequestEventMap;
  scenario: SynthesizedScenario;
}

interface AssembledRequest {
  cardMessages: Record<number, CardMessagePosition>;
  messages: SynthesizedMessage[];
  volatileCbsChanged: boolean;
}

interface DerivedContentCard {
  cardIndex: number;
  conditional: boolean;
  kind: "content";
  memory: boolean;
  role: SynthesizedRole;
  roomScoped: boolean;
  sourceType: string;
  stateRead: boolean;
  tokens: number;
  volatile: boolean;
}

interface DerivedChatCard {
  cardIndex: number;
  kind: "chat";
  rangeEnd: number | "end";
  rangeStart: number;
  systemize: boolean;
}

interface DerivedBoundaryCard {
  cardIndex: number;
  kind: "boundary";
}

type DerivedCard = DerivedBoundaryCard | DerivedContentCard | DerivedChatCard;

interface RoomState {
  activeConditionalCards: boolean[];
  history: SynthesizedMessage[];
  memoryTokens: number[];
  memoryVersions: number[];
}

// 이 합성기는 프리셋 레이아웃에서 크기와 변동 지점을 유도하며 중립 벤치마크 계보와 별개다.

const LONG_IDLE_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "TTL 초과 자리비움",
  type: "long-idle",
};
const LORE_TOGGLE_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "조건부 로어 토글",
  type: "lore-toggle",
};
const MEMORY_UPDATE_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "메모리 갱신",
  type: "memory-update",
};
const MID_EDIT_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "과거 메시지 수정",
  type: "mid-edit",
};
const REROLL_EVENT: ScenarioEvent = {
  cacheImpact: "neutral",
  label: "리롤",
  type: "reroll",
};
const ROLLBACK_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "롤백",
  type: "rollback",
};
const ROOM_RETURN_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "방 복귀",
  type: "room-change",
};
const ROOM_SWITCH_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "방 전환",
  type: "room-change",
};
const TRIM_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "컨텍스트 트림",
  type: "trim",
};
const VOLATILE_CBS_EVENT: ScenarioEvent = {
  cacheImpact: "loss",
  label: "휘발 CBS 변동",
  type: "volatile-cbs",
};

function createRandomNumberGenerator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function uniform(
  randomNumber: () => number,
  minimum: number,
  maximum: number,
): number {
  return minimum + randomNumber() * (maximum - minimum);
}

function uniformInteger(
  randomNumber: () => number,
  minimum: number,
  maximum: number,
): number {
  return Math.floor(uniform(randomNumber, minimum, maximum + 1));
}

function hashText(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function makeSyntheticMessage(
  role: SynthesizedRole,
  identity: string,
  tokens: number,
): SynthesizedMessage {
  const normalizedTokens = Math.max(1, Math.round(tokens));
  const unitTokens = Math.max(1, Math.ceil(normalizedTokens / 10_000));
  const unitCharacters = unitTokens * 4;
  const code = hashText(identity).toString(16).padStart(8, "0");
  const content = code
    .repeat(Math.ceil(unitCharacters / code.length))
    .slice(0, unitCharacters);
  return {
    content,
    repeat: Math.ceil(normalizedTokens / unitTokens),
    role,
  };
}

function estimateMessageTokens(message: SynthesizedMessage): number {
  return Math.ceil((message.content.length * (message.repeat ?? 1)) / 4);
}

function textTokens(text: SanitizedText | undefined): number {
  return text === undefined ? 0 : Math.max(1, Math.round(text.len / 4));
}

function cardTokens(card: SanitizedCard): number {
  return (
    textTokens(card.text) +
    textTokens(card.innerFormat) +
    textTokens(card.defaultText)
  );
}

function cardHasVolatileContent(card: SanitizedCard): boolean {
  return (
    (card.text?.volatileCbsCount ?? 0) +
      (card.innerFormat?.volatileCbsCount ?? 0) +
      (card.defaultText?.volatileCbsCount ?? 0) >
    0
  );
}

function cardReadsState(card: SanitizedCard): boolean {
  return (
    (card.text?.stateReadCbsCount ?? 0) +
      (card.innerFormat?.stateReadCbsCount ?? 0) +
      (card.defaultText?.stateReadCbsCount ?? 0) >
    0
  );
}

function toMessageRole(
  role: SanitizedCard["role"] | SanitizedCard["role2"],
): SynthesizedRole {
  if (role === "user") {
    return "user";
  }
  if (role === "bot" || role === "assistant") {
    return "assistant";
  }
  return "system";
}

function deriveTemplateCards(
  layout: Extract<SanitizedPresetLayout, { format: "template" }>,
): DerivedCard[] {
  return layout.cards.flatMap((card, cardIndex): DerivedCard[] => {
    if (card.type === "chat") {
      return [
        {
          cardIndex,
          kind: "chat",
          rangeEnd: card.rangeEnd ?? "end",
          rangeStart: card.rangeStart ?? 0,
          systemize:
            layout.promptSettings?.sendChatAsSystem === true &&
            card.chatAsOriginalOnSystem !== true,
        },
      ];
    }
    const tokens = cardTokens(card);
    if (tokens === 0 || card.type === "cache") {
      return [{ cardIndex, kind: "boundary" }];
    }
    return [
      {
        cardIndex,
        conditional: card.type === "lorebook",
        kind: "content",
        memory: card.type === "memory",
        role: toMessageRole(card.role ?? card.role2),
        roomScoped:
          card.type === "description" ||
          card.type === "persona" ||
          card.type === "lorebook",
        sourceType: card.type,
        stateRead: cardReadsState(card),
        tokens,
        volatile: cardHasVolatileContent(card),
      },
    ];
  });
}

function legacyTextForKey(
  layout: Extract<SanitizedPresetLayout, { format: "legacy" }>,
  key: string,
): SanitizedText | undefined {
  if (key === "main") {
    return layout.mainPrompt;
  }
  if (key === "jailbreak") {
    return layout.jailbreak;
  }
  if (key === "globalNote") {
    return layout.globalNote;
  }
  return undefined;
}

function deriveLegacyCards(
  layout: Extract<SanitizedPresetLayout, { format: "legacy" }>,
): DerivedCard[] {
  const order = layout.formatingOrder ?? DEFAULT_LEGACY_FORMATTING_ORDER;
  return order.flatMap((key, cardIndex): DerivedCard[] => {
    if (key === "chats") {
      return [
        {
          cardIndex,
          kind: "chat",
          rangeEnd: -1,
          rangeStart: 0,
          systemize: false,
        },
      ];
    }
    if (key === "lastChat") {
      return [
        {
          cardIndex,
          kind: "chat",
          rangeEnd: "end",
          rangeStart: -1,
          systemize: false,
        },
      ];
    }
    const text = legacyTextForKey(layout, key);
    const tokens = textTokens(text);
    if (text === undefined || tokens === 0) {
      return [];
    }
    return [
      {
        cardIndex,
        conditional: false,
        kind: "content",
        memory: false,
        role: "system",
        roomScoped: false,
        sourceType: key,
        stateRead: text.stateReadCbsCount > 0,
        tokens,
        volatile: text.volatileCbsCount > 0,
      },
    ];
  });
}

function deriveCards(layout: SanitizedPresetLayout): DerivedCard[] {
  return layout.format === "template"
    ? deriveTemplateCards(layout)
    : deriveLegacyCards(layout);
}

function normalizeRangeIndex(index: number, historyLength: number): number {
  if (index === -1000) {
    return 0;
  }
  if (index < 0) {
    return Math.max(0, historyLength + index);
  }
  return Math.min(index, historyLength);
}

function selectHistory(
  history: readonly SynthesizedMessage[],
  card: DerivedChatCard,
): SynthesizedMessage[] {
  const rangeStart = normalizeRangeIndex(card.rangeStart, history.length);
  const rangeEnd =
    card.rangeStart === -1000 || card.rangeEnd === "end"
      ? history.length
      : normalizeRangeIndex(card.rangeEnd, history.length);
  if (rangeStart >= rangeEnd) {
    return [];
  }
  return history.slice(rangeStart, rangeEnd).map((message) => {
    if (card.systemize) {
      return { ...message, role: "system" };
    }
    return message;
  });
}

function sampleGapMinutes(
  randomNumber: () => number,
  behaviorProfile: BehaviorProfile,
  turn: number,
): number {
  if (
    behaviorProfile.longIdle.mode === "scheduled" &&
    turn % behaviorProfile.longIdle.everyTurns === 0
  ) {
    return uniform(
      randomNumber,
      behaviorProfile.longIdle.minimumMinutes,
      behaviorProfile.longIdle.maximumMinutes,
    );
  }
  if (behaviorProfile.gap.mode === "range") {
    return uniform(
      randomNumber,
      behaviorProfile.gap.minimumMinutes,
      behaviorProfile.gap.maximumMinutes,
    );
  }
  const roll = randomNumber();
  if (roll < behaviorProfile.gap.shortProbability) {
    return uniform(
      randomNumber,
      behaviorProfile.gap.shortMinimumMinutes,
      behaviorProfile.gap.shortMaximumMinutes,
    );
  }
  if (roll < behaviorProfile.gap.mediumCumulativeProbability) {
    return uniform(
      randomNumber,
      behaviorProfile.gap.mediumMinimumMinutes,
      behaviorProfile.gap.mediumMaximumMinutes,
    );
  }
  return uniform(
    randomNumber,
    behaviorProfile.gap.longMinimumMinutes,
    behaviorProfile.gap.longMaximumMinutes,
  );
}

function createRoom(
  randomNumber: () => number,
  contentCards: readonly DerivedContentCard[],
  conditionalLore: BehaviorProfile["conditionalLore"],
): RoomState {
  return {
    activeConditionalCards: contentCards.map((card, contentCardIndex) => {
      if (!card.conditional || conditionalLore.mode === "fixed") {
        return true;
      }
      if (conditionalLore.mode === "round-robin") {
        return contentCardIndex % 2 === 0;
      }
      return randomNumber() < conditionalLore.initialActiveProbability;
    }),
    history: [],
    memoryTokens: contentCards.map((card) => card.tokens),
    memoryVersions: contentCards.map(() => 0),
  };
}

function resolveMemoryUpdateInterval(
  behavior: BehaviorProfile["memoryUpdate"],
  randomNumber: () => number,
): number | null {
  if (behavior.mode === "off") {
    return null;
  }
  if (behavior.mode === "fixed") {
    return behavior.everyTurns;
  }
  return uniformInteger(
    randomNumber,
    behavior.minimumTurns,
    behavior.maximumTurns,
  );
}

function shouldEditHistory(
  behavior: BehaviorProfile["midEdit"],
  randomNumber: () => number,
  turn: number,
): boolean {
  if (behavior.mode === "off") {
    return false;
  }
  if (behavior.mode === "scheduled") {
    return turn % behavior.everyTurns === 0;
  }
  return randomNumber() < behavior.probability;
}

function buildSessionScenario(
  layout: SanitizedPresetLayout,
  options: SynthesisOptions,
  sessionSeed: number,
): BuiltScenario {
  const randomNumber = createRandomNumberGenerator(sessionSeed * 7919 + 17);
  const behaviorProfile = options.behaviorProfile;
  const stateReadBehavior = options.stateReadBehavior;
  const derivedCards = deriveCards(layout);
  const contentCards = derivedCards.filter(
    (card): card is DerivedContentCard => card.kind === "content",
  );
  const staticTokens = contentCards.reduce(
    (total, card) => total + card.tokens,
    0,
  );
  const contextBudgetTokens =
    behaviorProfile.trimBudget.mode === "fixed"
      ? behaviorProfile.trimBudget.tokens
      : Math.max(
          60_000,
          Math.min(
            140_000,
            staticTokens * 2 +
              options.turnCount * (options.responseTokens + 300),
          ),
        );
  const memoryUpdateInterval = resolveMemoryUpdateInterval(
    behaviorProfile.memoryUpdate,
    randomNumber,
  );
  const speakerTokens = contentCards
    .filter(
      (card) =>
        card.sourceType === "description" || card.sourceType === "persona",
    )
    .reduce((maximum, card) => Math.max(maximum, card.tokens), 0);
  const groupChat =
    speakerTokens > 0 &&
    randomNumber() < behaviorProfile.groupSpeakerSwapProbability;
  const roomSwitch =
    behaviorProfile.room.mode === "single-switch" &&
    contentCards.some((card) => card.roomScoped) &&
    randomNumber() < behaviorProfile.room.switchProbability;
  const returnToFirstRoom =
    roomSwitch &&
    behaviorProfile.room.mode === "single-switch" &&
    randomNumber() < behaviorProfile.room.returnProbability;
  const switchAtTurn = roomSwitch
    ? uniformInteger(randomNumber, 4, Math.max(5, options.turnCount - 3))
    : -1;
  const returnAtTurn =
    returnToFirstRoom && behaviorProfile.room.mode === "single-switch"
      ? Math.min(
          options.turnCount,
          switchAtTurn +
            uniformInteger(
              randomNumber,
              behaviorProfile.room.minimumReturnTurns,
              behaviorProfile.room.maximumReturnTurns,
            ),
        )
      : -1;
  const hasSecondRoom = roomSwitch || behaviorProfile.room.mode === "ping-pong";
  const rooms = new Map<string, RoomState>();
  rooms.set(
    "a",
    createRoom(randomNumber, contentCards, behaviorProfile.conditionalLore),
  );
  if (hasSecondRoom) {
    rooms.set(
      "b",
      createRoom(randomNumber, contentCards, behaviorProfile.conditionalLore),
    );
  }
  const forcedVolatileContentIndex =
    behaviorProfile.cbsVolatileBehavior === "single-per-request"
      ? contentCards.findIndex((card) => card.volatile)
      : -1;
  const depthNoteContentIndex = behaviorProfile.depthNote
    ? contentCards.findIndex((card) => card.sourceType === "authornote")
    : -1;

  function requireRoom(roomKey: string): RoomState {
    const room = rooms.get(roomKey);
    if (room === undefined) {
      throw new Error(`Missing synthesized room ${roomKey}.`);
    }
    return room;
  }

  function assembleRequest(
    room: RoomState,
    roomKey: string,
    turn: number,
    requestSerial: number,
  ): AssembledRequest {
    const cardMessages: Record<number, CardMessagePosition> = {};
    const messages: SynthesizedMessage[] = [];
    const history = [...room.history];
    let contentCardIndex = 0;
    let foundChatCard = false;
    let volatileCbsChanged = false;

    function createContentMessage(
      card: DerivedContentCard,
      currentContentIndex: number,
    ): SynthesizedMessage {
      const cardIsVolatile =
        behaviorProfile.cbsVolatileBehavior === "layout-derived"
          ? card.volatile
          : currentContentIndex === forcedVolatileContentIndex;
      if (cardIsVolatile) {
        volatileCbsChanged = true;
      }
      const versions = [
        card.roomScoped ? roomKey : "global",
        cardIsVolatile ? `request-${requestSerial}` : "stable",
        card.stateRead && stateReadBehavior === "per-turn"
          ? `turn-${turn}`
          : "state-fixed",
        card.memory
          ? `memory-${room.memoryVersions[currentContentIndex]}`
          : "memory-static",
        groupChat &&
        (card.sourceType === "description" || card.sourceType === "persona")
          ? `speaker-${turn % 3}`
          : "speaker-static",
      ];
      return makeSyntheticMessage(
        card.role,
        `${sessionSeed}:${card.cardIndex}:${versions.join(":")}`,
        room.memoryTokens[currentContentIndex],
      );
    }

    if (depthNoteContentIndex >= 0) {
      const depthNoteCard = contentCards[depthNoteContentIndex];
      history.splice(
        Math.max(0, history.length - 3),
        0,
        createContentMessage(depthNoteCard, depthNoteContentIndex),
      );
    }

    derivedCards.forEach((card) => {
      const firstMessageIndex = messages.length;
      if (card.kind === "boundary") {
        cardMessages[card.cardIndex] = {
          afterMessageIndex: messages.length === 0 ? null : messages.length - 1,
          messageIndexes: [],
        };
        return;
      }
      if (card.kind === "chat") {
        foundChatCard = true;
        messages.push(...selectHistory(history, card));
        cardMessages[card.cardIndex] = {
          afterMessageIndex: messages.length === 0 ? null : messages.length - 1,
          messageIndexes: Array.from(
            { length: messages.length - firstMessageIndex },
            (_, messageOffset) => firstMessageIndex + messageOffset,
          ),
        };
        return;
      }
      const currentContentIndex = contentCardIndex;
      contentCardIndex += 1;
      if (currentContentIndex === depthNoteContentIndex) {
        cardMessages[card.cardIndex] = {
          afterMessageIndex: messages.length === 0 ? null : messages.length - 1,
          messageIndexes: [],
        };
        return;
      }
      if (
        card.conditional &&
        !room.activeConditionalCards[currentContentIndex]
      ) {
        cardMessages[card.cardIndex] = {
          afterMessageIndex: messages.length === 0 ? null : messages.length - 1,
          messageIndexes: [],
        };
        return;
      }
      messages.push(createContentMessage(card, currentContentIndex));
      cardMessages[card.cardIndex] = {
        afterMessageIndex: messages.length - 1,
        messageIndexes: [messages.length - 1],
      };
    });
    if (!foundChatCard) {
      messages.push(...history);
    }
    return { cardMessages, messages, volatileCbsChanged };
  }

  function trimHistory(
    room: RoomState,
    roomKey: string,
    turn: number,
    nextRequestSerial: number,
  ): boolean {
    let trimmed = false;
    while (
      room.history.length > 4 &&
      assembleRequest(room, roomKey, turn, nextRequestSerial).messages.reduce(
        (total, message) => total + estimateMessageTokens(message),
        0,
      ) > contextBudgetTokens
    ) {
      room.history.splice(0, 2);
      trimmed = true;
    }
    return trimmed;
  }

  const requests: SynthesizedScenario["requests"][number][] = [];
  const cardMessages: ScenarioRequestCardMessageMap = {};
  const events: ScenarioRequestEventMap = {};
  let currentRoomKey = "a";
  let requestSerial = 0;

  function appendRequest(
    elapsedMinutes: number,
    assembledRequest: AssembledRequest,
    requestEvents: readonly ScenarioEvent[],
  ): void {
    const requestIndex = requests.length;
    requests.push({ elapsedMinutes, messages: assembledRequest.messages });
    cardMessages[requestIndex] = assembledRequest.cardMessages;
    events[requestIndex] = assembledRequest.volatileCbsChanged
      ? [...requestEvents, VOLATILE_CBS_EVENT]
      : [...requestEvents];
  }

  for (let turn = 1; turn <= options.turnCount; turn += 1) {
    const turnEvents: ScenarioEvent[] = [];
    const previousRoomKey = currentRoomKey;
    if (behaviorProfile.room.mode === "ping-pong") {
      currentRoomKey =
        Math.floor((turn - 1) / behaviorProfile.room.everyTurns) % 2 === 0
          ? "a"
          : "b";
    } else if (turn === switchAtTurn) {
      currentRoomKey = "b";
    }
    if (turn === returnAtTurn) {
      currentRoomKey = "a";
    }
    if (currentRoomKey !== previousRoomKey) {
      turnEvents.push(
        currentRoomKey === "a" ? ROOM_RETURN_EVENT : ROOM_SWITCH_EVENT,
      );
    }
    const room = requireRoom(currentRoomKey);
    const conditionalLore = behaviorProfile.conditionalLore;
    if (conditionalLore.mode === "probabilistic") {
      let loreToggled = false;
      room.activeConditionalCards = room.activeConditionalCards.map(
        (active, contentCardIndex) => {
          if (!contentCards[contentCardIndex].conditional) {
            return true;
          }
          const nextActive =
            randomNumber() < conditionalLore.keepActiveProbability
              ? active
              : randomNumber() < conditionalLore.reactivateProbability;
          if (nextActive !== active) {
            loreToggled = true;
          }
          return nextActive;
        },
      );
      if (loreToggled) {
        turnEvents.push(LORE_TOGGLE_EVENT);
      }
    } else if (conditionalLore.mode === "round-robin") {
      const conditionalIndexes = contentCards.flatMap(
        (card, contentCardIndex) =>
          card.conditional ? [contentCardIndex] : [],
      );
      if (conditionalIndexes.length > 0) {
        const toggledIndex =
          conditionalIndexes[(turn - 1) % conditionalIndexes.length];
        room.activeConditionalCards[toggledIndex] =
          !room.activeConditionalCards[toggledIndex];
        turnEvents.push(LORE_TOGGLE_EVENT);
      }
    }
    if (memoryUpdateInterval !== null && turn % memoryUpdateInterval === 0) {
      let memoryUpdated = false;
      contentCards.forEach((card, contentCardIndex) => {
        if (!card.memory) {
          return;
        }
        memoryUpdated = true;
        room.memoryVersions[contentCardIndex] += 1;
        if (behaviorProfile.memoryUpdate.mode === "fixed") {
          room.memoryTokens[contentCardIndex] +=
            behaviorProfile.memoryUpdate.growthTokens;
        } else if (behaviorProfile.memoryUpdate.mode === "relative-range") {
          room.memoryTokens[contentCardIndex] += uniformInteger(
            randomNumber,
            Math.max(
              1,
              Math.round(
                card.tokens * behaviorProfile.memoryUpdate.growthMinimumRatio,
              ),
            ),
            Math.max(
              2,
              Math.round(
                card.tokens * behaviorProfile.memoryUpdate.growthMaximumRatio,
              ),
            ),
          );
        }
      });
      if (memoryUpdated) {
        turnEvents.push(MEMORY_UPDATE_EVENT);
      }
    }
    if (
      shouldEditHistory(behaviorProfile.midEdit, randomNumber, turn) &&
      room.history.length >= 6
    ) {
      const pairOffset = uniformInteger(randomNumber, 2, 3);
      const editIndex = room.history.length - pairOffset * 2 + 1;
      const edited = room.history[editIndex];
      if (edited !== undefined && edited.role === "assistant") {
        room.history[editIndex] = makeSyntheticMessage(
          "assistant",
          `${sessionSeed}:edited:${turn}:${editIndex}`,
          estimateMessageTokens(edited),
        );
        turnEvents.push(MID_EDIT_EVENT);
      }
    }
    if (
      randomNumber() < behaviorProfile.rollbackProbability &&
      room.history.length >= 4
    ) {
      room.history.splice(
        room.history.length - 2 * uniformInteger(randomNumber, 1, 2),
      );
      turnEvents.push(ROLLBACK_EVENT);
    }

    room.history.push(
      makeSyntheticMessage(
        "user",
        `${sessionSeed}:${currentRoomKey}:user:${turn}`,
        uniformInteger(
          randomNumber,
          behaviorProfile.userMinimumTokens,
          behaviorProfile.userMaximumTokens,
        ),
      ),
    );
    if (trimHistory(room, currentRoomKey, turn, requestSerial + 1)) {
      turnEvents.push(TRIM_EVENT);
    }

    requestSerial += 1;
    const elapsedMinutes =
      requests.length === 0
        ? 0
        : sampleGapMinutes(randomNumber, behaviorProfile, turn);
    if (elapsedMinutes > 30) {
      turnEvents.push(LONG_IDLE_EVENT);
    }
    appendRequest(
      elapsedMinutes,
      assembleRequest(room, currentRoomKey, turn, requestSerial),
      turnEvents,
    );

    if (randomNumber() < behaviorProfile.rerollProbability) {
      const rerollCount = uniformInteger(randomNumber, 1, 3);
      for (let reroll = 0; reroll < rerollCount; reroll += 1) {
        requestSerial += 1;
        appendRequest(
          uniform(randomNumber, 0.3, 1.5),
          assembleRequest(room, currentRoomKey, turn, requestSerial),
          [REROLL_EVENT],
        );
      }
    }

    room.history.push(
      makeSyntheticMessage(
        "assistant",
        `${sessionSeed}:${currentRoomKey}:assistant:${turn}`,
        Math.max(
          behaviorProfile.assistantMinimumTokens,
          Math.round(
            options.responseTokens *
              uniform(
                randomNumber,
                behaviorProfile.assistantMultiplierMinimum,
                behaviorProfile.assistantMultiplierMaximum,
              ),
          ),
        ),
      ),
    );
  }

  return {
    cardMessages,
    events,
    scenario: {
      id: `layout-${sessionSeed}-${stateReadBehavior}`,
      label: `layout session ${sessionSeed} · state ${stateReadBehavior}`,
      requests,
    },
  };
}

export function synthesizeScenarioBatch(
  rawLayout: unknown,
  rawOptions: unknown,
): SynthesizedScenarioBatch {
  const layout = sanitizedPresetLayoutSchema.parse(rawLayout);
  const options = synthesisOptionsSchema.parse(rawOptions);
  const builtScenarios = Array.from(
    { length: options.sessionCount },
    (_, sessionIndex) => sessionIndex + 1,
  ).map((sessionSeed) => buildSessionScenario(layout, options, sessionSeed));
  const events: ScenarioEventMap = {};
  const cardMessages: ScenarioCardMessageMap = {};
  builtScenarios.forEach((builtScenario) => {
    cardMessages[builtScenario.scenario.id] = builtScenario.cardMessages;
    events[builtScenario.scenario.id] = builtScenario.events;
  });
  return {
    cardMessages,
    events,
    scenarios: builtScenarios.map((builtScenario) => builtScenario.scenario),
  };
}

export function synthesizeScenarios(
  rawLayout: unknown,
  rawOptions: unknown,
): readonly SynthesizedScenario[] {
  return synthesizeScenarioBatch(rawLayout, rawOptions).scenarios;
}
