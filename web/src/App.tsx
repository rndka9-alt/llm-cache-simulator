import type {
  StandaloneReplayResult,
  StandaloneSimulationReport,
} from "@simulator";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  MAX_STATIC_BREAKPOINTS,
  type BreakpointDiagnostic,
  type BreakpointPlacement,
} from "./breakpoint-policy";
import { RequestCharts, Toast, Tooltip } from "./components";
import type {
  SanitizedCard,
  SanitizedPresetLayout,
  SanitizedText,
} from "./preset";
import { layoutReadsState } from "./preset";
import {
  assessScenarioPresetAvailability,
  DEFAULT_LEGACY_FORMATTING_ORDER,
  presetIdFromScenarioId,
  SCENARIO_PRESETS,
  type ScenarioEventMap,
  type ScenarioRequestEventMap,
  type StateReadBehavior,
} from "./scenario";
import type {
  SimulationVariantResult,
  WorkerRequest,
  WorkerResponse,
} from "./worker-contract";

type AppStatus =
  "idle" | "decoding" | "ready" | "running" | "complete" | "error";

interface ProgressState {
  completedRuns: number;
  currentRunLabel: string | null;
  totalRuns: number;
}

interface ScoreMetrics {
  inputTokens: number;
  netSavedTokens: number;
  readTokens: number;
  writeTokens: number;
}

interface ScenarioEfficiencyRow {
  calibrated: ScoreMetrics;
  calibratedResults: readonly StandaloneReplayResult[];
  description: string;
  id: string;
  label: string;
  optimistic: ScoreMetrics;
  pessimistic: ScoreMetrics;
}

type CacheBackendAssumption = "calibrated" | "optimistic" | "pessimistic";

interface BackendCondition {
  label: string;
  tooltip: string;
}

interface LayoutRow {
  cardIndex: number;
  characters: number;
  detail: string;
  index: number;
  isChat: boolean;
  signals: string[];
  type: string;
}

interface LayoutRole {
  label: string;
  tooltip: string;
}

const NUMBER_FORMATTER = new Intl.NumberFormat("ko-KR", {
  maximumFractionDigits: 0,
});
const RATE_FORMATTER = new Intl.NumberFormat("ko-KR", {
  maximumFractionDigits: 1,
  minimumFractionDigits: 1,
});
const BACKEND_CONDITIONS: Record<CacheBackendAssumption, BackendCondition> = {
  calibrated: {
    label: "30분 만료 · 읽으면 연장",
    tooltip:
      "실측으로 확인된 조건이에요. 캐시는 30분 뒤 만료되지만 읽을 때마다 시간이 연장되고, 각 대화의 캐시는 따로 보관돼요.",
  },
  optimistic: {
    label: "만료 없음",
    tooltip: "캐시가 만료되지 않고, 각 대화의 캐시는 따로 보관된다고 가정해요.",
  },
  pessimistic: {
    label: "30분 만료 · 연장 없음",
    tooltip:
      "캐시는 30분 뒤 만료되고 읽어도 시간이 연장되지 않으며, 다른 대화의 캐시와 저장 공간을 함께 써서 서로 경쟁해요.",
  },
};
const METRIC_TOOLTIPS = {
  breakpoint:
    "여기까지의 내용을 캐시에 저장하도록 표시하는 지점이에요. 다음 요청에서 이 지점까지가 똑같으면 그만큼 다시 읽지 않아도 돼요.",
  inputTokens: "각 요청에 들어간 토큰을 모두 더한 값이에요.",
  netSavedTokens:
    "캐시를 쓰지 않고 그대로 보냈을 때와 비교해 아낀 토큰 양이에요.",
  readTokens: "저장해둔 캐시에서 다시 불러온 토큰 양이에요.",
  requestInputTokens: "이 요청에 들어간 전체 토큰 양이에요.",
  writeTokens: "새로 캐시에 저장한 토큰 양이에요.",
};
function formatNumber(value: number): string {
  return NUMBER_FORMATTER.format(value);
}

function formatSignedNumber(value: number): string {
  return `${value > 0 ? "+" : ""}${formatNumber(value)}`;
}

function savingRate(metrics: ScoreMetrics): number {
  return (metrics.netSavedTokens / metrics.inputTokens) * 100;
}

function formatRate(value: number): string {
  return `${value > 0 ? "+" : ""}${RATE_FORMATTER.format(value)}%`;
}

function textLength(text: SanitizedText | undefined): number {
  return text?.len ?? 0;
}

function cardCharacters(card: SanitizedCard): number {
  return (
    textLength(card.text) +
    textLength(card.innerFormat) +
    textLength(card.defaultText)
  );
}

function cardSignals(card: SanitizedCard): string[] {
  const volatileCount =
    (card.text?.volatileCbsCount ?? 0) +
    (card.innerFormat?.volatileCbsCount ?? 0) +
    (card.defaultText?.volatileCbsCount ?? 0);
  const stateReadCount =
    (card.text?.stateReadCbsCount ?? 0) +
    (card.innerFormat?.stateReadCbsCount ?? 0) +
    (card.defaultText?.stateReadCbsCount ?? 0);
  const signals: string[] = [];
  if (volatileCount > 0) {
    signals.push(`요청마다 바뀌는 CBS ${volatileCount}개`);
  }
  if (stateReadCount > 0) {
    signals.push(`상태를 읽는 CBS ${stateReadCount}개`);
  }
  return signals;
}

function chatRangeDetail(card: SanitizedCard): string {
  if (card.rangeStart === 0 && card.rangeEnd === "end") {
    return "전체 대화";
  }
  if (
    card.rangeStart !== undefined &&
    card.rangeStart < 0 &&
    card.rangeEnd === "end"
  ) {
    return `최근 ${formatNumber(Math.abs(card.rangeStart))}턴`;
  }
  const rangeStart =
    card.rangeStart === undefined ? "지정 없음" : String(card.rangeStart);
  const rangeEnd =
    card.rangeEnd === undefined
      ? "지정 없음"
      : card.rangeEnd === "end"
        ? "마지막"
        : String(card.rangeEnd);
  return `대화 범위 · 시작 ${rangeStart}, 끝 ${rangeEnd}`;
}

function templateLayoutRows(
  layout: Extract<SanitizedPresetLayout, { format: "template" }>,
): LayoutRow[] {
  return layout.cards.map((card, index) => ({
    cardIndex: index,
    characters: cardCharacters(card),
    detail: card.type === "chat" ? chatRangeDetail(card) : "",
    index: index + 1,
    isChat: card.type === "chat",
    signals: cardSignals(card),
    type: card.type,
  }));
}

