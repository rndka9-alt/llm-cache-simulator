import { rm } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { force: true, recursive: true });

const sharedOptions = {
  bundle: true,
  format: "esm",
  packages: "external",
  platform: "node",
  sourcemap: true,
  target: "node20",
};

await Promise.all([
  build({
    ...sharedOptions,
    entryPoints: ["src/index.ts"],
    outfile: "dist/index.js",
  }),
  build({
    ...sharedOptions,
    banner: { js: "#!/usr/bin/env node" },
    entryPoints: ["src/sim-runner/cli.ts"],
    outfile: "dist/cli.mjs",
  }),
]);
