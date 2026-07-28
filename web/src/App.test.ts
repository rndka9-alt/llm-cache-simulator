import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SanitizedPresetLayout } from "./preset";
import { PresetLayoutDetails } from "./App";

const LAYOUT: SanitizedPresetLayout = {
  cardCount: 3,
  cards: [
    {
      text: {
        cbsCount: 2,
        len: 1_000,
        stateReadCbsCount: 1,
        volatileCbsCount: 1,
      },
      type: "plain",
    },
    {
      rangeEnd: "end",
      rangeStart: 0,
      type: "chat",
    },
    {
      depth: 0,
      role: "all",
      type: "cache",
    },
  ],
  file: "synthetic.risup",
  format: "template",
  signature: "plain > chat[0..end] > cache",
};

const SINGLE_ROW_LAYOUT: SanitizedPresetLayout = {
  cardCount: 1,
  cards: [
    {
      depth: 0,
      role: "all",
      type: "cache",
    },
  ],
  file: "synthetic-single.risup",
  format: "template",
  signature: "cache",
};

describe("preset layout details", () => {
  it("서명 문법 대신 역할 설명이 있는 열 우선 카드 목록을 렌더한다", () => {
    const markup = renderToStaticMarkup(
      createElement(PresetLayoutDetails, {
        disabled: false,
        layout: LAYOUT,
        onAddBreakpoint: () => undefined,
        onChangeBreakpointDepth: () => undefined,
        onLimitReached: () => undefined,
        onRemoveBreakpoint: () => undefined,
        placements: [],
      }),
    );

    expect(markup).toContain("01 · 프리셋 구성");
    expect(markup).toContain("일반 지침");
    expect(markup).toContain("전체 대화");
    expect(markup).toContain("캐시 지점");
    expect(markup).toContain("요청마다 바뀌는 CBS 1개");
    expect(markup).toContain("상태를 읽는 CBS 1개");
    expect(markup).toContain("1,000자 · 예상 250토큰");
    expect(markup).toContain("sm:columns-2");
    expect(markup).toContain("sm:gap-px");
    expect(markup).toContain("break-inside-avoid");
    expect(markup).not.toContain("sm:grid-cols-2");
    expect(markup).not.toContain(LAYOUT.signature);
    expect(markup).not.toMatch(
      /Sanitized layout|레거시|카드 타입|근사 토큰|변동 신호/,
    );
  });

  it("항목이 하나뿐이면 넓은 화면에서도 한 열을 유지한다", () => {
    const markup = renderToStaticMarkup(
      createElement(PresetLayoutDetails, {
        disabled: false,
        layout: SINGLE_ROW_LAYOUT,
        onAddBreakpoint: () => undefined,
        onChangeBreakpointDepth: () => undefined,
        onLimitReached: () => undefined,
        onRemoveBreakpoint: () => undefined,
        placements: [],
      }),
    );

    expect(markup).not.toContain("sm:columns-2");
  });

  it("놓인 브레이크포인트를 별도 블록으로 표시하고 대화 위치에 depth를 제공한다", () => {
    const markup = renderToStaticMarkup(
      createElement(PresetLayoutDetails, {
        disabled: false,
        layout: LAYOUT,
        onAddBreakpoint: () => undefined,
        onChangeBreakpointDepth: () => undefined,
        onLimitReached: () => undefined,
        onRemoveBreakpoint: () => undefined,
        placements: [
          {
            cardIndex: 1,
            depth: 2,
            id: "breakpoint-1",
          },
        ],
      }),
    );

    expect(markup).toContain("브레이크포인트 1");
    expect(markup).toContain("2번째 카드 뒤");
    expect(markup).toContain(">depth<");
    expect(markup).toContain('value="2"');
    expect(markup).toContain(">제거<");
  });
});
