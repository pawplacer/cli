import { readFileSync } from "node:fs";

import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  target: "node22",
  dts: false,
  clean: true,
  sourcemap: false,
  minify: false,
  splitting: false,
  define: { __CLI_VERSION__: JSON.stringify(version) },
  banner: {
    js: "#!/usr/bin/env node",
  },
});
