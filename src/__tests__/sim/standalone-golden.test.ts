import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { runStandaloneSimulation } from "../../sim-runner";

async function readJson(fileUrl: URL): Promise<unknown> {
  return JSON.parse(await readFile(fileUrl, "utf8"));
}

describe("standalone golden report", () => {
  it("분리 전 basic scenario와 같은 보고서를 만든다", async () => {
    const input = await readJson(
      new URL("../../../examples/sim/basic.json", import.meta.url),
    );
    const expectedReport = await readJson(
      new URL("./fixtures/basic-report.json", import.meta.url),
    );

    await expect(runStandaloneSimulation(input)).resolves.toEqual(
      expectedReport,
    );
  });
});
