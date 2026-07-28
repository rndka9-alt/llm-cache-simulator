import type { StandaloneSimulationInput } from "@simulator";
import { z } from "zod";
import {
  sanitizedPresetLayoutSchema,
  type SanitizedCard,
  type SanitizedPresetLayout,
  type SanitizedText,
} from "../preset";

export const stateReadBehaviorSchema = z.enum(["both", "fixed", "per-turn"]);

export const synthesisOptionsSchema = z
  .object({
    responseTokens: z.number().int().min(50).max(8_000),
    sessionCount: z.number().int().min(1).max(30),
    stateReadBehavior: stateReadBehaviorSchema,
    turnCount: z.number().int().min(2).max(40),
  })
  .strict();

export type StateReadBehavior = z.infer<typeof stateReadBehaviorSchema>;
export type SynthesisOptions = z.infer<typeof synthesisOptionsSchema>;
export type SynthesizedScenario =
  StandaloneSimulationInput["scenarios"][number];
type SynthesizedMessage =
  SynthesizedScenario["requests"][number]["messages"][number];
type SynthesizedRole = SynthesizedMessage["role"];
type StateReadVariant = Exclude<StateReadBehavior, "both">;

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
  kind: "chat";
  rangeEnd: number | "end";
  rangeStart: number;
  systemize: boolean;
}

type DerivedCard = DerivedContentCard | DerivedChatCard;

interface RoomState {
  activeConditionalCards: boolean[];
  history: SynthesizedMessage[];
  memoryTokens: number[];
  memoryVersions: number[];
}

