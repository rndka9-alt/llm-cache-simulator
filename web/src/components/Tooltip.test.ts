import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Tooltip } from "./Tooltip";

describe("tooltip", () => {
  it("호버와 키보드 포커스에 같은 설명을 안전한 텍스트로 연결한다", () => {
    const markup = renderToStaticMarkup(
      createElement(Tooltip, {
        children: (tooltipId: string) =>
          createElement(
            "button",
            { "aria-describedby": tooltipId, type: "button" },
            "지표",
          ),
        content: "<script>설명</script>",
      }),
    );

    expect(markup).toContain("group-hover/tooltip:visible");
    expect(markup).toContain("group-focus-within/tooltip:visible");
    expect(markup).toContain('role="tooltip"');
    expect(markup).toContain("&lt;script&gt;설명&lt;/script&gt;");
    expect(markup).not.toContain("<script>설명</script>");
  });
});
