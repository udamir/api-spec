import { defineConfig } from "vite-plus"

export default defineConfig({
  pack: {
    entry: { index: "src/index.ts", redocly: "src/redocly/index.ts" },
    format: ["esm"],
    platform: "neutral",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
  },
})