function legacyLayoutRows(
  layout: Extract<SanitizedPresetLayout, { format: "legacy" }>,
): LayoutRow[] {
  const formattingOrder =
    layout.formatingOrder ?? DEFAULT_LEGACY_FORMATTING_ORDER;
  const entries: { text: SanitizedText | undefined; type: string }[] = [
    { text: layout.mainPrompt, type: "main" },
    { text: layout.jailbreak, type: "jailbreak" },
    { text: layout.globalNote, type: "globalNote" },
  ];
  return entries
    .flatMap(({ text, type }): LayoutRow[] => {
      const cardIndex = formattingOrder.indexOf(type);
      if (text === undefined || cardIndex < 0) {
        return [];
      }
      return [
        {
          cardIndex,
          characters: text.len,
          detail: "",
          index: 0,
          isChat: false,
          signals: [
            ...(text.volatileCbsCount > 0
              ? [`요청마다 바뀌는 CBS ${text.volatileCbsCount}개`]
              : []),
            ...(text.stateReadCbsCount > 0
              ? [`상태를 읽는 CBS ${text.stateReadCbsCount}개`]
              : []),
          ],
          type,
        },
      ];
    })
    .sort((left, right) => left.cardIndex - right.cardIndex)
    .map((row, index) => ({ ...row, index: index + 1 }));
}

function layoutRows(layout: SanitizedPresetLayout): LayoutRow[] {
  return layout.format === "template"
    ? templateLayoutRows(layout)
    : legacyLayoutRows(layout);
}

function layoutRole(type: string): LayoutRole {
  switch (type) {
    case "plain":
      return {
        label: "일반 지침",
        tooltip: "시스템 지침이나 일반 프롬프트를 컨텍스트에 넣는 카드예요.",
      };
    case "jailbreak":
      return {
        label: "추가 지침",
        tooltip: "모델이 따라야 할 보조 지침을 컨텍스트에 넣는 카드예요.",
      };
    case "cot":
      return {
        label: "생각 과정",
        tooltip: "응답 전 생각 과정을 구성하는 지침을 넣는 카드예요.",
      };
    case "chatML":
      return {
        label: "ChatML 지침",
        tooltip: "ChatML 형식의 고정 지침을 컨텍스트에 넣는 카드예요.",
      };
    case "persona":
      return {
        label: "페르소나",
        tooltip: "사용자 페르소나 정보를 컨텍스트에 넣는 카드예요.",
      };
    case "description":
      return {
        label: "캐릭터 설명",
        tooltip: "캐릭터 설명을 컨텍스트에 넣는 카드예요.",
      };
    case "lorebook":
      return {
        label: "로어북",
        tooltip: "조건에 따라 로어북 내용을 컨텍스트에 넣는 카드예요.",
      };
    case "postEverything":
      return {
        label: "마지막 지침",
        tooltip: "다른 내용 뒤에 마지막으로 붙는 지침 카드예요.",
      };
    case "memory":
      return {
        label: "메모리",
        tooltip: "대화에서 갱신되는 메모리 내용을 컨텍스트에 넣는 카드예요.",
      };
    case "authornote":
      return {
        label: "작가 노트",
        tooltip: "현재 대화에 적용할 작가 노트를 컨텍스트에 넣는 카드예요.",
      };
    case "chat":
      return {
        label: "대화",
        tooltip: "대화 턴을 지정한 범위만큼 컨텍스트에 넣는 카드예요.",
      };
    case "cache":
      return {
        label: "캐시 지점",
        tooltip:
          "여기까지의 내용을 캐시에 저장하도록 표시하는 브레이크포인트예요.",
      };
    case "main":
      return {
        label: "기본 프롬프트",
        tooltip: "대화의 기본 지침을 컨텍스트에 넣는 영역이에요.",
      };
    case "globalNote":
      return {
        label: "전체 메모",
        tooltip: "모든 대화에 적용할 메모를 컨텍스트에 넣는 영역이에요.",
      };
    default:
      return {
        label: "알 수 없는 카드",
        tooltip: "현재 화면이 역할을 설명할 수 없는 카드예요.",
      };
  }
}

function LayoutRoleLabel({ type }: { type: string }) {
  const role = layoutRole(type);
  return (
    <Tooltip content={role.tooltip} placement="bottom">
      {(tooltipId) => (
        <span
          aria-describedby={tooltipId}
          className="cursor-help font-medium text-zinc-900 underline decoration-zinc-300 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          tabIndex={0}
        >
          {role.label}
        </span>
      )}
    </Tooltip>
  );
}

function createScenarioEfficiencyRows(
  report: StandaloneSimulationReport,
): ScenarioEfficiencyRow[] {
  const resultsByPreset = new Map<string, StandaloneReplayResult[]>();
  report.results.forEach((result) => {
    if (
      result.policyName !== "production" &&
      result.policyName !== "static-breakpoints"
    ) {
      throw new Error(`Unexpected simulation policy ${result.policyName}.`);
    }
    const presetId = presetIdFromScenarioId(result.scenarioId);
    const existing = resultsByPreset.get(presetId);
    if (existing === undefined) {
      resultsByPreset.set(presetId, [result]);
    } else {
      existing.push(result);
    }
  });

  function requireMetrics(
    results: readonly StandaloneReplayResult[],
    backend: string,
  ): ScoreMetrics {
    const matchingResults = results.filter(
      (result) => result.cacheHitSimulatorName === backend,
    );
    if (matchingResults.length === 0) {
      throw new Error(`Missing ${backend} results.`);
    }
    return matchingResults.reduce<ScoreMetrics>(
      (metrics, result) => ({
        inputTokens: metrics.inputTokens + result.totalInputTokens,
        netSavedTokens: metrics.netSavedTokens + result.totalNetSavedTokens,
        readTokens: metrics.readTokens + result.totalReadTokens,
        writeTokens: metrics.writeTokens + result.totalWriteTokens,
      }),
      {
        inputTokens: 0,
        netSavedTokens: 0,
        readTokens: 0,
        writeTokens: 0,
      },
    );
  }

  return [...resultsByPreset.entries()]
    .map(([presetId, results]) => {
      const preset = scenarioPresetById(presetId);
      return {
        calibrated: requireMetrics(results, "calibrated"),
        calibratedResults: results.filter(
          (result) => result.cacheHitSimulatorName === "calibrated",
        ),
        description: preset.description,
        id: preset.id,
        label: preset.label,
        optimistic: requireMetrics(results, "optimistic"),
        pessimistic: requireMetrics(results, "pessimistic"),
      };
    })
    .sort((left, right) => {
      const rateDifference =
        savingRate(right.calibrated) - savingRate(left.calibrated);
      return rateDifference === 0
        ? left.label.localeCompare(right.label)
        : rateDifference;
    });
}

function isSupportedFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return lowerName.endsWith(".risup") || lowerName.endsWith(".risupreset");
}

function scenarioRateDomain(
  rows: readonly ScenarioEfficiencyRow[],
): readonly [number, number] {
  const rates = rows.flatMap((row) => [
    savingRate(row.pessimistic),
    savingRate(row.calibrated),
    savingRate(row.optimistic),
  ]);
  const minimum = Math.min(0, ...rates);
  const maximum = Math.max(0, ...rates);
  if (minimum === maximum) {
    return [-1, 1];
  }
  return [minimum, maximum];
}

function ratePosition(rate: number, domain: readonly [number, number]): number {
  return ((rate - domain[0]) / (domain[1] - domain[0])) * 100;
}

function metricTone(value: number): string {
  return value < 0 ? "text-red-700" : "text-zinc-950";
}

function formatElapsed(milliseconds: number): string {
  return milliseconds < 1_000
    ? `${formatNumber(Math.round(milliseconds))}ms`
    : `${(milliseconds / 1_000).toFixed(1)}초`;
}

function scenarioPresetById(id: string) {
  const preset = SCENARIO_PRESETS.find((candidate) => candidate.id === id);
  if (preset === undefined) {
    throw new Error(`Unknown scenario preset ${id}.`);
  }
  return preset;
}

function requireScenarioEvents(
  events: ScenarioEventMap,
  scenarioId: string,
): ScenarioRequestEventMap {
  const scenarioEvents = events[scenarioId];
  if (scenarioEvents === undefined) {
    throw new Error(`Missing scenario events for ${scenarioId}.`);
  }
  return scenarioEvents;
}

function requireSimulationVariant(
  variants: readonly SimulationVariantResult[],
  stateReadBehavior: StateReadBehavior,
): SimulationVariantResult {
  const variant = variants.find(
    (candidate) => candidate.stateReadBehavior === stateReadBehavior,
  );
  if (variant === undefined) {
    throw new Error(`Missing ${stateReadBehavior} simulation results.`);
  }
  return variant;
}

function requireBreakpointDiagnostics(
  variant: SimulationVariantResult,
  presetId: string,
): readonly BreakpointDiagnostic[] {
  const diagnostics = variant.diagnostics[presetId];
  if (diagnostics === undefined) {
    throw new Error(`Missing breakpoint diagnostics for preset ${presetId}.`);
  }
  return diagnostics;
}

function breakpointDiagnosticText(diagnostic: BreakpointDiagnostic): string {
  if (diagnostic.status === "ignored") {
    return "최대 4개 제한으로 이번 계산에는 적용되지 않았어요.";
  }
  if (diagnostic.status === "effective") {
    return "같은 내용이 다시 나타나 캐시 읽기로 이어졌어요.";
  }
  if (diagnostic.status === "no-reuse") {
    return "캐시 쓰기는 만들어졌지만, 같은 내용이 다시 나타나 캐시 읽기로 이어진 적은 없었어요.";
  }
  if (
    diagnostic.belowMinimumRequestCount > 0 &&
    diagnostic.unmarkedRequestCount > 0
  ) {
    return "캐시에 저장할 내용이 1,024토큰에 못 미치거나 표시할 메시지가 없어 캐시 쓰기가 만들어지지 않았어요.";
  }
  if (diagnostic.belowMinimumRequestCount > 0) {
    return "캐시에 저장할 내용이 1,024토큰에 못 미쳐 캐시 쓰기가 만들어지지 않았어요.";
  }
  if (diagnostic.unmarkedRequestCount > 0) {
    return "이 위치 앞에 표시할 수 있는 메시지가 없어 캐시 쓰기가 만들어지지 않았어요.";
  }
  return "이 위치에서는 캐시 쓰기가 만들어지지 않았어요.";
}

function BackendConditionLabel({
  backend,
  placement = "top",
}: {
  backend: CacheBackendAssumption;
  placement?: "bottom" | "top";
}) {
  const condition = BACKEND_CONDITIONS[backend];
  return (
    <Tooltip content={condition.tooltip} placement={placement}>
      {(tooltipId) => (
        <span
          aria-describedby={tooltipId}
          className="cursor-help underline decoration-zinc-300 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          tabIndex={0}
        >
          {condition.label}
        </span>
      )}
    </Tooltip>
  );
}

function MetricLabel({
  label,
  placement = "top",
  tooltip,
}: {
  label: string;
  placement?: "bottom" | "top";
  tooltip: string;
}) {
  return (
    <Tooltip content={tooltip} placement={placement}>
      {(tooltipId) => (
        <span
          aria-describedby={tooltipId}
          className="cursor-help underline decoration-zinc-300 decoration-dotted underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          tabIndex={0}
        >
          {label}
        </span>
      )}
    </Tooltip>
  );
}

