import { defineConfig } from "vite-plus"

export default defineConfig({
  pack: {
    entry: { index: "src/index.ts", "async-hooks": "src/hook/async-hooks.ts" },
    format: ["esm"],
    platform: "node",
    target: "node22",
    dts: true,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
  },
})
