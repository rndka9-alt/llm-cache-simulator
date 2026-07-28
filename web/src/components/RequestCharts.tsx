import type { StandaloneReplayRequestLog } from "@simulator";
import type {
  ScenarioEvent,
  ScenarioEventCacheImpact,
  ScenarioEventType,
  ScenarioRequestEventMap,
} from "../scenario";
import {
  useId,
  useState,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

interface ChartColorProperties extends CSSProperties {
  "--chart-axis": string;
  "--chart-grid": string;
  "--chart-label": string;
  "--chart-event-loss": string;
  "--chart-event-neutral": string;
  "--chart-profit-line": string;
  "--chart-profit-negative": string;
  "--chart-profit-positive": string;
  "--chart-read": string;
  "--chart-secondary-text": string;
  "--chart-write": string;
}

const CHART_COLOR_PROPERTIES: ChartColorProperties = {
  "--chart-axis": "#c3c2b7",
  "--chart-event-loss": "#4a3aa7",
  "--chart-event-neutral": "#898781",
  "--chart-grid": "#e1e0d9",
  "--chart-label": "#898781",
  "--chart-profit-line": "#0b0b0b",
  "--chart-profit-negative": "#e34948",
  "--chart-profit-positive": "#2a78d6",
  "--chart-read": "#2a78d6",
  "--chart-secondary-text": "#52514e",
  "--chart-write": "#eb6834",
};

const CHART_WIDTH = 960;
const CHART_HEIGHT = 284;
const PLOT_LEFT = 76;
const PLOT_RIGHT = 24;
const PLOT_TOP = 24;
const PLOT_BOTTOM = 68;
const PLOT_WIDTH = CHART_WIDTH - PLOT_LEFT - PLOT_RIGHT;
const PLOT_HEIGHT = CHART_HEIGHT - PLOT_TOP - PLOT_BOTTOM;
const PLOT_BOTTOM_Y = CHART_HEIGHT - PLOT_BOTTOM;
const X_TICK_LABEL_Y = PLOT_BOTTOM_Y + 22;
const X_AXIS_LABEL_Y = PLOT_BOTTOM_Y + 32;
const EVENT_LANE_Y = PLOT_BOTTOM_Y + 51;
// 17 viewBox units stay above 24 CSS pixels at the chart's 44rem minimum width.
const EVENT_MARK_HIT_RADIUS = 17;
const EVENT_MARK_HIGHLIGHT_SCALE = 1.45;
const EVENT_MARK_RELATED_OPACITY = 0.58;
const EVENT_MARK_MUTED_OPACITY = 0.18;
const Y_TICK_COUNT = 5;

const AXIS_NUMBER_FORMATTER = new Intl.NumberFormat("ko-KR", {
  maximumFractionDigits: 1,
  notation: "compact",
});
const TOOLTIP_NUMBER_FORMATTER = new Intl.NumberFormat("ko-KR", {
  maximumFractionDigits: 0,
});

interface ChartPoint {
  request: StandaloneReplayRequestLog;
  value: number;
}

interface TooltipLine {
  label: string;
  mark?: ReactNode;
  value: string;
}

interface ChartTooltipProps {
  lines: readonly TooltipLine[];
  pointX: number;
  title: string;
}

type ChartId = "cumulative-profit" | "per-request-savings" | "read-write";

type EventShape =
  | "circle"
  | "cross"
  | "diamond"
  | "hexagon"
  | "plus"
  | "ring"
  | "square"
  | "triangle-down"
  | "triangle-up";

interface EventFilterDefinition {
  cacheImpact: ScenarioEventCacheImpact;
  label: string;
  shape: EventShape;
  type: ScenarioEventType;
}

interface ActiveEventMark {
  chartId: ChartId;
  event: ScenarioEvent;
  eventIndex: number;
  requestIndex: number;
  requestPosition: number;
}

interface PositionedEventMark {
  event: ScenarioEvent;
  eventIndex: number;
  requestIndex: number;
  requestPosition: number;
  x: number;
  y: number;
}

interface EventInteractionProps {
  activeEventMark: ActiveEventMark | null;
  chartId: ChartId;
  onFocusedEventMarkChange: (mark: ActiveEventMark | null) => void;
  onHoveredEventMarkChange: (mark: ActiveEventMark | null) => void;
}

const EVENT_FILTER_DEFINITIONS = [
  {
    cacheImpact: "loss",
    label: "트림",
    shape: "triangle-up",
    type: "trim",
  },
  {
    cacheImpact: "loss",
    label: "롤백",
    shape: "triangle-down",
    type: "rollback",
  },
  {
    cacheImpact: "loss",
    label: "중간 수정",
    shape: "diamond",
    type: "mid-edit",
  },
  {
    cacheImpact: "loss",
    label: "메모리 갱신",
    shape: "circle",
    type: "memory-update",
  },
  {
    cacheImpact: "loss",
    label: "로어 토글",
    shape: "square",
    type: "lore-toggle",
  },
  {
    cacheImpact: "loss",
    label: "방 전환·복귀",
    shape: "hexagon",
    type: "room-change",
  },
  {
    cacheImpact: "loss",
    label: "휘발 CBS",
    shape: "cross",
    type: "volatile-cbs",
  },
  {
    cacheImpact: "loss",
    label: "긴 자리비움",
    shape: "plus",
    type: "long-idle",
  },
  {
    cacheImpact: "neutral",
    label: "리롤",
    shape: "ring",
    type: "reroll",
  },
] satisfies readonly EventFilterDefinition[];

const EVENT_EXPLANATIONS = {
  "long-idle":
    "30분 넘게 쉬었어요. 내용은 그대로지만 캐시가 시간이 지나 사라졌어요.",
  "lore-toggle":
    "조건부 로어 카드가 들어오거나 빠져 요청의 앞부분과 순서가 바뀌었어요. 저장해둔 캐시와 달라져서 그 지점부터 다시 만들어야 해요.",
  "memory-update":
    "메모리 카드의 내용과 분량이 갱신됐어요. 요청의 앞부분이 바뀌어 그 뒤에 저장해둔 캐시를 그대로 쓸 수 없어요.",
  "mid-edit":
    "몇 턴 전 응답을 같은 길이의 새 내용으로 고쳤어요. 길이가 같아도 내용이 달라지면 저장해둔 캐시를 쓸 수 없어요.",
  reroll:
    "같은 내용으로 곧바로 다시 요청했어요. 요청마다 바뀌는 CBS가 없다면 저장해둔 캐시가 그대로 맞아서 이득이에요.",
  rollback:
    "최근 대화를 되돌린 뒤 다시 요청했어요. 앞부분이 달라져 직전 요청에서 저장한 캐시를 그대로 쓰기 어려워요.",
  "room-change":
    "다른 대화방으로 옮겼거나 이전 방으로 돌아왔어요. 방마다 컨텍스트가 달라지고, 돌아온 방의 캐시는 TTL 안에 남아 있을 때만 다시 쓸 수 있어요.",
  trim: "대화가 길어져서 오래된 앞부분이 잘렸어요. 앞이 바뀌면 캐시를 처음부터 다시 만들어야 해요.",
  "volatile-cbs":
    "휘발 CBS가 요청마다 새 값으로 바뀌었어요. 그 카드 뒤의 브레이크포인트까지 내용이 달라져 저장해둔 캐시를 쓸 수 없어요.",
} satisfies Record<ScenarioEventType, string>;

const EVENT_MARK_OFFSETS = [
  { x: 0, y: 0 },
  { x: -6, y: -6 },
  { x: 6, y: 6 },
  { x: 6, y: -6 },
  { x: -6, y: 6 },
  { x: -10, y: 0 },
  { x: 10, y: 0 },
  { x: 0, y: -8 },
  { x: 0, y: 8 },
];

function formatAxisNumber(value: number): string {
  return AXIS_NUMBER_FORMATTER.format(value);
}

function eventDefinition(type: ScenarioEventType): EventFilterDefinition {
  const definition = EVENT_FILTER_DEFINITIONS.find(
    (candidate) => candidate.type === type,
  );
  if (definition === undefined) {
    throw new Error(`Missing chart shape for event ${type}.`);
  }
  return definition;
}

function eventColor(cacheImpact: ScenarioEventCacheImpact): string {
  return cacheImpact === "loss"
    ? "var(--chart-event-loss)"
    : "var(--chart-event-neutral)";
}

function requestEvents(
  events: ScenarioRequestEventMap,
  requestIndex: number,
): readonly ScenarioEvent[] {
  return events[requestIndex] ?? [];
}

function eventTooltipLines(
  events: readonly ScenarioEvent[],
): readonly TooltipLine[] {
  if (events.length === 0) {
    return [{ label: "이벤트", value: "없음" }];
  }
  return events.map((event, index) => ({
    label: index === 0 ? "이벤트" : "",
    value: event.label,
  }));
}

function formatTooltipNumber(value: number): string {
  return TOOLTIP_NUMBER_FORMATTER.format(value);
}

function formatSignedTooltipNumber(value: number): string {
  return `${value > 0 ? "+" : ""}${formatTooltipNumber(value)}`;
}

function xPosition(index: number, pointCount: number): number {
  if (pointCount === 1) {
    return PLOT_LEFT + PLOT_WIDTH / 2;
  }
  return PLOT_LEFT + (index / (pointCount - 1)) * PLOT_WIDTH;
}

function yPosition(value: number, minimum: number, maximum: number): number {
  return PLOT_TOP + ((maximum - value) / (maximum - minimum)) * PLOT_HEIGHT;
}

function profitDomain(values: readonly number[]): readonly [number, number] {
  const rawMinimum = Math.min(0, ...values);
  const rawMaximum = Math.max(0, ...values);
  if (rawMinimum === rawMaximum) {
    return [-1, 1];
  }
  const span = rawMaximum - rawMinimum;
  return [
    rawMinimum < 0 ? rawMinimum - span * 0.08 : 0,
    rawMaximum > 0 ? rawMaximum + span * 0.08 : 0,
  ];
}

function tokenDomain(values: readonly number[]): readonly [number, number] {
  const rawMaximum = Math.max(...values);
  return [0, rawMaximum === 0 ? 1 : rawMaximum * 1.08];
}

function linearTicks(minimum: number, maximum: number): readonly number[] {
  return Array.from(
    { length: Y_TICK_COUNT },
    (_, index) => minimum + ((maximum - minimum) * index) / (Y_TICK_COUNT - 1),
  );
}

function requestTickIndexes(pointCount: number): readonly number[] {
  const candidates = [0, 0.25, 0.5, 0.75, 1].map((ratio) =>
    Math.round((pointCount - 1) * ratio),
  );
  return [...new Set(candidates)];
}

function linePoints(
  values: readonly number[],
  minimum: number,
  maximum: number,
): string {
  return values
    .map(
      (value, index) =>
        `${xPosition(index, values.length)},${yPosition(
          value,
          minimum,
          maximum,
        )}`,
    )
    .join(" ");
}

function areaPath(
  values: readonly number[],
  minimum: number,
  maximum: number,
): string {
  const zeroY = yPosition(0, minimum, maximum);
  const firstX = xPosition(0, values.length);
  const lastX = xPosition(values.length - 1, values.length);
  const points = values
    .map(
      (value, index) =>
        `L ${xPosition(index, values.length)} ${yPosition(
          value,
          minimum,
          maximum,
        )}`,
    )
    .join(" ");
  return `M ${firstX} ${zeroY} ${points} L ${lastX} ${zeroY} Z`;
}

function nearestPointIndex(
  event: MouseEvent<SVGRectElement>,
  pointCount: number,
): number {
  const svg = event.currentTarget.ownerSVGElement;
  if (svg === null) {
    throw new Error("Chart interaction requires an owning SVG element.");
  }
  const bounds = svg.getBoundingClientRect();
  const viewBoxX = ((event.clientX - bounds.left) / bounds.width) * CHART_WIDTH;
  if (pointCount === 1) {
    return 0;
  }
  const rawIndex = Math.round(
    ((viewBoxX - PLOT_LEFT) / PLOT_WIDTH) * (pointCount - 1),
  );
  return Math.max(0, Math.min(pointCount - 1, rawIndex));
}

function EventMark({ color, shape }: { color: string; shape: EventShape }) {
  if (shape === "triangle-up") {
    return <path d="M 0 -5 L 5 4 L -5 4 Z" fill={color} />;
  }
  if (shape === "triangle-down") {
    return <path d="M -5 -4 L 5 -4 L 0 5 Z" fill={color} />;
  }
  if (shape === "diamond") {
    return <path d="M 0 -5 L 5 0 L 0 5 L -5 0 Z" fill={color} />;
  }
  if (shape === "circle") {
    return <circle cx={0} cy={0} fill={color} r={4.5} />;
  }
  if (shape === "square") {
    return <rect fill={color} height={8} width={8} x={-4} y={-4} />;
  }
  if (shape === "hexagon") {
    return (
      <path
        d="M -5 0 L -2.5 -4.5 L 2.5 -4.5 L 5 0 L 2.5 4.5 L -2.5 4.5 Z"
        fill={color}
      />
    );
  }
  if (shape === "cross") {
    return (
      <g stroke={color} strokeLinecap="round" strokeWidth={2}>
        <line x1={-4} x2={4} y1={-4} y2={4} />
        <line x1={4} x2={-4} y1={-4} y2={4} />
      </g>
    );
  }
  if (shape === "plus") {
    return (
      <g stroke={color} strokeLinecap="round" strokeWidth={2}>
        <line x1={-5} x2={5} y1={0} y2={0} />
        <line x1={0} x2={0} y1={-5} y2={5} />
      </g>
    );
  }
  return (
    <circle
      cx={0}
      cy={0}
      fill="#ffffff"
      r={4.5}
      stroke={color}
      strokeWidth={2}
    />
  );
}

function EventFilterLine({
  onToggle,
  visibleEventTypes,
}: {
  onToggle: (type: ScenarioEventType) => void;
  visibleEventTypes: ReadonlySet<ScenarioEventType>;
}) {
  return (
    <div
      aria-label="세 차트 공통 이벤트 필터"
      className="overflow-x-auto rounded-xl border border-zinc-200 bg-white px-3 py-2"
    >
      <div className="flex min-w-max items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-zinc-600">이벤트</span>
        {EVENT_FILTER_DEFINITIONS.map((definition) => {
          const visible = visibleEventTypes.has(definition.type);
          return (
            <button
              aria-pressed={visible}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs transition ${
                visible
                  ? "bg-zinc-100 text-zinc-900"
                  : "bg-white text-zinc-400 hover:bg-zinc-50"
              }`}
              key={definition.type}
              onClick={() => onToggle(definition.type)}
              type="button"
            >
              <svg
                aria-hidden="true"
                className={visible ? "opacity-100" : "opacity-45"}
                height={18}
                viewBox="0 0 20 20"
                width={18}
              >
                <g transform="translate(10 10)">
                  <EventMark
                    color={eventColor(definition.cacheImpact)}
                    shape={definition.shape}
                  />
                </g>
              </svg>
              {definition.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function eventMarkOffset(eventIndex: number): { x: number; y: number } {
  const offset = EVENT_MARK_OFFSETS[eventIndex % EVENT_MARK_OFFSETS.length];
  if (offset === undefined) {
    throw new Error("Event mark offsets must not be empty.");
  }
  return offset;
}

function positionedEventMarks(
  events: ScenarioRequestEventMap,
  requests: readonly StandaloneReplayRequestLog[],
  visibleEventTypes: ReadonlySet<ScenarioEventType>,
): readonly PositionedEventMark[] {
  return requests.flatMap((request, requestPosition) => {
    const visibleEvents = requestEvents(events, request.requestIndex).filter(
      (event) => visibleEventTypes.has(event.type),
    );
    return visibleEvents.map((event, eventIndex) => {
      const offset = eventMarkOffset(eventIndex);
      return {
        event,
        eventIndex,
        requestIndex: request.requestIndex,
        requestPosition,
        x: xPosition(requestPosition, requests.length) + offset.x,
        y: EVENT_LANE_Y + offset.y,
      };
    });
  });
}

function nearestEventMark(
  event: MouseEvent<SVGRectElement>,
  marks: readonly PositionedEventMark[],
): PositionedEventMark | null {
  const svg = event.currentTarget.ownerSVGElement;
  if (svg === null) {
    throw new Error("Event lane interaction requires an owning SVG element.");
  }
  const bounds = svg.getBoundingClientRect();
  const pointerX = ((event.clientX - bounds.left) / bounds.width) * CHART_WIDTH;
  const pointerY =
    ((event.clientY - bounds.top) / bounds.height) * CHART_HEIGHT;
  let nearestMark: PositionedEventMark | null = null;
  let nearestDistanceSquared = EVENT_MARK_HIT_RADIUS ** 2;
  marks.forEach((mark) => {
    const distanceSquared = (pointerX - mark.x) ** 2 + (pointerY - mark.y) ** 2;
    if (distanceSquared <= nearestDistanceSquared) {
      nearestMark = mark;
      nearestDistanceSquared = distanceSquared;
    }
  });
  return nearestMark;
}

function sameEventMark(
  activeEventMark: ActiveEventMark,
  mark: PositionedEventMark,
): boolean {
  return (
    activeEventMark.requestIndex === mark.requestIndex &&
    activeEventMark.eventIndex === mark.eventIndex &&
    activeEventMark.event.type === mark.event.type
  );
}

function matchingActiveEventMarks(
  left: ActiveEventMark | null,
  right: ActiveEventMark | null,
): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return (
    left.chartId === right.chartId &&
    left.requestIndex === right.requestIndex &&
    left.requestPosition === right.requestPosition &&
    left.eventIndex === right.eventIndex &&
    left.event.type === right.event.type &&
    left.event.label === right.event.label
  );
}

export function EventLane({
  activeEventMark,
  chartId,
  events,
  onFocusedEventMarkChange,
  onHoveredEventMarkChange,
  requests,
  visibleEventTypes,
}: {
  activeEventMark: ActiveEventMark | null;
  chartId: ChartId;
  events: ScenarioRequestEventMap;
  onFocusedEventMarkChange: (mark: ActiveEventMark | null) => void;
  onHoveredEventMarkChange: (mark: ActiveEventMark | null) => void;
  requests: readonly StandaloneReplayRequestLog[];
  visibleEventTypes: ReadonlySet<ScenarioEventType>;
}) {
  const marks = positionedEventMarks(events, requests, visibleEventTypes);

  function activateMark(mark: PositionedEventMark): ActiveEventMark {
    return {
      chartId,
      event: mark.event,
      eventIndex: mark.eventIndex,
      requestIndex: mark.requestIndex,
      requestPosition: mark.requestPosition,
    };
  }

  return (
    <g aria-label="이벤트 레인">
      <line
        stroke="var(--chart-axis)"
        strokeWidth={1}
        x1={PLOT_LEFT}
        x2={CHART_WIDTH - PLOT_RIGHT}
        y1={EVENT_LANE_Y}
        y2={EVENT_LANE_Y}
      />
      <text
        fill="var(--chart-label)"
        fontSize={10}
        textAnchor="end"
        x={PLOT_LEFT - 10}
        y={EVENT_LANE_Y + 4}
      >
        이벤트
      </text>
      {marks.map((mark) => {
        const highlighted =
          activeEventMark !== null && sameEventMark(activeEventMark, mark);
        const related =
          activeEventMark !== null &&
          activeEventMark.event.type === mark.event.type;
        const emphasis =
          activeEventMark === null
            ? "default"
            : highlighted
              ? "active"
              : related
                ? "related"
                : "muted";
        const opacity =
          emphasis === "related"
            ? EVENT_MARK_RELATED_OPACITY
            : emphasis === "muted"
              ? EVENT_MARK_MUTED_OPACITY
              : 1;
        return (
          <g
            aria-label={`${mark.event.label}. ${
              EVENT_EXPLANATIONS[mark.event.type]
            }`}
            data-event-emphasis={emphasis}
            data-event-highlighted={highlighted ? "true" : undefined}
            data-event-lane-type={mark.event.type}
            key={`${mark.requestIndex}-${mark.event.type}-${mark.eventIndex}`}
            onBlur={() => onFocusedEventMarkChange(null)}
            onFocus={(event) => {
              event.currentTarget.scrollIntoView({
                block: "nearest",
                inline: "nearest",
              });
              onFocusedEventMarkChange(activateMark(mark));
            }}
            opacity={opacity}
            pointerEvents="none"
            role="group"
            tabIndex={0}
            transform={`translate(${mark.x} ${mark.y})`}
          >
            <circle
              data-event-hit-area="true"
              fill="transparent"
              r={EVENT_MARK_HIT_RADIUS}
            />
            {highlighted ? (
              <>
                <circle
                  data-event-ring="ink"
                  fill="none"
                  r={10}
                  stroke="var(--chart-profit-line)"
                  strokeWidth={1.5}
                />
                <circle
                  data-event-ring="surface"
                  fill="none"
                  r={8.25}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
              </>
            ) : null}
            <g
              transform={
                highlighted ? `scale(${EVENT_MARK_HIGHLIGHT_SCALE})` : undefined
              }
            >
              <EventMark
                color={eventColor(mark.event.cacheImpact)}
                shape={eventDefinition(mark.event.type).shape}
              />
            </g>
          </g>
        );
      })}
      <rect
        aria-hidden="true"
        fill="transparent"
        height={EVENT_MARK_HIT_RADIUS * 2 + 16}
        onMouseLeave={() => onHoveredEventMarkChange(null)}
        onMouseMove={(event) => {
          const nearestMark = nearestEventMark(event, marks);
          onHoveredEventMarkChange(
            nearestMark === null ? null : activateMark(nearestMark),
          );
        }}
        width={CHART_WIDTH}
        x={0}
        y={EVENT_LANE_Y - EVENT_MARK_HIT_RADIUS - 8}
      />
    </g>
  );
}

function ChartGrid({
  maximum,
  minimum,
  pointCount,
  requests,
}: {
  maximum: number;
  minimum: number;
  pointCount: number;
  requests: readonly StandaloneReplayRequestLog[];
}) {
  const ticks = linearTicks(minimum, maximum);
  return (
    <>
      {ticks.map((tick) => {
        const tickY = yPosition(tick, minimum, maximum);
        return (
          <g key={tick}>
            <line
              stroke="var(--chart-grid)"
              strokeWidth={1}
              x1={PLOT_LEFT}
              x2={CHART_WIDTH - PLOT_RIGHT}
              y1={tickY}
              y2={tickY}
            />
            <text
              className="tabular-nums"
              fill="var(--chart-label)"
              fontSize={11}
              textAnchor="end"
              x={PLOT_LEFT - 10}
              y={tickY + 4}
            >
              {formatAxisNumber(tick)}
            </text>
          </g>
        );
      })}
      {requests.map((request, index) =>
        request.elapsedMinutes > 30 ? (
          <g key={`ttl-${request.requestIndex}`}>
            <line
              stroke="var(--chart-grid)"
              strokeWidth={1}
              x1={xPosition(index, pointCount)}
              x2={xPosition(index, pointCount)}
              y1={PLOT_TOP}
              y2={CHART_HEIGHT - PLOT_BOTTOM}
            />
            <text
              fill="var(--chart-label)"
              fontSize={10}
              textAnchor="middle"
              x={xPosition(index, pointCount)}
              y={PLOT_TOP - 8}
            >
              TTL
            </text>
          </g>
        ) : null,
      )}
      <line
        stroke="var(--chart-axis)"
        strokeWidth={1}
        x1={PLOT_LEFT}
        x2={PLOT_LEFT}
        y1={PLOT_TOP}
        y2={CHART_HEIGHT - PLOT_BOTTOM}
      />
      <line
        stroke="var(--chart-axis)"
        strokeWidth={1}
        x1={PLOT_LEFT}
        x2={CHART_WIDTH - PLOT_RIGHT}
        y1={CHART_HEIGHT - PLOT_BOTTOM}
        y2={CHART_HEIGHT - PLOT_BOTTOM}
      />
      {requestTickIndexes(pointCount).map((index) => (
        <g key={`request-tick-${index}`}>
          <line
            stroke="var(--chart-axis)"
            strokeWidth={1}
            x1={xPosition(index, pointCount)}
            x2={xPosition(index, pointCount)}
            y1={CHART_HEIGHT - PLOT_BOTTOM}
            y2={CHART_HEIGHT - PLOT_BOTTOM + 5}
          />
          <text
            className="tabular-nums"
            fill="var(--chart-label)"
            fontSize={11}
            textAnchor="middle"
            x={xPosition(index, pointCount)}
            y={X_TICK_LABEL_Y}
          >
            {index + 1}
          </text>
        </g>
      ))}
      <text
        fill="var(--chart-label)"
        fontSize={11}
        textAnchor="end"
        x={CHART_WIDTH - PLOT_RIGHT}
        y={X_AXIS_LABEL_Y}
      >
        요청 번호
      </text>
    </>
  );
}

function ChartTooltip({ lines, pointX, title }: ChartTooltipProps) {
  const width = 286;
  const height = 32 + lines.length * 19;
  const tooltipX = Math.max(
    PLOT_LEFT,
    Math.min(pointX + 12, CHART_WIDTH - PLOT_RIGHT - width),
  );
  const tooltipY = PLOT_TOP + 8;
  return (
    <g pointerEvents="none" role="tooltip">
      <rect
        fill="#ffffff"
        height={height}
        rx={8}
        stroke="var(--chart-axis)"
        width={width}
        x={tooltipX}
        y={tooltipY}
      />
      <text
        fill="var(--chart-profit-line)"
        fontSize={11}
        fontWeight={600}
        x={tooltipX + 12}
        y={tooltipY + 19}
      >
        {title}
      </text>
      {lines.map((line, index) => (
        <g key={`${line.label}-${index}`}>
          {line.mark === undefined ? null : (
            <g
              transform={`translate(${tooltipX + 12} ${
                tooltipY + 35 + index * 19
              })`}
            >
              {line.mark}
            </g>
          )}
          <text
            fill="var(--chart-secondary-text)"
            fontSize={11}
            x={tooltipX + (line.mark === undefined ? 12 : 28)}
            y={tooltipY + 39 + index * 19}
          >
            {line.label}
          </text>
          <text
            fill="var(--chart-profit-line)"
            fontSize={11}
            textAnchor="end"
            x={tooltipX + width - 12}
            y={tooltipY + 39 + index * 19}
          >
            {line.value}
          </text>
        </g>
      ))}
    </g>
  );
}

function wrapTooltipText(
  text: string,
  maximumCharacters: number,
): readonly string[] {
  const lines: string[] = [];
  let currentLine = "";
  text.split(" ").forEach((word) => {
    const candidate = currentLine === "" ? word : `${currentLine} ${word}`;
    if (candidate.length <= maximumCharacters) {
      currentLine = candidate;
      return;
    }
    if (currentLine !== "") {
      lines.push(currentLine);
    }
    currentLine = word;
  });
  if (currentLine !== "") {
    lines.push(currentLine);
  }
  return lines;
}

function EventTooltip({
  activeEventMark,
  pointCount,
}: {
  activeEventMark: ActiveEventMark;
  pointCount: number;
}) {
  const width = 400;
  const descriptionLines = wrapTooltipText(
    EVENT_EXPLANATIONS[activeEventMark.event.type],
    34,
  );
  const height = 45 + descriptionLines.length * 18;
  const pointX = xPosition(activeEventMark.requestPosition, pointCount);
  const tooltipX = Math.max(
    PLOT_LEFT,
    Math.min(pointX + 14, CHART_WIDTH - PLOT_RIGHT - width),
  );
  const tooltipY = PLOT_TOP + 8;
  return (
    <g pointerEvents="none" role="tooltip">
      <rect
        fill="#ffffff"
        height={height}
        rx={8}
        stroke="var(--chart-axis)"
        width={width}
        x={tooltipX}
        y={tooltipY}
      />
      <text
        fill="var(--chart-profit-line)"
        fontSize={11}
        fontWeight={600}
        x={tooltipX + 12}
        y={tooltipY + 19}
      >
        {activeEventMark.event.label}
        <tspan fill="var(--chart-label)" fontWeight={400}>
          {` · 요청 #${activeEventMark.requestIndex + 1}`}
        </tspan>
      </text>
      <text
        fill="var(--chart-secondary-text)"
        fontSize={11}
        x={tooltipX + 12}
        y={tooltipY + 41}
      >
        {descriptionLines.map((line, index) => (
          <tspan
            dy={index === 0 ? 0 : 18}
            key={`${line}-${index}`}
            x={tooltipX + 12}
          >
            {line}
          </tspan>
        ))}
      </text>
    </g>
  );
}

function EventCrosshair({
  activeEventMark,
  pointCount,
}: {
  activeEventMark: ActiveEventMark | null;
  pointCount: number;
}) {
  const crosshairX =
    activeEventMark === null
      ? PLOT_LEFT
      : xPosition(activeEventMark.requestPosition, pointCount);
  return (
    <line
      data-event-crosshair="true"
      opacity={activeEventMark === null ? 0 : 0.42}
      pointerEvents="none"
      stroke="var(--chart-profit-line)"
      strokeWidth={1}
      x1={crosshairX}
      x2={crosshairX}
      y1={PLOT_TOP}
      y2={EVENT_LANE_Y + 12}
    />
  );
}

function InteractiveLayer({
  activeIndex,
  children,
  pointCount,
  setActiveIndex,
}: {
  activeIndex: number | null;
  children: ReactNode;
  pointCount: number;
  setActiveIndex: (index: number | null) => void;
}) {
  return (
    <>
      {activeIndex === null ? null : (
        <line
          stroke="var(--chart-axis)"
          strokeWidth={1}
          x1={xPosition(activeIndex, pointCount)}
          x2={xPosition(activeIndex, pointCount)}
          y1={PLOT_TOP}
          y2={CHART_HEIGHT - PLOT_BOTTOM}
        />
      )}
      {children}
      <rect
        fill="transparent"
        height={PLOT_HEIGHT}
        onMouseLeave={() => setActiveIndex(null)}
        onMouseMove={(event) =>
          setActiveIndex(nearestPointIndex(event, pointCount))
        }
        width={PLOT_WIDTH}
        x={PLOT_LEFT}
        y={PLOT_TOP}
      />
    </>
  );
}

function focusPoint(
  event: FocusEvent<SVGElement>,
  index: number,
  setActiveIndex: (index: number | null) => void,
): void {
  event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
  setActiveIndex(index);
}

function requestBarWidth(pointCount: number): number {
  const spacing = pointCount === 1 ? PLOT_WIDTH : PLOT_WIDTH / (pointCount - 1);
  return Math.max(2, Math.min(18, spacing * 0.72));
}

function PerRequestNetSavingsChart({
  activeEventMark,
  chartId,
  events,
  onFocusedEventMarkChange,
  onHoveredEventMarkChange,
  requests,
  visibleEventTypes,
}: EventInteractionProps & {
  events: ScenarioRequestEventMap;
  requests: readonly StandaloneReplayRequestLog[];
  visibleEventTypes: ReadonlySet<ScenarioEventType>;
}) {
  const titleId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const values = requests.map((request) => request.netSavedTokens);
  const [minimum, maximum] = profitDomain(values);
  const zeroY = yPosition(0, minimum, maximum);
  const barWidth = requestBarWidth(requests.length);
  const activeRequest = activeIndex === null ? null : requests[activeIndex];
  const activeEvents =
    activeRequest === null
      ? []
      : requestEvents(events, activeRequest.requestIndex);

  return (
    <figure
      className="rounded-2xl border border-zinc-200 bg-white p-4"
      style={CHART_COLOR_PROPERTIES}
    >
      <figcaption className="mb-3">
        <h4 className="text-sm font-semibold text-zinc-950" id={titleId}>
          턴별 이득 본 토큰
        </h4>
        <p className="mt-1 text-xs text-zinc-500">
          각 요청에서 이득 본 토큰이에요. 0선 위는 이득, 아래는 캐시 쓰기 비용이
          더 큰 손해예요.
        </p>
      </figcaption>
      <div className="overflow-x-auto">
        <svg
          aria-labelledby={titleId}
          className="block h-auto min-w-[44rem] w-full"
          role="img"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <ChartGrid
            maximum={maximum}
            minimum={minimum}
            pointCount={requests.length}
            requests={requests}
          />
          <line
            stroke="var(--chart-axis)"
            strokeWidth={1}
            x1={PLOT_LEFT}
            x2={CHART_WIDTH - PLOT_RIGHT}
            y1={zeroY}
            y2={zeroY}
          />
          {requests.map((request, index) => {
            const valueY = yPosition(request.netSavedTokens, minimum, maximum);
            return (
              <rect
                aria-label={`요청 ${index + 1}, 이득 본 토큰 ${formatSignedTooltipNumber(
                  request.netSavedTokens,
                )} 토큰`}
                fill={
                  request.netSavedTokens >= 0
                    ? "var(--chart-profit-positive)"
                    : "var(--chart-profit-negative)"
                }
                height={Math.max(1, Math.abs(zeroY - valueY))}
                key={request.requestIndex}
                onBlur={() => setActiveIndex(null)}
                onFocus={(event) => focusPoint(event, index, setActiveIndex)}
                role="button"
                stroke="transparent"
                strokeWidth={Math.max(0, 24 - barWidth)}
                tabIndex={0}
                width={barWidth}
                x={xPosition(index, requests.length) - barWidth / 2}
                y={Math.min(zeroY, valueY)}
              />
            );
          })}
          <EventCrosshair
            activeEventMark={activeEventMark}
            pointCount={requests.length}
          />
          <EventLane
            activeEventMark={activeEventMark}
            chartId={chartId}
            events={events}
            onFocusedEventMarkChange={onFocusedEventMarkChange}
            onHoveredEventMarkChange={onHoveredEventMarkChange}
            requests={requests}
            visibleEventTypes={visibleEventTypes}
          />
          <InteractiveLayer
            activeIndex={activeIndex}
            pointCount={requests.length}
            setActiveIndex={setActiveIndex}
          >
            {activeEventMark !== null ||
            activeRequest === null ||
            activeIndex === null ? null : (
              <ChartTooltip
                lines={[
                  {
                    label: "이번 요청",
                    value: `${formatSignedTooltipNumber(
                      activeRequest.netSavedTokens,
                    )} 토큰`,
                  },
                  ...eventTooltipLines(activeEvents),
                ]}
                pointX={xPosition(activeIndex, requests.length)}
                title={`#${activeRequest.requestIndex + 1} · ${activeRequest.atMinute.toFixed(
                  1,
                )}분`}
              />
            )}
          </InteractiveLayer>
          {activeEventMark?.chartId === chartId ? (
            <EventTooltip
              activeEventMark={activeEventMark}
              pointCount={requests.length}
            />
          ) : null}
        </svg>
      </div>
    </figure>
  );
}

function CumulativeProfitChart({
  activeEventMark,
  chartId,
  events,
  onFocusedEventMarkChange,
  onHoveredEventMarkChange,
  requests,
  visibleEventTypes,
}: EventInteractionProps & {
  events: ScenarioRequestEventMap;
  requests: readonly StandaloneReplayRequestLog[];
  visibleEventTypes: ReadonlySet<ScenarioEventType>;
}) {
  const titleId = useId();
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  let cumulativeValue = 0;
  const points: ChartPoint[] = requests.map((request) => {
    cumulativeValue += request.netSavedTokens;
    return { request, value: cumulativeValue };
  });
  const values = points.map((point) => point.value);
  const [minimum, maximum] = profitDomain(values);
  const zeroY = yPosition(0, minimum, maximum);
  const positiveStop = ((zeroY - PLOT_TOP) / PLOT_HEIGHT) * 100;
  const activePoint = activeIndex === null ? null : points[activeIndex];
  const activeEvents =
    activePoint === null
      ? []
      : requestEvents(events, activePoint.request.requestIndex);

  return (
    <figure
      className="rounded-2xl border border-zinc-200 bg-white p-4"
      style={CHART_COLOR_PROPERTIES}
    >
      <figcaption className="mb-3">
        <h4 className="text-sm font-semibold text-zinc-950" id={titleId}>
          누적 이득
        </h4>
        <p className="mt-1 text-xs text-zinc-500">
          0선 위는 이득, 아래는 캐시 비용이 절감분보다 큰 손해예요.
        </p>
      </figcaption>
      <div className="overflow-x-auto">
        <svg
          aria-labelledby={titleId}
          className="block h-auto min-w-[44rem] w-full"
          role="img"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <defs>
            <linearGradient
              gradientUnits="userSpaceOnUse"
              id={gradientId}
              x1={0}
              x2={0}
              y1={PLOT_TOP}
              y2={CHART_HEIGHT - PLOT_BOTTOM}
            >
              <stop
                offset={`${positiveStop}%`}
                stopColor="var(--chart-profit-positive)"
                stopOpacity={0.14}
              />
              <stop
                offset={`${positiveStop}%`}
                stopColor="var(--chart-profit-negative)"
                stopOpacity={0.14}
              />
            </linearGradient>
          </defs>
          <ChartGrid
            maximum={maximum}
            minimum={minimum}
            pointCount={points.length}
            requests={requests}
          />
          <line
            stroke="var(--chart-axis)"
            strokeWidth={1}
            x1={PLOT_LEFT}
            x2={CHART_WIDTH - PLOT_RIGHT}
            y1={zeroY}
            y2={zeroY}
          />
          <path
            d={areaPath(values, minimum, maximum)}
            fill={`url(#${gradientId})`}
          />
          <polyline
            fill="none"
            points={linePoints(values, minimum, maximum)}
            stroke="var(--chart-profit-line)"
            strokeLinejoin="round"
            strokeWidth={2}
          />
          {points.map((point, index) => (
            <circle
              aria-label={`요청 ${index + 1}, 누적 이득 ${formatSignedTooltipNumber(
                point.value,
              )} 토큰`}
              cx={xPosition(index, points.length)}
              cy={yPosition(point.value, minimum, maximum)}
              fill="var(--chart-profit-line)"
              key={point.request.requestIndex}
              onBlur={() => setActiveIndex(null)}
              onFocus={(event) => focusPoint(event, index, setActiveIndex)}
              r={4}
              role="button"
              stroke="transparent"
              strokeWidth={16}
              tabIndex={0}
            />
          ))}
          <EventCrosshair
            activeEventMark={activeEventMark}
            pointCount={points.length}
          />
          <EventLane
            activeEventMark={activeEventMark}
            chartId={chartId}
            events={events}
            onFocusedEventMarkChange={onFocusedEventMarkChange}
            onHoveredEventMarkChange={onHoveredEventMarkChange}
            requests={requests}
            visibleEventTypes={visibleEventTypes}
          />
          <InteractiveLayer
            activeIndex={activeIndex}
            pointCount={points.length}
            setActiveIndex={setActiveIndex}
          >
            {activeEventMark !== null ||
            activePoint === null ||
            activeIndex === null ? null : (
              <ChartTooltip
                lines={[
                  {
                    label: "누적",
                    value: `${formatSignedTooltipNumber(
                      activePoint.value,
                    )} 토큰`,
                  },
                  {
                    label: "이번 요청",
                    value: `${formatSignedTooltipNumber(
                      activePoint.request.netSavedTokens,
                    )} 토큰`,
                  },
                  ...eventTooltipLines(activeEvents),
                ]}
                pointX={xPosition(activeIndex, points.length)}
                title={`#${activePoint.request.requestIndex + 1} · ${activePoint.request.atMinute.toFixed(
                  1,
                )}분`}
              />
            )}
          </InteractiveLayer>
          {activeEventMark?.chartId === chartId ? (
            <EventTooltip
              activeEventMark={activeEventMark}
              pointCount={points.length}
            />
          ) : null}
        </svg>
      </div>
    </figure>
  );
}

function ReadWriteChart({
  activeEventMark,
  chartId,
  events,
  onFocusedEventMarkChange,
  onHoveredEventMarkChange,
  requests,
  visibleEventTypes,
}: EventInteractionProps & {
  events: ScenarioRequestEventMap;
  requests: readonly StandaloneReplayRequestLog[];
  visibleEventTypes: ReadonlySet<ScenarioEventType>;
}) {
  const titleId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const readValues = requests.map((request) => request.readTokens);
  const writeValues = requests.map((request) => request.writeTokens);
  const [minimum, maximum] = tokenDomain([...readValues, ...writeValues]);
  const activeRequest = activeIndex === null ? null : requests[activeIndex];
  const activeEvents =
    activeRequest === null
      ? []
      : requestEvents(events, activeRequest.requestIndex);

  return (
    <figure
      className="rounded-2xl border border-zinc-200 bg-white p-4"
      style={CHART_COLOR_PROPERTIES}
    >
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="text-sm font-semibold text-zinc-950" id={titleId}>
            요청별 캐시 읽기 / 캐시 쓰기
          </h4>
          <p className="mt-1 text-xs text-zinc-500">
            두 계열 모두 토큰 단위라 하나의 y축을 공유해요.
          </p>
        </div>
        <div
          aria-label="차트 범례"
          className="flex items-center gap-4 text-xs text-zinc-700"
        >
          <span className="inline-flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: "var(--chart-read)" }}
            />
            캐시 읽기
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              className="h-2.5 w-2.5"
              style={{ backgroundColor: "var(--chart-write)" }}
            />
            캐시 쓰기
          </span>
        </div>
      </figcaption>
      <div className="overflow-x-auto">
        <svg
          aria-labelledby={titleId}
          className="block h-auto min-w-[44rem] w-full"
          role="img"
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        >
          <ChartGrid
            maximum={maximum}
            minimum={minimum}
            pointCount={requests.length}
            requests={requests}
          />
          <polyline
            fill="none"
            points={linePoints(readValues, minimum, maximum)}
            stroke="var(--chart-read)"
            strokeLinejoin="round"
            strokeWidth={2}
          />
          <polyline
            fill="none"
            points={linePoints(writeValues, minimum, maximum)}
            stroke="var(--chart-write)"
            strokeLinejoin="round"
            strokeWidth={2}
          />
          {requests.map((request, index) => (
            <g key={request.requestIndex}>
              <circle
                aria-label={`요청 ${index + 1}, 캐시 읽기 ${formatTooltipNumber(
                  request.readTokens,
                )} 토큰`}
                cx={xPosition(index, requests.length)}
                cy={yPosition(request.readTokens, minimum, maximum)}
                fill="var(--chart-read)"
                onBlur={() => setActiveIndex(null)}
                onFocus={(event) => focusPoint(event, index, setActiveIndex)}
                r={4}
                role="button"
                stroke="transparent"
                strokeWidth={16}
                tabIndex={0}
              />
              <rect
                aria-label={`요청 ${index + 1}, 캐시 쓰기 ${formatTooltipNumber(
                  request.writeTokens,
                )} 토큰`}
                fill="var(--chart-write)"
                height={8}
                onBlur={() => setActiveIndex(null)}
                onFocus={(event) => focusPoint(event, index, setActiveIndex)}
                role="button"
                stroke="transparent"
                strokeWidth={16}
                tabIndex={0}
                width={8}
                x={xPosition(index, requests.length) - 4}
                y={yPosition(request.writeTokens, minimum, maximum) - 4}
              />
            </g>
          ))}
          <EventCrosshair
            activeEventMark={activeEventMark}
            pointCount={requests.length}
          />
          <EventLane
            activeEventMark={activeEventMark}
            chartId={chartId}
            events={events}
            onFocusedEventMarkChange={onFocusedEventMarkChange}
            onHoveredEventMarkChange={onHoveredEventMarkChange}
            requests={requests}
            visibleEventTypes={visibleEventTypes}
          />
          <InteractiveLayer
            activeIndex={activeIndex}
            pointCount={requests.length}
            setActiveIndex={setActiveIndex}
          >
            {activeEventMark !== null ||
            activeRequest === null ||
            activeIndex === null ? null : (
              <ChartTooltip
                lines={[
                  {
                    label: "캐시 읽기",
                    mark: (
                      <circle cx={4} cy={0} fill="var(--chart-read)" r={4} />
                    ),
                    value: `${formatTooltipNumber(
                      activeRequest.readTokens,
                    )} 토큰`,
                  },
                  {
                    label: "캐시 쓰기",
                    mark: (
                      <rect
                        fill="var(--chart-write)"
                        height={8}
                        width={8}
                        x={0}
                        y={-4}
                      />
                    ),
                    value: `${formatTooltipNumber(
                      activeRequest.writeTokens,
                    )} 토큰`,
                  },
                  ...eventTooltipLines(activeEvents),
                ]}
                pointX={xPosition(activeIndex, requests.length)}
                title={`#${activeRequest.requestIndex + 1} · ${activeRequest.atMinute.toFixed(
                  1,
                )}분`}
              />
            )}
          </InteractiveLayer>
          {activeEventMark?.chartId === chartId ? (
            <EventTooltip
              activeEventMark={activeEventMark}
              pointCount={requests.length}
            />
          ) : null}
        </svg>
      </div>
    </figure>
  );
}

export function RequestCharts({
  events,
  requests,
}: {
  events: ScenarioRequestEventMap;
  requests: readonly StandaloneReplayRequestLog[];
}) {
  const [visibleEventTypes, setVisibleEventTypes] = useState(
    () =>
      new Set<ScenarioEventType>(
        EVENT_FILTER_DEFINITIONS.filter(
          (definition) => definition.cacheImpact === "loss",
        ).map((definition) => definition.type),
      ),
  );
  const [hoveredEventMark, setHoveredEventMark] =
    useState<ActiveEventMark | null>(null);
  const [focusedEventMark, setFocusedEventMark] =
    useState<ActiveEventMark | null>(null);
  const candidateEventMark = focusedEventMark ?? hoveredEventMark;
  const candidateRequest =
    candidateEventMark === null
      ? undefined
      : requests[candidateEventMark.requestPosition];
  const currentCandidateEvent =
    candidateEventMark === null || candidateRequest === undefined
      ? undefined
      : requestEvents(events, candidateRequest.requestIndex).filter((event) =>
          visibleEventTypes.has(event.type),
        )[candidateEventMark.eventIndex];
  const activeEventMark =
    candidateEventMark !== null &&
    candidateRequest !== undefined &&
    currentCandidateEvent !== undefined &&
    candidateRequest.requestIndex === candidateEventMark.requestIndex &&
    currentCandidateEvent.type === candidateEventMark.event.type &&
    currentCandidateEvent.label === candidateEventMark.event.label
      ? candidateEventMark
      : null;
  if (requests.length === 0) {
    return null;
  }

  const changeHoveredEventMark = (mark: ActiveEventMark | null): void => {
    setHoveredEventMark((currentMark) =>
      matchingActiveEventMarks(currentMark, mark) ? currentMark : mark,
    );
  };

  const changeFocusedEventMark = (mark: ActiveEventMark | null): void => {
    setFocusedEventMark((currentMark) =>
      matchingActiveEventMarks(currentMark, mark) ? currentMark : mark,
    );
  };

  const toggleEventType = (type: ScenarioEventType): void => {
    changeHoveredEventMark(null);
    changeFocusedEventMark(null);
    setVisibleEventTypes((currentTypes) => {
      const nextTypes = new Set(currentTypes);
      if (nextTypes.has(type)) {
        nextTypes.delete(type);
      } else {
        nextTypes.add(type);
      }
      return nextTypes;
    });
  };

  return (
    <div className="grid gap-3" style={CHART_COLOR_PROPERTIES}>
      <EventFilterLine
        onToggle={toggleEventType}
        visibleEventTypes={visibleEventTypes}
      />
      <PerRequestNetSavingsChart
        activeEventMark={activeEventMark}
        chartId="per-request-savings"
        events={events}
        onFocusedEventMarkChange={changeFocusedEventMark}
        onHoveredEventMarkChange={changeHoveredEventMark}
        requests={requests}
        visibleEventTypes={visibleEventTypes}
      />
      <CumulativeProfitChart
        activeEventMark={activeEventMark}
        chartId="cumulative-profit"
        events={events}
        onFocusedEventMarkChange={changeFocusedEventMark}
        onHoveredEventMarkChange={changeHoveredEventMark}
        requests={requests}
        visibleEventTypes={visibleEventTypes}
      />
      <ReadWriteChart
        activeEventMark={activeEventMark}
        chartId="read-write"
        events={events}
        onFocusedEventMarkChange={changeFocusedEventMark}
        onHoveredEventMarkChange={changeHoveredEventMark}
        requests={requests}
        visibleEventTypes={visibleEventTypes}
      />
    </div>
  );
}
