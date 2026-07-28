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
import type {
  SanitizedCard,
  SanitizedPresetLayout,
  SanitizedText,
} from "./preset";
import type { StateReadBehavior, SynthesisOptions } from "./scenario";
import type { WorkerRequest, WorkerResponse } from "./worker-contract";

type AppStatus =
  "idle" | "decoding" | "ready" | "running" | "complete" | "error";

interface ProgressState {
  completedScenarios: number;
  totalScenarios: number;
}

interface ScoreboardRow {
  backend: string;
  inputTokens: number;
  netSavedTokens: number;
  policy: string;
  readTokens: number;
  writeTokens: number;
}

interface LayoutRow {
  characters: number;
  detail: string;
  index: number;
  signals: string[];
  type: string;
}

const DEFAULT_OPTIONS: SynthesisOptions = {
  responseTokens: 1_000,
  sessionCount: 3,
  stateReadBehavior: "both",
  turnCount: 20,
};

const NUMBER_FORMATTER = new Intl.NumberFormat("ko-KR", {
  maximumFractionDigits: 0,
});

function formatNumber(value: number): string {
  return NUMBER_FORMATTER.format(value);
}

function formatSignedNumber(value: number): string {
  return `${value > 0 ? "+" : ""}${formatNumber(value)}`;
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

function createScoreboardRows(
  report: StandaloneSimulationReport,
): ScoreboardRow[] {
  const rows = new Map<string, ScoreboardRow>();
  report.results.forEach((result) => {
    const key = `${result.policyName}\u0000${result.cacheHitSimulatorName}`;
    const existing = rows.get(key);
    if (existing === undefined) {
      rows.set(key, {
        backend: result.cacheHitSimulatorName,
        inputTokens: result.totalInputTokens,
        netSavedTokens: result.totalNetSavedTokens,
        policy: result.policyName,
        readTokens: result.totalReadTokens,
        writeTokens: result.totalWriteTokens,
      });
      return;
    }
    existing.inputTokens += result.totalInputTokens;
    existing.netSavedTokens += result.totalNetSavedTokens;
    existing.readTokens += result.totalReadTokens;
    existing.writeTokens += result.totalWriteTokens;
  });
  return [...rows.values()].sort((left, right) =>
    `${left.policy}:${left.backend}`.localeCompare(
      `${right.policy}:${right.backend}`,
    ),
  );
}

function isSupportedFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  return lowerName.endsWith(".risup") || lowerName.endsWith(".risupreset");
}

function isStateReadBehavior(value: string): value is StateReadBehavior {
  return value === "both" || value === "fixed" || value === "per-turn";
}

function resultLabel(result: StandaloneReplayResult): string {
  return `${result.scenarioLabel} · ${result.policyName} · ${result.cacheHitSimulatorName}`;
}

