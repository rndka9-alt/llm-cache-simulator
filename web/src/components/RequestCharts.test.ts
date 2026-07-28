import type { StandaloneReplayRequestLog } from "@simulator";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type {
  ScenarioEvent,
  ScenarioEventType,
  ScenarioRequestEventMap,
} from "../scenario";
import { EventLane, RequestCharts } from "./RequestCharts";

const REQUESTS: readonly StandaloneReplayRequestLog[] = [
  {
    anchorIndexes: [0],
    atMinute: 0,
    elapsedMinutes: 0,
    inputTokens: 2_000,
    markerPrefixTokens: [1_500],
    netSavedTokens: -375,
    policyMarkerCount: 1,
    readTokens: 0,
    requestIndex: 0,
    wireMarkerCount: 1,
    writeTokens: 1_500,
  },
  {
    anchorIndexes: [0],
    atMinute: 35,
    elapsedMinutes: 35,
    inputTokens: 2_400,
    markerPrefixTokens: [1_500],
    netSavedTokens: 1_350,
    policyMarkerCount: 1,
    readTokens: 1_500,
    requestIndex: 1,
    wireMarkerCount: 1,
    writeTokens: 0,
  },
];

const EVENTS: ScenarioRequestEventMap = {
  0: [
    {
      cacheImpact: "loss",
      label: "컨텍스트 트림",
      type: "trim",
    },
  ],
  1: [
    {
      cacheImpact: "neutral",
      label: "리롤",
      type: "reroll",
    },
  ],
};

const ACTIVE_EVENT = {
  cacheImpact: "loss",
  label: "첫 트림",
  type: "trim",
} satisfies ScenarioEvent;

const EMPHASIS_EVENTS: ScenarioRequestEventMap = {
  0: [ACTIVE_EVENT],
  1: [
    {
      cacheImpact: "loss",
      label: "다음 트림",
      type: "trim",
    },
    {
      cacheImpact: "neutral",
      label: "다음 리롤",
      type: "reroll",
    },
  ],
};

describe("request charts", () => {
  it("턴별 이득·누적·캐시 읽기쓰기 SVG와 TTL 표식을 각각 렌더한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(markup.match(/role="img"/g)).toHaveLength(3);
    expect(markup).toContain("턴별 이득 본 토큰");
    expect(markup).toContain("이득 본 토큰 -375 토큰");
    expect(markup).toContain("이득 본 토큰 +1,350 토큰");
    expect(markup).toContain("누적 이득");
    expect(markup).toContain("누적 이득 +975 토큰");
    expect(markup).not.toContain("누적 순이익");
    expect(markup).toContain("요청별 캐시 읽기 / 캐시 쓰기");
    expect(markup).toContain("두 계열 모두 토큰 단위라 하나의 y축을 공유해요.");
    expect(markup.match(/>TTL</g)).toHaveLength(3);
    expect(markup).not.toContain("stroke-dasharray");
  });

  it("필터는 하나만 두고 기본 손실 이벤트를 세 차트 레인에 함께 표시한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(markup.match(/세 차트 공통 이벤트 필터/g)).toHaveLength(1);
    expect(markup.match(/data-event-lane-type="trim"/g)).toHaveLength(3);
    expect(markup).not.toContain('data-event-lane-type="reroll"');
    expect(markup).toContain("방 전환·복귀");
  });

  it("종류 설명은 필터에 한 번만 두고 마크에는 요청 위치와 키보드 포커스를 제공한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(
      markup.match(/대화가 길어져서 오래된 앞부분이 잘렸어요/g),
    ).toHaveLength(1);
    expect(markup).toContain("컨텍스트 트림, 요청 #1");
    expect(markup).not.toMatch(/프리픽스|엔트리|exact|frontier/);
    expect(
      markup.match(/data-event-lane-type="trim"[^>]*tabindex="0"/g),
    ).toHaveLength(3);
    expect(markup.match(/data-event-hit-area="true"/g)).toHaveLength(3);
    expect(markup.match(/data-event-hit-area="true"[^>]*r="17"/g)).toHaveLength(
      3,
    );
  });

  it("이벤트 crosshair를 세 차트에 공유하고 기존 잉크 색을 사용한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(markup.match(/data-event-crosshair="true"/g)).toHaveLength(3);
    expect(
      markup.match(
        /data-event-crosshair="true"[^>]*stroke="var\(--chart-profit-line\)"/g,
      ),
    ).toHaveLength(3);
  });

  it("활성·같은 종류·다른 종류 마크를 세 단계로 강조한다", () => {
    const markup = renderToStaticMarkup(
      createElement(EventLane, {
        activeEventMark: {
          chartId: "cumulative-profit",
          event: ACTIVE_EVENT,
          eventIndex: 0,
          requestIndex: 0,
          requestPosition: 0,
        },
        chartId: "cumulative-profit",
        events: EMPHASIS_EVENTS,
        highlightedEventType: null,
        onFocusedEventMarkChange: () => undefined,
        onHoveredEventMarkChange: () => undefined,
        requests: REQUESTS,
        visibleEventTypes: new Set<ScenarioEventType>(["reroll", "trim"]),
      }),
    );

    expect(markup).toMatch(/data-event-emphasis="active"[^>]*opacity="1"/);
    expect(markup).toMatch(/data-event-emphasis="related"[^>]*opacity="0.58"/);
    expect(markup).toMatch(/data-event-emphasis="muted"[^>]*opacity="0.18"/);
    expect(markup).toContain('transform="scale(1.45)"');
    expect(markup).toContain(
      'data-event-ring="ink" fill="none" r="10" stroke="var(--chart-profit-line)"',
    );
    expect(markup).toContain(
      'data-event-ring="surface" fill="none" r="8.25" stroke="#ffffff"',
    );
  });

  it("필터 종류 강조는 링 없이 확대하고 다른 종류를 약하게만 흐린다", () => {
    const markup = renderToStaticMarkup(
      createElement(EventLane, {
        activeEventMark: null,
        chartId: "cumulative-profit",
        events: EMPHASIS_EVENTS,
        highlightedEventType: "trim",
        onFocusedEventMarkChange: () => undefined,
        onHoveredEventMarkChange: () => undefined,
        requests: REQUESTS,
        visibleEventTypes: new Set<ScenarioEventType>(["reroll", "trim"]),
      }),
    );

    expect(markup).toMatch(/data-event-emphasis="group"[^>]*opacity="1"/);
    expect(markup).toMatch(
      /data-event-emphasis="group-muted"[^>]*opacity="0.48"/,
    );
    expect(markup).toContain('transform="scale(1.24)"');
    expect(markup).not.toContain("data-event-ring");
  });

  it("검증된 역할별 색을 custom property로 한 곳에서 공급한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(markup).toContain("--chart-read:#2a78d6");
    expect(markup).toContain("--chart-write:#eb6834");
    expect(markup).toContain("--chart-profit-negative:#e34948");
    expect(markup).toContain("--chart-grid:#e1e0d9");
    expect(markup).toContain("--chart-event-loss:#4a3aa7");
    expect(markup).toContain("--chart-event-neutral:#898781");
  });
});
