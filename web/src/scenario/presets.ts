import type { SanitizedCard, SanitizedPresetLayout } from "../preset";
import {
  DEFAULT_BEHAVIOR_PROFILE,
  type BehaviorProfile,
  type SynthesisOptions,
} from "./synthesize";

export type RequiredLayoutFeature =
  | "conditional-lore"
  | "depth-note"
  | "group-speaker"
  | "memory"
  | "room-scoped"
  | "volatile-cbs";

export interface ScenarioPreset {
  description: string;
  id: string;
  label: string;
  options: Omit<SynthesisOptions, "stateReadBehavior">;
  requiredLayoutFeature?: RequiredLayoutFeature;
}

export interface ScenarioPresetAvailability {
  available: boolean;
  reason: string | null;
}

const LONG_RUN_BEHAVIOR_PROFILE: BehaviorProfile = {
  ...DEFAULT_BEHAVIOR_PROFILE,
  assistantMinimumTokens: 150,
  assistantMultiplierMaximum: 1.4,
  assistantMultiplierMinimum: 0.6,
  cbsVolatileBehavior: "fixed",
  conditionalLore: { mode: "fixed" },
  gap: { maximumMinutes: 4, minimumMinutes: 1, mode: "range" },
  groupSpeakerSwapProbability: 0,
  longIdle: { mode: "off" },
  memoryUpdate: { mode: "off" },
  midEdit: { mode: "off" },
  rerollProbability: 0,
  rollbackProbability: 0,
  room: { mode: "off" },
  trimBudget: { mode: "fixed", tokens: 70_000 },
  userMaximumTokens: 200,
  userMinimumTokens: 80,
};

function createLongRunOptions(
  behaviorOverrides: Partial<BehaviorProfile> = {},
  responseTokens = 600,
): Omit<SynthesisOptions, "stateReadBehavior"> {
  return {
    behaviorProfile: {
      ...LONG_RUN_BEHAVIOR_PROFILE,
      ...behaviorOverrides,
    },
    responseTokens,
    sessionCount: 1,
    turnCount: 60,
  };
}

export const DEFAULT_SCENARIO_PRESET: ScenarioPreset = {
  description: "현재와 같은 확률 혼합으로 여러 사용 패턴을 함께 봐요.",
  id: "default-mixed",
  label: "기본 · 혼합 사용 패턴",
  options: {
    behaviorProfile: DEFAULT_BEHAVIOR_PROFILE,
    responseTokens: 1_000,
    sessionCount: 3,
    turnCount: 20,
  },
};

export const SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  DEFAULT_SCENARIO_PRESET,
  {
    description: "대화가 바뀌지 않고 길게 누적되는 기준선이에요.",
    id: "lr01-append",
    label: "순수 append 장기 세션",
    options: createLongRunOptions(),
  },
  {
    description: "각 턴에서 50% 확률로 응답을 다시 생성해요.",
    id: "lr02-reroll-heavy",
    label: "리롤 헤비 유저 (턴당 50%)",
    options: createLongRunOptions({ rerollProbability: 0.5 }),
  },
  {
    description: "조건부 로어 카드 하나가 매턴 번갈아 켜지고 꺼져요.",
    id: "lr03-lore-churn",
    label: "조건부 로어 매턴 토글",
    options: createLongRunOptions({
      conditionalLore: { mode: "round-robin" },
    }),
    requiredLayoutFeature: "conditional-lore",
  },
  {
    description: "CBS가 있는 카드 하나를 매 요청 변동시켜요.",
    id: "lr04-cbs-volatile",
    label: "CBS 랜덤 매크로 카드",
    options: createLongRunOptions({
      cbsVolatileBehavior: "single-per-request",
    }),
    requiredLayoutFeature: "volatile-cbs",
  },
  {
    description: "메모리 카드가 6턴마다 200토큰씩 갱신돼요.",
    id: "lr05-memory",
    label: "메모리 요약 6턴 주기 갱신",
    options: createLongRunOptions({
      memoryUpdate: {
        everyTurns: 6,
        growthTokens: 200,
        mode: "fixed",
      },
    }),
    requiredLayoutFeature: "memory",
  },
  {
    description: "긴 응답과 30K 예산으로 오래된 대화를 계속 잘라내요.",
    id: "lr06-trim-rolling",
    label: "포화 컨텍스트 상시 트림",
    options: createLongRunOptions(
      { trimBudget: { mode: "fixed", tokens: 30_000 } },
      1_200,
    ),
  },
  {
    description: "그룹 채팅의 화자 카드가 매턴 바뀌어요.",
    id: "lr07-group-swap",
    label: "그룹 채팅 화자 카드 매턴 스왑",
    options: createLongRunOptions({ groupSpeakerSwapProbability: 1 }),
    requiredLayoutFeature: "group-speaker",
  },
  {
    description: "두 대화방을 6턴마다 오가며 캐시 재사용을 살펴봐요.",
    id: "lr08-room-pingpong",
    label: "두 방 6턴 주기 왕복 (TTL 이내)",
    options: createLongRunOptions({
      room: { everyTurns: 6, mode: "ping-pong" },
    }),
    requiredLayoutFeature: "room-scoped",
  },
  {
    description: "작가노트 카드가 최근 대화 안의 depth 위치로 이동해요.",
    id: "lr09-depth-note",
    label: "depth 작가노트 매턴 이동",
    options: createLongRunOptions({ depthNote: true }),
    requiredLayoutFeature: "depth-note",
  },
  {
    description: "3턴마다 과거 응답 하나를 같은 위치에서 수정해요.",
    id: "lr10-mid-edit",
    label: "3턴마다 과거 제자리 수정",
    options: createLongRunOptions({
      midEdit: { everyTurns: 3, mode: "scheduled" },
    }),
  },
  {
    description: "5턴마다 35~50분 쉬어 30분 TTL 만료를 만들어요.",
    id: "lr11-long-idle",
    label: "5턴마다 35~50분 자리비움 (TTL 만료)",
    options: createLongRunOptions({
      longIdle: {
        everyTurns: 5,
        maximumMinutes: 50,
        minimumMinutes: 35,
        mode: "scheduled",
      },
    }),
  },
];