export function App() {
  const workerReference = useRef<Worker | null>(null);
  const fileGeneration = useRef(0);
  const fileInputReference = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState<AppStatus>("idle");
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [layout, setLayout] = useState<SanitizedPresetLayout | null>(null);
  const [options, setOptions] = useState<SynthesisOptions>(DEFAULT_OPTIONS);
  const [progress, setProgress] = useState<ProgressState>({
    completedScenarios: 0,
    totalScenarios: 0,
  });
  const [report, setReport] = useState<StandaloneSimulationReport | null>(null);
  const [selectedResultIndex, setSelectedResultIndex] = useState(0);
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
          completedScenarios: response.completedScenarios,
          totalScenarios: response.totalScenarios,
        });
        return;
      }
      if (response.type === "complete") {
        setReport(response.report);
        setSelectedResultIndex(0);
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
        setReport(null);
        setErrorMessage("프리셋 파일은 한 번에 하나만 넣어 주세요.");
        setStatus("error");
        return;
      }
      const file = files[0];
      if (!isSupportedFile(file)) {
        replaceWorker();
        setFileName(file.name);
        setLayout(null);
        setReport(null);
        setErrorMessage(".risup 또는 .risupreset 파일만 사용할 수 있어요.");
        setStatus("error");
        return;
      }

      const worker = replaceWorker();
      setFileName(file.name);
      setLayout(null);
      setReport(null);
      setErrorMessage(null);
      setProgress({ completedScenarios: 0, totalScenarios: 0 });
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

  const updateOptions = (nextOptions: SynthesisOptions): void => {
    setOptions(nextOptions);
    if (layout !== null) {
      setStatus("ready");
    }
    setReport(null);
    setProgress({ completedScenarios: 0, totalScenarios: 0 });
  };

  const runSimulation = (): void => {
    if (layout === null || workerReference.current === null) {
      setErrorMessage("먼저 프리셋 파일을 불러와 주세요.");
      setStatus("error");
      return;
    }
    setErrorMessage(null);
    setReport(null);
    setProgress({ completedScenarios: 0, totalScenarios: 0 });
    setStatus("running");
    const request: WorkerRequest = { options, type: "run" };
    workerReference.current.postMessage(request);
  };

  const rows = useMemo(
    () => (layout === null ? [] : layoutRows(layout)),
    [layout],
  );
  const scoreboardRows = useMemo(
    () => (report === null ? [] : createScoreboardRows(report)),
    [report],
  );
  const selectedResult = report?.results[selectedResultIndex];
  const progressPercent =
    progress.totalScenarios === 0
      ? 0
      : (progress.completedScenarios / progress.totalScenarios) * 100;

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
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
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

            {layout.format === "template" && (
              <p className="mb-4 overflow-x-auto whitespace-nowrap rounded-xl bg-zinc-100 px-4 py-3 font-mono text-xs text-zinc-600">
                {layout.signature}
              </p>
            )}

            <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
              <table className="w-full min-w-2xl border-collapse text-left text-sm">
                <thead className="border-b border-zinc-200 text-xs text-zinc-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">#</th>
                    <th className="px-4 py-3 font-medium">카드 타입</th>
                    <th className="px-4 py-3 text-right font-medium">문자</th>
                    <th className="px-4 py-3 text-right font-medium">
                      근사 토큰
                    </th>
                    <th className="px-4 py-3 font-medium">범위 / 변동 신호</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {rows.map((row) => (
                    <tr key={`${row.index}-${row.type}`}>
                      <td className="px-4 py-3 text-zinc-400">{row.index}</td>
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
          </section>

          <section className="mt-14" aria-labelledby="parameters-heading">
            <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
              02 · Session model
            </p>
            <h2
              id="parameters-heading"
              className="mt-2 text-xl font-semibold tracking-tight text-zinc-950"
            >
              시뮬레이션 파라미터
            </h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <label className="rounded-2xl border border-zinc-200 bg-white p-4">
                <span className="block text-xs font-medium text-zinc-500">
                  세션 수
                </span>
                <input
                  className="mt-3 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  max={30}
                  min={1}
                  onChange={(event) =>
                    updateOptions({
                      ...options,
                      sessionCount: Number(event.currentTarget.value),
                    })
                  }
                  type="number"
                  value={options.sessionCount}
                />
              </label>
              <label className="rounded-2xl border border-zinc-200 bg-white p-4">
                <span className="block text-xs font-medium text-zinc-500">
                  세션당 턴
                </span>
                <input
                  className="mt-3 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  max={40}
                  min={2}
                  onChange={(event) =>
                    updateOptions({
                      ...options,
                      turnCount: Number(event.currentTarget.value),
                    })
                  }
                  type="number"
                  value={options.turnCount}
                />
              </label>
              <label className="rounded-2xl border border-zinc-200 bg-white p-4">
                <span className="block text-xs font-medium text-zinc-500">
                  평균 응답 토큰
                </span>
                <input
                  className="mt-3 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  max={8000}
                  min={50}
                  onChange={(event) =>
                    updateOptions({
                      ...options,
                      responseTokens: Number(event.currentTarget.value),
                    })
                  }
                  type="number"
                  value={options.responseTokens}
                />
              </label>
              <label className="rounded-2xl border border-zinc-200 bg-white p-4">
                <span className="block text-xs font-medium text-zinc-500">
                  상태 읽기 CBS
                </span>
                <select
                  className="mt-3 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm"
                  onChange={(event) => {
                    if (isStateReadBehavior(event.currentTarget.value)) {
                      updateOptions({
                        ...options,
                        stateReadBehavior: event.currentTarget.value,
                      });
                    }
                  }}
                  value={options.stateReadBehavior}
                >
                  <option value="both">고정 + 매턴 변동</option>
                  <option value="fixed">고정만</option>
                  <option value="per-turn">매턴 변동만</option>
                </select>
              </label>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button
                className="rounded-xl bg-zinc-950 px-5 py-3 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
                disabled={status === "running"}
                onClick={runSimulation}
                type="button"
              >
                {status === "running" ? "시뮬레이션 중..." : "시뮬레이션 실행"}
              </button>
              <p className="text-xs text-zinc-500">
                정책 production / no-cache · 백엔드 3종 · 비용 0.9 / 0.25
              </p>
            </div>

            {status === "running" && (
              <div className="mt-5" aria-live="polite">
                <div className="mb-2 flex justify-between text-xs text-zinc-500">
                  <span>시나리오 단위로 계산 중</span>
                  <span>
                    {progress.completedScenarios} / {progress.totalScenarios}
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
          <p className="text-xs font-semibold tracking-[0.16em] text-zinc-400 uppercase">
            03 · Results
          </p>
          <h2
            id="results-heading"
            className="mt-2 text-xl font-semibold tracking-tight text-zinc-950"
          >
            캐시 효율 결과
          </h2>

          <div className="mt-5 overflow-x-auto rounded-2xl border border-zinc-200 bg-white">
            <table className="w-full min-w-3xl border-collapse text-left text-sm">
              <thead className="border-b border-zinc-200 text-xs text-zinc-500">
                <tr>
                  <th className="px-4 py-3 font-medium">정책</th>
                  <th className="px-4 py-3 font-medium">백엔드</th>
                  <th className="px-4 py-3 text-right font-medium">입력</th>
                  <th className="px-4 py-3 text-right font-medium">읽기</th>
                  <th className="px-4 py-3 text-right font-medium">쓰기</th>
                  <th className="px-4 py-3 text-right font-medium">순절감</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {scoreboardRows.map((row) => (
                  <tr key={`${row.policy}-${row.backend}`}>
                    <td className="px-4 py-3 font-medium text-zinc-900">
                      {row.policy}
                    </td>
                    <td className="px-4 py-3 text-zinc-600">{row.backend}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                      {formatNumber(row.inputTokens)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                      {formatNumber(row.readTokens)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                      {formatNumber(row.writeTokens)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-medium tabular-nums ${
                        row.netSavedTokens >= 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {formatSignedNumber(row.netSavedTokens)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedResult !== undefined && (
            <div className="mt-10">
              <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                <h3 className="text-base font-semibold text-zinc-950">
                  요청별 로그
                </h3>
                <label className="text-xs text-zinc-500">
                  결과 조합
                  <select
                    className="ml-2 max-w-xs rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700"
                    onChange={(event) =>
                      setSelectedResultIndex(Number(event.currentTarget.value))
                    }
                    value={selectedResultIndex}
                  >
                    {report.results.map((result, index) => (
                      <option
                        key={`${result.scenarioId}-${result.policyName}-${result.cacheHitSimulatorName}`}
                        value={index}
                      >
                        {resultLabel(result)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="max-h-[32rem] overflow-auto rounded-2xl border border-zinc-200 bg-white">
                <table className="w-full min-w-3xl border-collapse text-left text-sm">
                  <thead className="sticky top-0 border-b border-zinc-200 bg-white text-xs text-zinc-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">요청</th>
                      <th className="px-4 py-3 text-right font-medium">분</th>
                      <th className="px-4 py-3 text-right font-medium">입력</th>
                      <th className="px-4 py-3 text-right font-medium">읽기</th>
                      <th className="px-4 py-3 text-right font-medium">쓰기</th>
                      <th className="px-4 py-3 text-right font-medium">
                        순절감
                      </th>
                      <th className="px-4 py-3 font-medium">앵커</th>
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
                        <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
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
