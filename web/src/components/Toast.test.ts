import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Toast } from "./Toast";

describe("toast", () => {
  it("스크린리더 live region과 수동 닫기 버튼을 제공한다", () => {
    const markup = renderToStaticMarkup(
      createElement(Toast, {
        message: "자동 breakpoint가 일시정지되었습니다",
        onDismiss: () => undefined,
      }),
    );

    expect(markup).toContain('role="status"');
    expect(markup).toContain('aria-live="polite"');
    expect(markup).toContain("자동 breakpoint가 일시정지되었습니다");
    expect(markup).toContain('aria-label="알림 닫기"');
  });
});