function cardHasContent(card: SanitizedCard): boolean {
  return (
    (card.text?.len ?? 0) +
      (card.innerFormat?.len ?? 0) +
      (card.defaultText?.len ?? 0) >
    0
  );
}

function cardHasVolatileCbs(card: SanitizedCard): boolean {
  return (
    (card.text?.volatileCbsCount ?? 0) +
      (card.innerFormat?.volatileCbsCount ?? 0) +
      (card.defaultText?.volatileCbsCount ?? 0) >
    0
  );
}

function templateHasCard(
  layout: SanitizedPresetLayout,
  predicate: (card: SanitizedCard) => boolean,
): boolean {
  return (
    layout.format === "template" &&
    layout.cards.some((card) => cardHasContent(card) && predicate(card))
  );
}

export function assessScenarioPresetAvailability(
  layout: SanitizedPresetLayout,
  preset: ScenarioPreset,
): ScenarioPresetAvailability {
  switch (preset.requiredLayoutFeature) {
    case undefined:
      return { available: true, reason: null };
    case "conditional-lore":
      return templateHasCard(layout, (card) => card.type === "lorebook")
        ? { available: true, reason: null }
        : { available: false, reason: "조건부 로어 카드가 없어 해당 없음" };
    case "volatile-cbs":
      return templateHasCard(layout, cardHasVolatileCbs)
        ? { available: true, reason: null }
        : { available: false, reason: "휘발 CBS 카드가 없어 해당 없음" };
    case "memory":
      return templateHasCard(layout, (card) => card.type === "memory")
        ? { available: true, reason: null }
        : { available: false, reason: "메모리 카드가 없어 해당 없음" };
    case "group-speaker":
      return templateHasCard(
        layout,
        (card) => card.type === "description" || card.type === "persona",
      )
        ? { available: true, reason: null }
        : { available: false, reason: "화자 카드가 없어 해당 없음" };
    case "room-scoped":
      return templateHasCard(
        layout,
        (card) =>
          card.type === "description" ||
          card.type === "persona" ||
          card.type === "lorebook",
      )
        ? { available: true, reason: null }
        : { available: false, reason: "방별 카드가 없어 해당 없음" };
    case "depth-note":
      return templateHasCard(layout, (card) => card.type === "authornote")
        ? { available: true, reason: null }
        : { available: false, reason: "작가노트 카드가 없어 해당 없음" };
  }
}

const SCENARIO_PRESET_ID_SEPARATOR = "\u001f";

export function createPresetScenarioId(
  presetId: string,
  synthesizedScenarioId: string,
): string {
  return `${presetId}${SCENARIO_PRESET_ID_SEPARATOR}${synthesizedScenarioId}`;
}

export function presetIdFromScenarioId(scenarioId: string): string {
  const separatorIndex = scenarioId.indexOf(SCENARIO_PRESET_ID_SEPARATOR);
  if (separatorIndex < 1) {
    throw new Error(`Scenario id is missing its preset namespace.`);
  }
  return scenarioId.slice(0, separatorIndex);
}
