import { defineConfig } from "vite-plus"

export default defineConfig({
  pack: {
    entry: { main: "src/main.ts" },
    format: ["esm"],
    platform: "node",
    target: "node22",
    dts: false,
    sourcemap: true,
    clean: true,
    fixedExtension: true,
  },
})
