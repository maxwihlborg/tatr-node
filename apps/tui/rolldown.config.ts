import { defineConfig } from "rolldown";

import pkg from "./package.json" with { type: "json" };

export default defineConfig({
  input: "./src/index.ts",
  platform: "node",
  transform: {
    define: {
      __VERSION__: JSON.stringify(pkg.version),
    },
  },
  // OpenTUI loads a native library relative to its own package, so it must
  // stay in node_modules rather than be bundled.
  external: [/^@opentui\//],
  output: {
    dir: "./dist",
    cleanDir: true,
    minify: true,
  },
});
