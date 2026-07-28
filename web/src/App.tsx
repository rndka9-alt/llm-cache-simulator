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
import { RequestCharts, Tooltip } from "./components";
import type {
  SanitizedCard,
  SanitizedPresetLayout,
  SanitizedText,
} from "./preset";
import { layoutReadsState } from "./preset";
import {
  assessScenarioPresetAvailability,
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
  characters: number;
  detail: string;
  index: number;
  signals: string[];
  type: string;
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
      "실측으로 확인된 조건이에요. 캐시는 30분 뒤 만료되지만 읽을 때마다 시간이 연장되고, 슬롯은 대화별로 분리돼요.",
  },
  optimistic: {
    label: "만료 없음",
    tooltip: "캐시가 만료되지 않고, 슬롯은 대화별로 분리된다고 가정해요.",
  },
  pessimistic: {
    label: "30분 만료 · 연장 없음",
    tooltip:
      "캐시는 30분 뒤 만료되고 읽어도 시간이 연장되지 않으며, 슬롯은 다른 대화와 함께 써서 서로 경쟁해요.",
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
    signals.push(`매 요청 변동 ${volatileCount}`);
  }
  if (stateReadCount > 0) {
    signals.push(`상태 읽기 ${stateReadCount}`);
  }
  return signals;
}

function templateLayoutRows(
  layout: Extract<SanitizedPresetLayout, { format: "template" }>,
): LayoutRow[] {
  return layout.cards.map((card, index) => ({
    characters: cardCharacters(card),
    detail:
      card.type === "chat"
        ? `${String(card.rangeStart)} .. ${String(card.rangeEnd)}`
        : "",
    index: index + 1,
    signals: cardSignals(card),
    type: card.type,
  }));
}

function legacyLayoutRows(
  layout: Extract<SanitizedPresetLayout, { format: "legacy" }>,
): LayoutRow[] {
  const entries: { text: SanitizedText | undefined; type: string }[] = [
    { text: layout.mainPrompt, type: "main" },
    { text: layout.jailbreak, type: "jailbreak" },
    { text: layout.globalNote, type: "globalNote" },
  ];
  return entries.flatMap(({ text, type }, index): LayoutRow[] => {
    if (text === undefined) {
      return [];
    }
    return [
      {
        characters: text.len,
        detail: "",
        index: index + 1,
        signals: [
          ...(text.volatileCbsCount > 0
            ? [`매 요청 변동 ${text.volatileCbsCount}`]
            : []),
          ...(text.stateReadCbsCount > 0
            ? [`상태 읽기 ${text.stateReadCbsCount}`]
            : []),
        ],
        type,
      },
    ];
  });
}

function layoutRows(layout: SanitizedPresetLayout): LayoutRow[] {
  return layout.format === "template"
    ? templateLayoutRows(layout)
    : legacyLayoutRows(layout);
}

