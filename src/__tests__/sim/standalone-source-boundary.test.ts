import { build } from "esbuild";
import { describe, expect, it } from "vitest";

describe("standalone source boundary", () => {
  it("CLI bundle이 simulator와 runner 소스 경계 안에서만 구성된다", async () => {
    const result = await build({
      bundle: true,
      entryPoints: ["src/sim-runner/cli.ts"],
      format: "esm",
      metafile: true,
      packages: "external",
      platform: "node",
      target: "node20",
      write: false,
    });
    const projectSourceInputs = Object.keys(result.metafile.inputs).filter(
      (inputPath) => inputPath.startsWith("src/"),
    );

    expect(projectSourceInputs.length).toBeGreaterThan(0);
    expect(
      projectSourceInputs.every(
        (inputPath) =>
          inputPath.startsWith("src/sim/") ||
          inputPath.startsWith("src/sim-runner/"),
      ),
    ).toBe(true);
  });
});
