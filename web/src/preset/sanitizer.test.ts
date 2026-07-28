import { describe, expect, it } from "vitest";
import { sanitizePreset, sanitizedPresetLayoutSchema } from "./sanitizer";

function macro(name: string): string {
  return ["{{", name, "}}"].join("");
}

describe("preset layout sanitizer", () => {
  it("template 본문을 길이와 CBS 개수만 남긴다", () => {
    const text = `${macro("random")}${macro("getvar::counter")}`;
    const layout = sanitizePreset(
      {
        promptSettings: {
          postEndInnerFormat: "x".repeat(12),
          sendChatAsSystem: true,
        },
        promptTemplate: [
          {
            name: "x".repeat(11),
            role: "system",
            text,
            type: "plain",
            type2: "main",
          },
          {
            rangeEnd: "end",
            rangeStart: -8,
            type: "chat",
          },
        ],
      },
      "synthetic.risup",
    );

    expect(layout.format).toBe("template");
    if (layout.format !== "template") {
      throw new Error("Expected a template layout.");
    }
    expect(layout.cards[0]).toEqual({
      role: "system",
      text: {
        cbsCount: 2,
        len: text.length,
        stateReadCbsCount: 1,
        volatileCbsCount: 1,
      },
      type: "plain",
      type2: "main",
    });
    expect(Object.keys(layout.cards[0])).not.toContain("name");
    expect(layout.signature).toBe("plain~ > chat[-8..end]");
    expect(layout.promptSettings?.postEndInnerFormatLen).toBe(12);
    expect(sanitizedPresetLayoutSchema.parse(layout)).toEqual(layout);
  });

  it("promptTemplate 이전 프리셋의 숫자 요약 형식을 유지한다", () => {
    const mainPrompt = "x".repeat(41);
    const layout = sanitizePreset(
      {
        formatingOrder: ["main", "chats", "jailbreak"],
        globalNote: "",
        jailbreak: "y".repeat(9),
        mainPrompt,
      },
      "legacy.risupreset",
    );

    expect(layout).toEqual({
      file: "legacy.risupreset",
      format: "legacy",
      formatingOrder: ["main", "chats", "jailbreak"],
      jailbreak: {
        cbsCount: 0,
        len: 9,
        stateReadCbsCount: 0,
        volatileCbsCount: 0,
      },
      mainPrompt: {
        cbsCount: 0,
        len: mainPrompt.length,
        stateReadCbsCount: 0,
        volatileCbsCount: 0,
      },
    });
  });
});
