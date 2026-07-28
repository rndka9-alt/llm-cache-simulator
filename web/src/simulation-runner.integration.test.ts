import { describe, expect, it } from "vitest";
import type { SanitizedPresetLayout } from "./preset";
import { runSimulationVariants } from "./simulation-runner";

const LAYOUT: SanitizedPresetLayout = {
  cardCount: 2,
  cards: [
    {
      role: "system",
      text: {
        cbsCount: 0,
        len: 8_000,
        stateReadCbsCount: 0,
        volatileCbsCount: 0,
      },
      type: "plain",
    },
    {
      rangeEnd: "end",
      rangeStart: 0,
      type: "chat",
    },
  ],
  file: "synthetic.risup",
  format: "template",
  signature: "synthetic",
};

function singleCardLayout(
  len: number,
  volatileCbsCount: number,
): SanitizedPresetLayout {
  return {
    cardCount: 1,
    cards: [
      {
        role: "system",
        text: {
          cbsCount: volatileCbsCount,
          len,
          stateReadCbsCount: 0,
          volatileCbsCount,
        },
        type: "plain",
      },
    ],
    file: "synthetic.risup",
    format: "template",
    signature: "synthetic",
  };
}

describe("simulation runner static breakpoint integration", () => {
  it("simulate 결과를 기존 웹 report로 매핑하고 배치 진단을 만든다", async () => {
    const variants = await runSimulationVariants(
      LAYOUT,
      [{ cardIndex: 0, depth: 1, id: "breakpoint-0" }],
      () => undefined,
    );
    const variant = variants[0];

    expect(variant.report.results.length).toBeGreaterThan(0);
    expect(
      variant.report.results.every(
        (result) => result.policyName === "static-breakpoints",
      ),
    ).toBe(true);
    expect(variant.diagnostics["default-mixed"]).toEqual([
      expect.objectContaining({
        cardIndex: 0,
        id: "breakpoint-0",
      }),
    ]);
    expect(variant.diagnostics["default-mixed"][0].status).toBe("effective");
  });

  it("1,024토큰 미만 지점도 정책에서 제거하지 않고 no-write로 진단한다", async () => {
    const variants = await runSimulationVariants(
      singleCardLayout(40, 0),
      [{ cardIndex: 0, depth: 1, id: "breakpoint-0" }],
      () => undefined,
    );
    const diagnostic = variants[0].diagnostics["default-mixed"][0];

    expect(diagnostic.status).toBe("no-write");
    expect(diagnostic.belowMinimumRequestCount).toBeGreaterThan(0);
  });

  it("요청마다 내용이 바뀌어 다시 읽지 못한 지점을 no-reuse로 구분한다", async () => {
    const variants = await runSimulationVariants(
      singleCardLayout(8_000, 1),
      [{ cardIndex: 0, depth: 1, id: "breakpoint-0" }],
      () => undefined,
    );

    expect(variants[0].diagnostics["default-mixed"][0].status).toBe("no-reuse");
  });

  it("assistant 카드 뒤 배치는 앞쪽 표시 가능한 메시지로 조정했다고 진단한다", async () => {
    const assistantLayout: SanitizedPresetLayout = {
      cardCount: 2,
      cards: [
        {
          role: "system",
          text: {
            cbsCount: 0,
            len: 8_000,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "plain",
        },
        {
          role: "bot",
          text: {
            cbsCount: 0,
            len: 40,
            stateReadCbsCount: 0,
            volatileCbsCount: 0,
          },
          type: "plain",
        },
      ],
      file: "synthetic.risup",
      format: "template",
      signature: "synthetic",
    };
    const variants = await runSimulationVariants(
      assistantLayout,
      [{ cardIndex: 1, depth: 1, id: "breakpoint-1" }],
      () => undefined,
    );

    expect(
      variants[0].diagnostics["default-mixed"][0].assistantFallbackCount,
    ).toBeGreaterThan(0);
  });

  it("상한을 넘긴 지정은 적용하지 않고 ignored로 진단한다", async () => {
    const placements = Array.from({ length: 5 }, (_, placementIndex) => ({
      cardIndex: 0,
      depth: 1,
      id: `breakpoint-${placementIndex}`,
    }));
    const variants = await runSimulationVariants(
      singleCardLayout(8_000, 0),
      placements,
      () => undefined,
    );

    expect(
      variants[0].diagnostics["default-mixed"].map(
        (diagnostic) => diagnostic.status,
      ),
    ).toEqual(["effective", "effective", "effective", "effective", "ignored"]);
  });
});
