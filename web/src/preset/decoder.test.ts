import { describe, expect, it } from "vitest";
import { decodeRisup, encodeRisup, encodeRpackBytes } from "./decoder";

const SYNTHETIC_PRESET = {
  formatversion: 5,
  promptTemplate: [],
  promptSettings: { sendChatAsSystem: false },
};

function wrapAsRisum(payload: Uint8Array): Uint8Array {
  const encodedPayload = encodeRpackBytes(payload);
  const wrapped = new Uint8Array(encodedPayload.length + 7);
  wrapped[0] = 111;
  wrapped[1] = 0;
  wrapped[2] = encodedPayload.length & 0xff;
  wrapped[3] = (encodedPayload.length >>> 8) & 0xff;
  wrapped[4] = (encodedPayload.length >>> 16) & 0xff;
  wrapped[5] = (encodedPayload.length >>> 24) & 0xff;
  wrapped.set(encodedPayload, 6);
  wrapped[wrapped.length - 1] = 0;
  return wrapped;
}

describe("browser risup decoder", () => {
  it("RPack 치환이 적용된 .risup 합성 바이트를 라운드트립한다", async () => {
    const encoded = await encodeRisup(SYNTHETIC_PRESET, true);

    await expect(decodeRisup(encoded, true)).resolves.toEqual(SYNTHETIC_PRESET);
  });

  it("치환 없는 .risupreset 합성 바이트를 라운드트립한다", async () => {
    const encoded = await encodeRisup(SYNTHETIC_PRESET, false);

    await expect(decodeRisup(encoded, false)).resolves.toEqual(
      SYNTHETIC_PRESET,
    );
  });

  it("과거 risum 래퍼 후보도 순차 fallback으로 해석한다", async () => {
    const packedPreset = await encodeRisup(SYNTHETIC_PRESET, false);
    const wrappedPreset = wrapAsRisum(packedPreset);

    await expect(decodeRisup(wrappedPreset, false)).resolves.toEqual(
      SYNTHETIC_PRESET,
    );
  });
});
