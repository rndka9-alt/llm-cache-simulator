import type { StandaloneReplayRequestLog } from "@simulator";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ScenarioRequestEventMap } from "../scenario";
import { RequestCharts } from "./RequestCharts";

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

describe("request charts", () => {
  it("턴별 순절감·누적·읽기쓰기 SVG와 TTL 표식을 각각 렌더한다", () => {
    const markup = renderToStaticMarkup(
      createElement(RequestCharts, { events: EVENTS, requests: REQUESTS }),
    );

    expect(markup.match(/role="img"/g)).toHaveLength(3);
    expect(markup).toContain("턴별 순절감");
    expect(markup).toContain("순절감 -375 토큰");
    expect(markup).toContain("순절감 +1,350 토큰");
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