function createScenarioEfficiencyRows(
  report: StandaloneSimulationReport,
): ScenarioEfficiencyRow[] {
  const resultsByPreset = new Map<string, StandaloneReplayResult[]>();
  report.results.forEach((result) => {
    if (result.policyName !== "production") {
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

export function App() {
  const workerReference = useRef<Worker | null>(null);
  const fileGeneration = useRef(0);
  const fileInputReference = useRef<HTMLInputElement | null>(null);
  const runStartedAtReference = useRef<number | null>(null);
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
        setSimulationVariants(null);
        setElapsedMilliseconds(null);
        setErrorMessage(".risup 또는 .risupreset 파일만 사용할 수 있어요.");
        setStatus("error");
        return;
      }

      const worker = replaceWorker();
      setFileName(file.name);
      setLayout(null);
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
    const request: WorkerRequest = { type: "run" };
    workerReference.current.postMessage(request);
  };

  const changeStateReadBehavior = (nextBehavior: StateReadBehavior): void => {
    if (nextBehavior === stateReadBehavior) {
      return;
    }
    setStateReadBehavior(nextBehavior);
  };

  const rows = useMemo(
    () => (layout === null ? [] : layoutRows(layout)),
    [layout],
  );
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
  const scoreboardRows = useMemo(
    () => (report === null ? [] : createScenarioEfficiencyRows(report)),
    [report],
  );
  const selectedScenarioRow =
    scoreboardRows.find((row) => row.id === selectedScenarioPresetId) ??
    scoreboardRows[0];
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
    <main className="mx-auto min-h-screen max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
      <header className="mb-10 max-w-3xl">
        <p className="mb-3 text-xs font-semibold tracking-[0.2em] text-emerald-700 uppercase">
          Local-only diagnostic
        </p>
        <h1 className="text-3xl font-semibold tracking-[-0.04em] text-zinc-950 sm:text-4xl">
          LLM Cache Simulator
        </h1>
        <p className="mt-4 text-sm leading-6 text-zinc-600 sm:text-base">
          프리셋의 본문과 카드 이름은 브라우저 Worker 안에서 숫자 레이아웃으로
          환원되며, 파일은 서버로 전송되지 않아요.
        </p>
      </header>

      <section aria-labelledby="file-heading">
        <div
          className={`cursor-pointer rounded-2xl border border-dashed px-6 py-12 text-center transition ${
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
          <section className="mt-14" aria-labelledby="layout-heading">
            <details className="rounded-2xl border border-zinc-200 bg-white">
              <summary className="cursor-pointer px-5 py-5 sm:px-6">
                <div className="ml-2 inline-flex w-[calc(100%_-_1rem)] flex-wrap items-end justify-between gap-3 align-middle">
                  <div>
                    <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
                      01 · Sanitized layout
                    </p>
                    <h2
                      id="layout-heading"
                      className="mt-2 text-xl font-semibold tracking-tight text-zinc-950"
                    >
                      프리셋 레이아웃
                    </h2>
                  </div>
                  <p className="text-sm text-zinc-500">
                    {layout.format === "template"
                      ? `${layout.cardCount}개 카드`
                      : "레거시 조립 형식"}
                  </p>
                </div>
              </summary>
              <div className="border-t border-zinc-100 p-4 sm:p-5">
                {layout.format === "template" && (
                  <p className="mb-4 overflow-x-auto whitespace-nowrap rounded-xl bg-zinc-100 px-4 py-3 font-mono text-xs text-zinc-600">
                    {layout.signature}
                  </p>
                )}

                <div className="overflow-x-auto rounded-xl border border-zinc-200">
                  <table className="w-full min-w-2xl border-collapse text-left text-sm">
                    <thead className="border-b border-zinc-200 text-xs text-zinc-500">
                      <tr>
                        <th className="px-4 py-3 font-medium">#</th>
                        <th className="px-4 py-3 font-medium">카드 타입</th>
                        <th className="px-4 py-3 text-right font-medium">
                          문자
                        </th>
                        <th className="px-4 py-3 text-right font-medium">
                          근사 토큰
                        </th>
                        <th className="px-4 py-3 font-medium">
                          범위 / 변동 신호
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {rows.map((row) => (
                        <tr key={`${row.index}-${row.type}`}>
                          <td className="px-4 py-3 text-zinc-400">
                            {row.index}
                          </td>
                          <td className="px-4 py-3 font-medium text-zinc-900">
                            {row.type}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {formatNumber(row.characters)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                            {formatNumber(Math.round(row.characters / 4))}
                          </td>
                          <td className="px-4 py-3 text-zinc-500">
                            {[row.detail, ...row.signals]
                              .filter((value) => value.length > 0)
                              .join(" · ") || "고정"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          </section>

          <section className="mt-14" aria-labelledby="parameters-heading">
            <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
              02 · Session model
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
              className="mt-5 rounded-xl border border-zinc-200 bg-white px-4 py-4"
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
            <ul className="mt-5 grid gap-2 sm:grid-cols-2">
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

            <div className="mt-5 flex flex-wrap items-center gap-4">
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
              <p className="text-xs text-zinc-500">
                정책 production · 백엔드 3종 · 비용 0.9 / 0.25
              </p>
            </div>

            {status === "running" && (
              <div className="mt-5" aria-live="polite">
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
        <section className="mt-14 pb-16" aria-labelledby="results-heading">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
                03 · Results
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

          <div className="mt-5 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
            <h3 className="text-sm font-medium text-zinc-900">효율 범위</h3>
            <p className="mt-1 text-sm text-zinc-600">
              막대는 캐시 생명주기 가정 세 가지에 걸친 효율의 폭이고, 점은 실측
              조건에서의 값이에요.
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
                점 · 실측 조건의 값
              </span>
              <span>캐시를 쓰지 않았을 때 = 0%</span>
            </div>
            <div className="mt-4 grid gap-3 border-t border-zinc-100 pt-4 text-xs leading-5 text-zinc-700 sm:grid-cols-3">
              <BackendConditionLabel backend="pessimistic" placement="bottom" />
              <BackendConditionLabel backend="calibrated" placement="bottom" />
              <BackendConditionLabel backend="optimistic" placement="bottom" />
            </div>
          </div>

          <div className="mt-5 overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
            <table className="w-full min-w-3xl border-collapse text-left text-sm">
              <thead className="border-b border-zinc-200 text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-medium">
                    사용 패턴 · 실측 조건 높은 순
                  </th>
                  <th className="px-4 py-3 font-medium">실측 조건</th>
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
              <div className="mt-10 min-w-0">
                <div className="mb-4">
                  <h3 className="text-base font-semibold text-zinc-950">
                    {selectedScenarioRow.label}
                  </h3>
                  <p className="mt-1 text-xs text-zinc-500">
                    production · 30분 만료 · 읽으면 연장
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

                <h4 className="mt-8 mb-3 text-sm font-semibold text-zinc-950">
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
    </main>
  );
}