// 이 합성기는 프리셋 레이아웃에서 크기와 변동 지점을 유도하며 중립 벤치마크 계보와 별개다.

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
      return [];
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
  const order = layout.formatingOrder ?? [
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
  return order.flatMap((key, cardIndex): DerivedCard[] => {
    if (key === "chats") {
      return [
        {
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

function sampleGapMinutes(randomNumber: () => number): number {
  const roll = randomNumber();
  if (roll < 0.7) {
    return uniform(randomNumber, 0.5, 6);
  }
  if (roll < 0.9) {
    return uniform(randomNumber, 8, 25);
  }
  return uniform(randomNumber, 32, 75);
}

function createRoom(
  randomNumber: () => number,
  contentCards: readonly DerivedContentCard[],
): RoomState {
  return {
    activeConditionalCards: contentCards.map(
      (card) => !card.conditional || randomNumber() < 0.3,
    ),
    history: [],
    memoryTokens: contentCards.map((card) => card.tokens),
    memoryVersions: contentCards.map(() => 0),
  };
}

function stateReadVariants(
  behavior: StateReadBehavior,
  hasStateReads: boolean,
): readonly StateReadVariant[] {
  if (behavior === "both" && hasStateReads) {
    return ["fixed", "per-turn"];
  }
  return [behavior === "both" ? "fixed" : behavior];
}

function buildSessionScenario(
  layout: SanitizedPresetLayout,
  options: SynthesisOptions,
  sessionSeed: number,
  stateReadVariant: StateReadVariant,
): SynthesizedScenario {
  const randomNumber = createRandomNumberGenerator(sessionSeed * 7919 + 17);
  const derivedCards = deriveCards(layout);
  const contentCards = derivedCards.filter(
    (card): card is DerivedContentCard => card.kind === "content",
  );
  const staticTokens = contentCards.reduce(
    (total, card) => total + card.tokens,
    0,
  );
  const contextBudgetTokens = Math.max(
    60_000,
    Math.min(
      140_000,
      staticTokens * 2 + options.turnCount * (options.responseTokens + 300),
    ),
  );
  const memoryUpdateInterval = uniformInteger(randomNumber, 5, 8);
  const speakerTokens = contentCards
    .filter(
      (card) =>
        card.sourceType === "description" || card.sourceType === "persona",
    )
    .reduce((maximum, card) => Math.max(maximum, card.tokens), 0);
  const groupChat = speakerTokens > 0 && randomNumber() < 0.12;
  const roomSwitch =
    contentCards.some((card) => card.roomScoped) && randomNumber() < 0.12;
  const returnToFirstRoom = roomSwitch && randomNumber() < 0.5;
  const switchAtTurn = roomSwitch
    ? uniformInteger(randomNumber, 4, Math.max(5, options.turnCount - 3))
    : -1;
  const returnAtTurn = returnToFirstRoom
    ? Math.min(
        options.turnCount,
        switchAtTurn + uniformInteger(randomNumber, 2, 4),
      )
    : -1;
  const rooms = new Map<string, RoomState>();
  rooms.set("a", createRoom(randomNumber, contentCards));
  if (roomSwitch) {
    rooms.set("b", createRoom(randomNumber, contentCards));
  }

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
  ): SynthesizedMessage[] {
    const messages: SynthesizedMessage[] = [];
    let contentCardIndex = 0;
    let foundChatCard = false;
    derivedCards.forEach((card) => {
      if (card.kind === "chat") {
        foundChatCard = true;
        messages.push(...selectHistory(room.history, card));
        return;
      }
      const currentContentIndex = contentCardIndex;
      contentCardIndex += 1;
      if (
        card.conditional &&
        !room.activeConditionalCards[currentContentIndex]
      ) {
        return;
      }
      const versions = [
        card.roomScoped ? roomKey : "global",
        card.volatile ? `request-${requestSerial}` : "stable",
        card.stateRead && stateReadVariant === "per-turn"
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
      messages.push(
        makeSyntheticMessage(
          card.role,
          `${sessionSeed}:${card.cardIndex}:${versions.join(":")}`,
          room.memoryTokens[currentContentIndex],
        ),
      );
    });
    if (!foundChatCard) {
      messages.push(...room.history);
    }
    return messages;
  }

  function trimHistory(
    room: RoomState,
    roomKey: string,
    turn: number,
    nextRequestSerial: number,
  ): void {
    while (
      room.history.length > 4 &&
      assembleRequest(room, roomKey, turn, nextRequestSerial).reduce(
        (total, message) => total + estimateMessageTokens(message),
        0,
      ) > contextBudgetTokens
    ) {
      room.history.splice(0, 2);
    }
  }

  const requests: SynthesizedScenario["requests"][number][] = [];
  let currentRoomKey = "a";
  let requestSerial = 0;
  for (let turn = 1; turn <= options.turnCount; turn += 1) {
    if (turn === switchAtTurn) {
      currentRoomKey = "b";
    }
    if (turn === returnAtTurn) {
      currentRoomKey = "a";
    }
    const room = requireRoom(currentRoomKey);
    room.activeConditionalCards = room.activeConditionalCards.map(
      (active, contentCardIndex) => {
        if (!contentCards[contentCardIndex].conditional) {
          return true;
        }
        return randomNumber() < 0.7 ? active : randomNumber() < 0.3;
      },
    );
    if (turn % memoryUpdateInterval === 0) {
      contentCards.forEach((card, contentCardIndex) => {
        if (!card.memory) {
          return;
        }
        room.memoryVersions[contentCardIndex] += 1;
        room.memoryTokens[contentCardIndex] += uniformInteger(
          randomNumber,
          Math.max(1, Math.round(card.tokens * 0.125)),
          Math.max(2, Math.round(card.tokens * 0.5)),
        );
      });
    }
    if (randomNumber() < 0.06 && room.history.length >= 6) {
      const pairOffset = uniformInteger(randomNumber, 2, 3);
      const editIndex = room.history.length - pairOffset * 2 + 1;
      const edited = room.history[editIndex];
      if (edited !== undefined && edited.role === "assistant") {
        room.history[editIndex] = makeSyntheticMessage(
          "assistant",
          `${sessionSeed}:edited:${turn}:${editIndex}`,
          estimateMessageTokens(edited),
        );
      }
    }
    if (randomNumber() < 0.04 && room.history.length >= 4) {
      room.history.splice(
        room.history.length - 2 * uniformInteger(randomNumber, 1, 2),
      );
    }

    room.history.push(
      makeSyntheticMessage(
        "user",
        `${sessionSeed}:${currentRoomKey}:user:${turn}`,
        uniformInteger(randomNumber, 40, 400),
      ),
    );
    trimHistory(room, currentRoomKey, turn, requestSerial + 1);

    requestSerial += 1;
    requests.push({
      elapsedMinutes:
        requests.length === 0 ? 0 : sampleGapMinutes(randomNumber),
      messages: assembleRequest(room, currentRoomKey, turn, requestSerial),
    });

    if (randomNumber() < 0.22) {
      const rerollCount = uniformInteger(randomNumber, 1, 3);
      for (let reroll = 0; reroll < rerollCount; reroll += 1) {
        requestSerial += 1;
        requests.push({
          elapsedMinutes: uniform(randomNumber, 0.3, 1.5),
          messages: assembleRequest(room, currentRoomKey, turn, requestSerial),
        });
      }
    }

    room.history.push(
      makeSyntheticMessage(
        "assistant",
        `${sessionSeed}:${currentRoomKey}:assistant:${turn}`,
        Math.max(
          50,
          Math.round(options.responseTokens * uniform(randomNumber, 0.5, 1.5)),
        ),
      ),
    );
  }

  return {
    id: `layout-${sessionSeed}-${stateReadVariant}`,
    label: `layout session ${sessionSeed} · state ${stateReadVariant}`,
    requests,
  };
}

export function synthesizeScenarios(
  rawLayout: unknown,
  rawOptions: unknown,
): readonly SynthesizedScenario[] {
  const layout = sanitizedPresetLayoutSchema.parse(rawLayout);
  const options = synthesisOptionsSchema.parse(rawOptions);
  const hasStateReads = deriveCards(layout).some(
    (card) => card.kind === "content" && card.stateRead,
  );
  return Array.from(
    { length: options.sessionCount },
    (_, sessionIndex) => sessionIndex + 1,
  ).flatMap((sessionSeed) =>
    stateReadVariants(options.stateReadBehavior, hasStateReads).map(
      (stateReadVariant) =>
        buildSessionScenario(layout, options, sessionSeed, stateReadVariant),
    ),
  );
}
