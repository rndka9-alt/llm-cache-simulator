import { describe, expect, it } from "vitest";
import { calculateTooltipPosition } from "./tooltip-position";

describe("tooltip position", () => {
  it("왼쪽과 오른쪽에서 뷰포트 여백 안으로 양방향 클램프한다", () => {
    const leftEdge = calculateTooltipPosition({
      anchor: { bottom: 120, left: 4, right: 20, top: 100 },
      preferredPlacement: "bottom",
      tooltip: { height: 60, width: 200 },
      viewport: { height: 500, width: 320 },
    });
    const rightEdge = calculateTooltipPosition({
      anchor: { bottom: 120, left: 300, right: 316, top: 100 },
      preferredPlacement: "bottom",
      tooltip: { height: 60, width: 200 },
      viewport: { height: 500, width: 320 },
    });

    expect(leftEdge.left).toBe(32);
    expect(rightEdge.left).toBe(88);
  });

  it("아래 공간이 부족하면 위로 뒤집고 위쪽 여백을 지킨다", () => {
    const position = calculateTooltipPosition({
      anchor: { bottom: 280, left: 140, right: 180, top: 260 },
      preferredPlacement: "bottom",
      tooltip: { height: 80, width: 200 },
      viewport: { height: 320, width: 320 },
    });

    expect(position).toEqual({
      left: 60,
      placement: "top",
      top: 172,
    });
  });

  it("위쪽 기본 배치도 공간이 없으면 아래로 뒤집는다", () => {
    const position = calculateTooltipPosition({
      anchor: { bottom: 40, left: 140, right: 180, top: 20 },
      preferredPlacement: "top",
      tooltip: { height: 80, width: 200 },
      viewport: { height: 320, width: 320 },
    });

    expect(position.placement).toBe("bottom");
    expect(position.top).toBe(48);
  });
});