export function PresetLayoutDetails({
  disabled,
  layout,
  onAddBreakpoint,
  onChangeBreakpointDepth,
  onLimitReached,
  onRemoveBreakpoint,
  placements,
}: {
  disabled: boolean;
  layout: SanitizedPresetLayout;
  onAddBreakpoint: (cardIndex: number) => void;
  onChangeBreakpointDepth: (id: string, depth: number) => void;
  onLimitReached: () => void;
  onRemoveBreakpoint: (id: string) => void;
  placements: readonly BreakpointPlacement[];
}) {
  const rows = layoutRows(layout);
  const columnClassName = rows.length > 1 ? "sm:columns-2 sm:gap-px" : "";
  return (
    <details className="rounded-2xl border border-zinc-200 bg-white">
      <summary className="cursor-pointer px-4 py-4 sm:px-5">
        <div className="ml-2 inline-flex w-[calc(100%_-_1rem)] flex-wrap items-end justify-between gap-3 align-middle">
          <div>
            <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
              01 · 프리셋 구성
            </p>
            <h2
              id="layout-heading"
              className="mt-1.5 text-xl font-semibold tracking-tight text-zinc-950"
            >
              프리셋 레이아웃
            </h2>
          </div>
          <p className="text-sm text-zinc-500">
            {layout.format === "template"
              ? `${layout.cardCount}개 카드`
              : "기본 프롬프트 구성"}
          </p>
        </div>
      </summary>
      <div className="border-t border-zinc-100 p-3 sm:p-4">
        <ol
          className={`overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 ${columnClassName}`.trim()}
        >
          {rows.map((row) => {
            const placement = placements.find(
              (candidate) => candidate.cardIndex === row.cardIndex,
            );
            const atLimit =
              placement === undefined &&
              placements.length >= MAX_STATIC_BREAKPOINTS;
            const addButton = (
              <button
                aria-disabled={atLimit}
                className="min-h-7 rounded-lg px-2 text-[11px] font-medium text-zinc-500 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-zinc-100 hover:text-zinc-900 focus:opacity-100 focus-visible:ring-2 focus-visible:ring-zinc-400 disabled:cursor-not-allowed disabled:text-zinc-300"
                disabled={disabled}
                onClick={() => {
                  if (atLimit) {
                    onLimitReached();
                    return;
                  }
                  onAddBreakpoint(row.cardIndex);
                }}
                type="button"
              >
                + 브레이크포인트
              </button>
            );
            const placementNumber =
              placement === undefined
                ? 0
                : placements.findIndex(
                    (candidate) => candidate.id === placement.id,
                  ) + 1;
            return (
              <li
                className="mb-px min-w-0 break-inside-avoid last:mb-0"
                key={`${row.index}-${row.type}`}
              >
                <div className="group bg-white px-4 py-3">
                  <div className="flex items-start gap-3">
                    <span className="w-5 shrink-0 text-xs tabular-nums text-zinc-400">
                      {row.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                        <LayoutRoleLabel type={row.type} />
                        <span className="shrink-0 text-xs tabular-nums text-zinc-500">
                          {row.characters === 0
                            ? "별도 본문 없음"
                            : `${formatNumber(row.characters)}자 · 예상 ${formatNumber(
                                Math.round(row.characters / 4),
                              )}토큰`}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-zinc-500">
                        {[row.detail, ...row.signals]
                          .filter((value) => value.length > 0)
                          .join(" · ") || "추가 특성 없음"}
                      </p>
                    </div>
                  </div>
                  {placement === undefined ? (
                    <div className="-mb-2 flex h-7 items-center justify-center">
                      {atLimit ? (
                        <Tooltip
                          content="브레이크포인트는 최대 4개까지 놓을 수 있어요."
                          placement="bottom"
                        >
                          {(tooltipId) => (
                            <span aria-describedby={tooltipId}>
                              {addButton}
                            </span>
                          )}
                        </Tooltip>
                      ) : (
                        addButton
                      )}
                    </div>
                  ) : null}
                </div>
                {placement === undefined ? null : (
                  <div className="mt-px bg-zinc-50 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs font-semibold text-zinc-900">
                        브레이크포인트 {placementNumber}
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        {row.index}번째 카드 뒤
                      </span>
                      {row.isChat ? (
                        <label className="ml-auto inline-flex items-center gap-2 text-xs text-zinc-600">
                          <Tooltip
                            content="이 위치 앞에서 메시지 종류와 관계없이, 끝부터 몇 개의 메시지에 브레이크포인트를 둘지 정해요."
                            placement="bottom"
                          >
                            {(tooltipId) => (
                              <span
                                aria-describedby={tooltipId}
                                className="cursor-help underline decoration-zinc-300 decoration-dotted underline-offset-4"
                              >
                                depth
                              </span>
                            )}
                          </Tooltip>
                          <input
                            aria-label={`브레이크포인트 ${placementNumber} depth`}
                            className="h-8 w-16 rounded-lg border border-zinc-300 bg-white px-2 text-right tabular-nums text-zinc-900 focus:border-zinc-500 focus:outline-none"
                            disabled={disabled}
                            max={120}
                            min={1}
                            onChange={(event) => {
                              const depth = Number(event.currentTarget.value);
                              if (Number.isInteger(depth) && depth >= 1) {
                                onChangeBreakpointDepth(
                                  placement.id,
                                  Math.min(120, depth),
                                );
                              }
                            }}
                            type="number"
                            value={placement.depth}
                          />
                        </label>
                      ) : null}
                      <button
                        className={`min-h-8 rounded-lg px-2 text-xs text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400 ${
                          row.isChat ? "" : "ml-auto"
                        }`}
                        disabled={disabled}
                        onClick={() => onRemoveBreakpoint(placement.id)}
                        type="button"
                      >
                        제거
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </details>
  );
}

export function App() {
  const workerReference = useRef<Worker | null>(null);
  const fileGeneration = useRef(0);
  const fileInputReference = useRef<HTMLInputElement | null>(null);
  const runStartedAtReference = useRef<number | null>(null);
  const toastGenerationReference = useRef(0);
  const [status, setStatus] = useState<AppStatus>("idle");
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [layout, setLayout] = useState<SanitizedPresetLayout | null>(null);
  const [progress, setProgress] = useState<ProgressState>({
    completedRuns: 0,
    currentRunLabel: null,
    totalRuns: 0,
  });
  const [simulationVariants, setSimulationVariants] = useState<
    readonly SimulationVariantResult[] | null
  >(null);
  const [stateReadBehavior, setStateReadBehavior] =
    useState<StateReadBehavior>("per-turn");
  const [selectedScenarioPresetId, setSelectedScenarioPresetId] = useState<
    string | null
  >(null);
  const [elapsedMilliseconds, setElapsedMilliseconds] = useState<number | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [breakpointPlacements, setBreakpointPlacements] = useState<
    readonly BreakpointPlacement[]
  >([]);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
  } | null>(null);

  const showToast = useCallback((message: string): void => {
    toastGenerationReference.current += 1;
    setToast({ id: toastGenerationReference.current, message });
  }, []);

  const dismissToast = useCallback((): void => {
    setToast(null);
  }, []);

  const invalidateSimulationResults = (): void => {
    setSimulationVariants(null);
    setSelectedScenarioPresetId(null);
    setElapsedMilliseconds(null);
    setErrorMessage(null);
    setStatus("ready");
  };

  const handleWorkerMessage = useCallback(
    (messageEvent: MessageEvent<WorkerResponse>) => {
      const response = messageEvent.data;
      if (response.type === "layout") {
        setLayout(response.layout);
        setStatus("ready");
        return;
      }
      if (response.type === "progress") {
        setProgress({
          completedRuns: response.completedRuns,
          currentRunLabel: response.currentRunLabel,
          totalRuns: response.totalRuns,
        });
        return;
      }
      if (response.type === "complete") {
        setSimulationVariants(response.variants);
        setSelectedScenarioPresetId(null);
        if (runStartedAtReference.current !== null) {
          setElapsedMilliseconds(
            performance.now() - runStartedAtReference.current,
          );
        }
        setStatus("complete");
        return;
      }
      setErrorMessage(response.message);
      setStatus("error");
    },
    [],
  );

  const replaceWorker = useCallback((): Worker => {
    workerReference.current?.terminate();
    const worker = new Worker(new URL("./sim.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.addEventListener("message", handleWorkerMessage);
    worker.addEventListener("error", () => {
      setErrorMessage(
        "Worker를 시작하지 못햇어요. 브라우저를 새로고침해 주세요.",
      );
      setStatus("error");
    });
    workerReference.current = worker;
    return worker;
  }, [handleWorkerMessage]);

  useEffect(() => {
    replaceWorker();
    return () => {
      workerReference.current?.terminate();
    };
  }, [replaceWorker]);

  const processFiles = useCallback(
    async (fileList: FileList | readonly File[]) => {
      fileGeneration.current += 1;
      const currentGeneration = fileGeneration.current;
      const files = Array.from(fileList);
      if (files.length !== 1) {
        replaceWorker();
        setFileName(null);
        setLayout(null);
        setBreakpointPlacements([]);
        setSimulationVariants(null);
        setElapsedMilliseconds(null);
        setErrorMessage("프리셋 파일은 한 번에 하나만 넣어 주세요.");
        setStatus("error");
        return;
      }
      const file = files[0];
      if (!isSupportedFile(file)) {
        replaceWorker();
        setFileName(file.name);
        setLayout(null);
        setBreakpointPlacements([]);
        setSimulationVariants(null);
        setElapsedMilliseconds(null);
        setErrorMessage(".risup 또는 .risupreset 파일만 사용할 수 있어요.");
        setStatus("error");
        return;
      }

      const worker = replaceWorker();
      setFileName(file.name);
      setLayout(null);
      setBreakpointPlacements([]);
      setSimulationVariants(null);
      setStateReadBehavior("per-turn");
      setElapsedMilliseconds(null);
      setErrorMessage(null);
      setProgress({ completedRuns: 0, currentRunLabel: null, totalRuns: 0 });
      setStatus("decoding");
      let bytes: ArrayBuffer;
      try {
        bytes = await file.arrayBuffer();
      } catch {
        if (currentGeneration === fileGeneration.current) {
          setErrorMessage("파일을 읽지 못햇어요. 다시 선택해 주세요.");
          setStatus("error");
        }
        return;
      }
      if (currentGeneration !== fileGeneration.current) {
        return;
      }
      const request: WorkerRequest = {
        bytes,
        fileName: file.name,
        type: "decode",
      };
      worker.postMessage(request, [bytes]);
    },
    [replaceWorker],
  );

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setDragging(false);
    void processFiles(event.dataTransfer.files);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    if (event.currentTarget.files !== null) {
      void processFiles(event.currentTarget.files);
    }
    event.currentTarget.value = "";
  };

  const openFilePicker = (): void => {
    fileInputReference.current?.click();
  };

  const handleDropZoneKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
  ): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFilePicker();
    }
  };

  const addBreakpoint = (cardIndex: number): void => {
    if (
      breakpointPlacements.some(
        (placement) => placement.cardIndex === cardIndex,
      )
    ) {
      return;
    }
    if (breakpointPlacements.length >= MAX_STATIC_BREAKPOINTS) {
      showToast("브레이크포인트는 최대 4개까지 놓을 수 있어요.");
      return;
    }
    const wasAutomatic = breakpointPlacements.length === 0;
    setBreakpointPlacements([
      ...breakpointPlacements,
      {
        cardIndex,
        depth: 1,
        id: `breakpoint-${cardIndex}`,
      },
    ]);
    invalidateSimulationResults();
    if (wasAutomatic) {
      showToast("자동 breakpoint가 일시정지되었습니다");
    }
  };

  const removeBreakpoint = (id: string): void => {
    const nextPlacements = breakpointPlacements.filter(
      (placement) => placement.id !== id,
    );
    if (nextPlacements.length === breakpointPlacements.length) {
      return;
    }
    setBreakpointPlacements(nextPlacements);
    invalidateSimulationResults();
    if (breakpointPlacements.length > 0 && nextPlacements.length === 0) {
      showToast("자동 breakpoint가 다시 시작되었습니다");
    }
  };

  const changeBreakpointDepth = (id: string, depth: number): void => {
    const nextPlacements = breakpointPlacements.map((placement) =>
      placement.id === id ? { ...placement, depth } : placement,
    );
    setBreakpointPlacements(nextPlacements);
    invalidateSimulationResults();
  };

  const runSimulation = (): void => {
    if (layout === null || workerReference.current === null) {
      setErrorMessage("먼저 프리셋 파일을 불러와 주세요.");
      setStatus("error");
      return;
    }
    setErrorMessage(null);
    setSimulationVariants(null);
    setSelectedScenarioPresetId(null);
    setElapsedMilliseconds(null);
    setProgress({ completedRuns: 0, currentRunLabel: null, totalRuns: 0 });
    setStatus("running");
    runStartedAtReference.current = performance.now();
    const request: WorkerRequest = {
      placements: breakpointPlacements,
      type: "run",
    };
    workerReference.current.postMessage(request);
  };

  const changeStateReadBehavior = (nextBehavior: StateReadBehavior): void => {
    if (nextBehavior === stateReadBehavior) {
      return;
    }
    setStateReadBehavior(nextBehavior);
  };

  const scenarioPresetAvailability = useMemo(
    () =>
      layout === null
        ? []
        : SCENARIO_PRESETS.map((preset) => ({
            ...assessScenarioPresetAvailability(layout, preset),
            preset,
          })),
    [layout],
  );
  const hasStateReadCbs = layout !== null && layoutReadsState(layout);
  const selectedSimulationVariant =
    simulationVariants === null
      ? null
      : requireSimulationVariant(
          simulationVariants,
          hasStateReadCbs ? stateReadBehavior : "per-turn",
        );
  const report = selectedSimulationVariant?.report ?? null;
  const scenarioEvents = selectedSimulationVariant?.events ?? {};
  const fixedBreakpointMode = breakpointPlacements.length > 0;
  const scoreboardRows = useMemo(
    () => (report === null ? [] : createScenarioEfficiencyRows(report)),
    [report],
  );
  const selectedScenarioRow =
    scoreboardRows.find((row) => row.id === selectedScenarioPresetId) ??
    scoreboardRows[0];
  const breakpointDiagnostics =
    selectedSimulationVariant === null || selectedScenarioRow === undefined
      ? []
      : requireBreakpointDiagnostics(
          selectedSimulationVariant,
          selectedScenarioRow.id,
        );
  const selectedResult = selectedScenarioRow?.calibratedResults[0];
  const selectedScenarioEvents =
    selectedResult === undefined
      ? null
      : requireScenarioEvents(scenarioEvents, selectedResult.scenarioId);
  const totalInputTokens = scoreboardRows.reduce(
    (total, row) => total + row.calibrated.inputTokens,
    0,
  );
  const availablePatternCount = scenarioPresetAvailability.filter(
    (availability) => availability.available,
  ).length;
  const rateDomain = scenarioRateDomain(scoreboardRows);
  const zeroPosition = ratePosition(0, rateDomain);
  const progressPercent =
    progress.totalRuns === 0
      ? 0
      : (progress.completedRuns / progress.totalRuns) * 100;

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-5 py-8 sm:px-8 sm:py-10">
      <header className="mb-7 max-w-3xl">
        <p className="mb-2 text-xs font-semibold tracking-[0.2em] text-emerald-700 uppercase">
          브라우저 안에서만 분석
        </p>
        <h1 className="text-3xl font-semibold tracking-[-0.04em] text-zinc-950 sm:text-4xl">
          LLM Cache Simulator
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600 sm:text-base">
          프리셋의 본문과 카드 이름은 브라우저 안에서 숫자 레이아웃으로 바뀌며,
          파일은 서버로 전송되지 않아요.
        </p>
      </header>

      <section aria-labelledby="file-heading">
        <div
          className={`cursor-pointer rounded-2xl border border-dashed px-6 py-8 text-center transition sm:py-9 ${
            dragging
              ? "border-emerald-600 bg-emerald-50"
              : "border-zinc-300 bg-white hover:border-zinc-500"
          }`}
          onClick={openFilePicker}
          onDragEnter={() => setDragging(true)}
          onDragLeave={() => setDragging(false)}
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleDrop}
          onKeyDown={handleDropZoneKeyDown}
          role="button"
          tabIndex={0}
        >
          <input
            ref={fileInputReference}
            accept=".risup,.risupreset"
            className="sr-only"
            onChange={handleFileChange}
            type="file"
          />
          <h2 id="file-heading" className="text-base font-medium text-zinc-900">
            {status === "decoding"
              ? "프리셋을 안전하게 해석하는 중..."
              : "프리셋 파일을 여기에 놓아 주세요"}
          </h2>
          <p className="mt-2 text-sm text-zinc-500">
            클릭해서 선택할 수도 있어요 · .risup / .risupreset
          </p>
          {fileName !== null && (
            <p className="mt-5 text-xs font-medium text-emerald-700">
              {fileName}
            </p>
          )}
        </div>
        {errorMessage !== null && (
          <p
            className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            {errorMessage}
          </p>
        )}
      </section>

      {layout !== null && (
        <>
          <section className="mt-10" aria-labelledby="layout-heading">
            <PresetLayoutDetails
              disabled={status === "running"}
              layout={layout}
              onAddBreakpoint={addBreakpoint}
              onChangeBreakpointDepth={changeBreakpointDepth}
              onLimitReached={() =>
                showToast("브레이크포인트는 최대 4개까지 놓을 수 있어요.")
              }
              onRemoveBreakpoint={removeBreakpoint}
              placements={breakpointPlacements}
            />
          </section>

          <section className="mt-10" aria-labelledby="parameters-heading">
            <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
              02 · 사용 패턴
            </p>
            <h2
              id="parameters-heading"
              className="mt-2 text-xl font-semibold tracking-tight text-zinc-950"
            >
              사용 패턴
            </h2>
            <p className="mt-3 text-sm leading-6 text-zinc-600">
              아래 사용 패턴을 한 번에 실행해 비교해요. 프리셋에 필요한 카드가
              없는 사용 패턴은 “해당 없음”으로 남기고 계산에서 제외해요.
            </p>
            <fieldset
              className="mt-4 rounded-xl border border-zinc-200 bg-white px-4 py-3"
              disabled={!hasStateReadCbs || status === "running"}
            >
              <legend className="px-1 text-xs font-medium text-zinc-700">
                상태 읽기 CBS 가정
              </legend>
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex rounded-lg bg-zinc-100 p-1">
                  <Tooltip
                    content="변수 값이 매턴 바뀌어 캐시가 자주 깨지는 환경을 가정합니다"
                    placement="bottom"
                  >
                    {(tooltipId) => (
                      <label
                        className={`flex min-h-10 cursor-pointer items-center rounded-md px-3 text-xs font-medium transition ${
                          hasStateReadCbs && stateReadBehavior === "per-turn"
                            ? "bg-white text-zinc-950 shadow-sm"
                            : "text-zinc-500"
                        }`}
                      >
                        <input
                          aria-describedby={tooltipId}
                          checked={stateReadBehavior === "per-turn"}
                          className="sr-only"
                          name="state-read-behavior"
                          onChange={() => changeStateReadBehavior("per-turn")}
                          type="radio"
                        />
                        비관
                      </label>
                    )}
                  </Tooltip>
                  <Tooltip
                    content="변수 값이 고정되어 캐시가 잘 유지되는 환경을 가정합니다"
                    placement="bottom"
                  >
                    {(tooltipId) => (
                      <label
                        className={`flex min-h-10 cursor-pointer items-center rounded-md px-3 text-xs font-medium transition ${
                          hasStateReadCbs && stateReadBehavior === "fixed"
                            ? "bg-white text-zinc-950 shadow-sm"
                            : "text-zinc-500"
                        }`}
                      >
                        <input
                          aria-describedby={tooltipId}
                          checked={stateReadBehavior === "fixed"}
                          className="sr-only"
                          name="state-read-behavior"
                          onChange={() => changeStateReadBehavior("fixed")}
                          type="radio"
                        />
                        낙관
                      </label>
                    )}
                  </Tooltip>
                </div>
                {!hasStateReadCbs && (
                  <p className="text-xs leading-5 text-zinc-500">
                    상태 읽기 CBS가 없어 해당 없음
                  </p>
                )}
              </div>
            </fieldset>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {scenarioPresetAvailability.map((availability) => (
                <li
                  className={`rounded-xl border px-4 py-3 ${
                    availability.available
                      ? "border-zinc-200 bg-white"
                      : "border-zinc-200 bg-zinc-50"
                  }`}
                  key={availability.preset.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm font-medium text-zinc-900">
                      {availability.preset.label}
                    </span>
                    <span className="shrink-0 text-[11px] text-zinc-500">
                      {availability.available ? "실행" : "해당 없음"}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-zinc-500">
                    {availability.reason ?? availability.preset.description}
                  </p>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <button
                className="rounded-xl bg-zinc-950 px-5 py-3 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
                disabled={status === "running"}
                onClick={runSimulation}
                type="button"
              >
                {status === "running"
                  ? "사용 패턴 시뮬레이션 중..."
                  : `${availablePatternCount}개 사용 패턴 실행`}
              </button>
              {fixedBreakpointMode ? (
                <span className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700">
                  고정 breakpoint 모드
                </span>
              ) : null}
              <p className="text-xs text-zinc-500">
                캐시 환경 3가지 · 읽기 90% 절감 · 쓰기 25% 추가 비용
              </p>
            </div>

            {status === "running" && (
              <div className="mt-4" aria-live="polite">
                <div className="mb-2 flex justify-between text-xs text-zinc-500">
                  <span>
                    {progress.currentRunLabel === null
                      ? "결과를 정리하는 중"
                      : `${progress.currentRunLabel} 계산 중`}
                  </span>
                  <span>
                    {progress.completedRuns} / {progress.totalRuns}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-zinc-200">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-[width]"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {report !== null && (
        <section className="mt-10 pb-12" aria-labelledby="results-heading">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
                03 · 결과
              </p>
              <h2
                id="results-heading"
                className="mt-2 text-xl font-semibold tracking-tight text-zinc-950"
              >
                캐시 효율 결과
              </h2>
            </div>
            <dl className="flex gap-6 text-right">
              <div>
                <dt className="text-[11px] text-zinc-500">
                  <MetricLabel
                    label="총 입력 토큰"
                    placement="bottom"
                    tooltip={METRIC_TOOLTIPS.inputTokens}
                  />
                </dt>
                <dd className="mt-1 text-lg font-semibold text-zinc-950">
                  {formatNumber(totalInputTokens)}
                </dd>
              </div>
              {elapsedMilliseconds === null ? null : (
                <div>
                  <dt className="text-[11px] text-zinc-500">계산 시간</dt>
                  <dd className="mt-1 text-lg font-semibold text-zinc-950">
                    {formatElapsed(elapsedMilliseconds)}
                  </dd>
                </div>
              )}
            </dl>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-6 text-zinc-600">
            이득 본 토큰은{" "}
            <span className="font-medium text-zinc-900">
              캐시 읽기 토큰 × 90% − 캐시 쓰기 토큰 × 25%
            </span>
            예요. 캐시를 읽으면 그 토큰의 90%를 아끼고, 쓸 때는 25% 웃돈을
            내므로 그 차액을 입력 토큰으로 나눈 절감률을 보여줘요. 캐시를 쓰지
            않았을 때 = 0%예요.
          </p>

          {breakpointDiagnostics.length > 0 ? (
            <div className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4">
              <h3 className="text-sm font-medium text-zinc-900">
                브레이크포인트 진단
              </h3>
              <p className="mt-1 text-sm text-zinc-600">
                배치한 위치가 캐시 쓰기와 읽기로 이어졌는지 보여줘요.
              </p>
              <ul className="mt-3 divide-y divide-zinc-100">
                {breakpointDiagnostics.map((diagnostic, index) => {
                  const row =
                    layout === null
                      ? undefined
                      : layoutRows(layout).find(
                          (candidate) =>
                            candidate.cardIndex === diagnostic.cardIndex,
                        );
                  return (
                    <li
                      className="py-3 first:pt-0 last:pb-0"
                      key={diagnostic.id}
                    >
                      <p className="text-xs font-medium text-zinc-900">
                        브레이크포인트 {index + 1}
                        {row === undefined ? "" : ` · ${row.index}번째 카드 뒤`}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-zinc-600">
                        {breakpointDiagnosticText(diagnostic)}
                      </p>
                      {diagnostic.assistantFallbackCount > 0 ? (
                        <p className="mt-1 text-xs leading-5 text-zinc-500">
                          assistant 위치{" "}
                          {formatNumber(diagnostic.assistantFallbackCount)}
                          회는 앞쪽의 표시 가능한 메시지로 조정했어요.
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4">
            <h3 className="text-sm font-medium text-zinc-900">효율 범위</h3>
            <p className="mt-1 text-sm text-zinc-600">
              막대는 캐시가 유지되는 환경 세 가지에서 나올 수 있는 효율의
              폭이고, 점은 실제 환경에 가장 가까운 조건의 값이에요.
            </p>
            <div
              aria-label="효율 범위 범례"
              className="mt-4 flex flex-wrap gap-x-6 gap-y-3 text-xs text-zinc-600"
            >
              <span className="inline-flex items-center gap-2">
                <span className="relative h-4 w-16" aria-hidden="true">
                  <span className="absolute top-1.5 left-0 h-1 w-full rounded-full bg-zinc-400" />
                  <span className="absolute top-1 left-0 h-3 w-px bg-zinc-600" />
                  <span className="absolute top-1 right-0 h-3 w-px bg-zinc-600" />
                </span>
                막대 · 효율 범위
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-4 w-4 rounded-full border-2 border-white bg-zinc-950 shadow-sm"
                />
                점 · 실제 환경의 값
              </span>
              <span>캐시를 쓰지 않았을 때 = 0%</span>
            </div>
            <div className="mt-4 grid gap-3 border-t border-zinc-100 pt-4 text-xs leading-5 text-zinc-700 sm:grid-cols-3">
              <BackendConditionLabel backend="pessimistic" placement="bottom" />
              <BackendConditionLabel backend="calibrated" placement="bottom" />
              <BackendConditionLabel backend="optimistic" placement="bottom" />
            </div>
          </div>

          <div className="mt-4 overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
            <table className="w-full min-w-3xl border-collapse text-left text-sm">
              <thead className="border-b border-zinc-200 text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-medium">
                    사용 패턴 · 실제 환경 기준 높은 순
                  </th>
                  <th className="px-4 py-3 font-medium">실제 환경</th>
                  <th className="min-w-md px-4 py-3 font-medium">효율 범위</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {scoreboardRows.map((row) => {
                  const pessimisticRate = savingRate(row.pessimistic);
                  const calibratedRate = savingRate(row.calibrated);
                  const optimisticRate = savingRate(row.optimistic);
                  const pessimisticPosition = ratePosition(
                    pessimisticRate,
                    rateDomain,
                  );
                  const calibratedPosition = ratePosition(
                    calibratedRate,
                    rateDomain,
                  );
                  const optimisticPosition = ratePosition(
                    optimisticRate,
                    rateDomain,
                  );
                  const rangeLeft = Math.min(
                    pessimisticPosition,
                    calibratedPosition,
                    optimisticPosition,
                  );
                  const rangeRight = Math.max(
                    pessimisticPosition,
                    calibratedPosition,
                    optimisticPosition,
                  );
                  const rangeWidth = rangeRight - rangeLeft;
                  const selected = row.id === selectedScenarioRow?.id;
                  return (
                    <tr
                      className={`cursor-pointer transition ${
                        selected ? "bg-zinc-50" : "hover:bg-zinc-50/70"
                      }`}
                      key={row.id}
                      onClick={() => setSelectedScenarioPresetId(row.id)}
                    >
                      <td className="px-4 py-4 align-top">
                        <button
                          aria-pressed={selected}
                          className="text-left"
                          onClick={() => setSelectedScenarioPresetId(row.id)}
                          type="button"
                        >
                          <span className="block font-medium text-zinc-900">
                            {row.label}
                          </span>
                          <span className="mt-1 block max-w-xs text-xs leading-5 text-zinc-500">
                            {row.description}
                          </span>
                        </button>
                      </td>
                      <td className="px-4 py-4 align-top tabular-nums">
                        <p
                          className={`text-xl font-semibold ${metricTone(
                            row.calibrated.netSavedTokens,
                          )}`}
                        >
                          {formatRate(calibratedRate)}
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {formatSignedNumber(row.calibrated.netSavedTokens)}{" "}
                          토큰
                        </p>
                        <p className="mt-2 text-[11px] leading-5 text-zinc-400">
                          입력 {formatNumber(row.calibrated.inputTokens)} · 캐시
                          읽기 {formatNumber(row.calibrated.readTokens)} · 캐시
                          쓰기 {formatNumber(row.calibrated.writeTokens)}
                        </p>
                      </td>
                      <td className="px-4 py-4 align-top tabular-nums">
                        <div className="mb-3 flex justify-between gap-4 text-xs">
                          <span
                            className={metricTone(
                              row.pessimistic.netSavedTokens,
                            )}
                          >
                            <BackendConditionLabel
                              backend="pessimistic"
                              placement="bottom"
                            />{" "}
                            {formatRate(pessimisticRate)}
                            <span className="ml-1 text-zinc-400">
                              (
                              {formatSignedNumber(
                                row.pessimistic.netSavedTokens,
                              )}{" "}
                              토큰 )
                            </span>
                          </span>
                          <span
                            className={`text-right ${metricTone(
                              row.optimistic.netSavedTokens,
                            )}`}
                          >
                            <BackendConditionLabel
                              backend="optimistic"
                              placement="bottom"
                            />{" "}
                            {formatRate(optimisticRate)}
                            <span className="ml-1 text-zinc-400">
                              (
                              {formatSignedNumber(
                                row.optimistic.netSavedTokens,
                              )}{" "}
                              토큰 )
                            </span>
                          </span>
                        </div>
                        <div className="relative h-9">
                          <div className="absolute top-2 left-0 h-px w-full bg-zinc-200" />
                          <span
                            aria-label="캐시를 쓰지 않았을 때 = 0%"
                            className="absolute top-0 h-5 w-px bg-zinc-300"
                            style={{ left: `${zeroPosition}%` }}
                          />
                          <div
                            className="absolute top-1.5 h-1 rounded-full bg-zinc-400"
                            style={{
                              left: `${rangeLeft}%`,
                              width: `${Math.max(0.75, rangeWidth)}%`,
                            }}
                          />
                          <span
                            aria-label="30분 만료 · 연장 없음"
                            className="absolute top-1 h-3 w-px bg-zinc-500"
                            style={{ left: `${pessimisticPosition}%` }}
                          />
                          <span
                            aria-label="만료 없음"
                            className="absolute top-1 h-3 w-px bg-zinc-500"
                            style={{ left: `${optimisticPosition}%` }}
                          />
                          <span
                            aria-label="30분 만료 · 읽으면 연장"
                            className="absolute top-0.5 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-white bg-zinc-950 shadow-sm"
                            style={{ left: `${calibratedPosition}%` }}
                          />
                          <span
                            className="absolute top-6 -translate-x-1/2 text-[10px] text-zinc-400"
                            style={{ left: `${zeroPosition}%` }}
                          >
                            0%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {selectedResult !== undefined &&
            selectedScenarioRow !== undefined &&
            selectedScenarioEvents !== null && (
              <div className="mt-8 min-w-0">
                <div className="mb-4">
                  <h3 className="text-base font-semibold text-zinc-950">
                    {selectedScenarioRow.label}
                  </h3>
                  <p className="mt-1 text-xs text-zinc-500">
                    30분 만료 · 읽으면 연장
                    {selectedScenarioRow.calibratedResults.length > 1
                      ? ` · ${selectedScenarioRow.calibratedResults.length}개 세션 중 첫 세션`
                      : ""}
                    {" · "}
                    {hasStateReadCbs
                      ? stateReadBehavior === "per-turn"
                        ? "상태 읽기 비관"
                        : "상태 읽기 낙관"
                      : "상태 읽기 해당 없음"}
                  </p>
                </div>
                <RequestCharts
                  events={selectedScenarioEvents}
                  requests={selectedResult.requests}
                />

                <h4 className="mt-6 mb-3 text-sm font-semibold text-zinc-950">
                  요청별 로그
                </h4>
                <div className="max-h-[32rem] overflow-auto rounded-2xl border border-zinc-200 bg-white">
                  <table className="w-full min-w-3xl border-collapse text-left text-sm">
                    <thead className="sticky top-0 border-b border-zinc-200 bg-white text-xs text-zinc-500">
                      <tr>
                        <th className="px-4 py-3 font-medium">요청</th>
                        <th className="px-4 py-3 text-right font-medium">분</th>
                        <th className="px-4 py-3 text-right font-medium">
                          <MetricLabel
                            label="입력 토큰"
                            placement="bottom"
                            tooltip={METRIC_TOOLTIPS.requestInputTokens}
                          />
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          <MetricLabel
                            label="캐시 읽기"
                            placement="bottom"
                            tooltip={METRIC_TOOLTIPS.readTokens}
                          />
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          <MetricLabel
                            label="캐시 쓰기"
                            placement="bottom"
                            tooltip={METRIC_TOOLTIPS.writeTokens}
                          />
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          <MetricLabel
                            label="이득 본 토큰"
                            placement="bottom"
                            tooltip={METRIC_TOOLTIPS.netSavedTokens}
                          />
                        </th>
                        <th className="px-4 py-3 font-medium">
                          <MetricLabel
                            label="브레이크포인트"
                            placement="bottom"
                            tooltip={METRIC_TOOLTIPS.breakpoint}
                          />
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {selectedResult.requests.map((request) => (
                        <tr key={request.requestIndex}>
                          <td className="px-4 py-3 text-zinc-500">
                            {request.requestIndex + 1}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {request.atMinute.toFixed(1)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {formatNumber(request.inputTokens)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {formatNumber(request.readTokens)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {formatNumber(request.writeTokens)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right tabular-nums ${metricTone(
                              request.netSavedTokens,
                            )}`}
                          >
                            {formatSignedNumber(request.netSavedTokens)}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-zinc-500">
                            {request.anchorIndexes.length === 0
                              ? "—"
                              : request.anchorIndexes.join(", ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
        </section>
      )}
      <footer className="border-t border-zinc-200 py-6 text-xs text-zinc-400">
        <a className="hover:text-zinc-700" href="./THIRD_PARTY_NOTICES.txt">
          Third-party notices
        </a>
      </footer>
      {toast === null ? null : (
        <Toast
          key={toast.id}
          message={toast.message}
          onDismiss={dismissToast}
        />
      )}
    </main>
  );
}
