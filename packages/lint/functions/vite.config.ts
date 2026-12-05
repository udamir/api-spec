import { defineConfig } from "vite-plus"

export default defineConfig({
  pack: {
    entry: {
      index: "src/index.ts",
      arazzo: "src/arazzo/index.ts",
      "asyncapi-parser": "src/asyncapi-parser/index.ts",
      assert: "src/assert/index.ts",
      native: "src/native/index.ts",
    },
    format: ["esm"],
    platform: "neutral",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
  },
})
