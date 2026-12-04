import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { findConfigFiles, isRedoclyConfigFile } from "./discover.ts"

describe("findConfigFiles", () => {
  it("finds fast-lint.yaml alone, else the Spectral ruleset and redocly.yaml", async () => {
    const directory = mkdtempSync(join(tmpdir(), "fast-lint-discover-"))
    try {
      expect(await findConfigFiles(directory)).toEqual({ native: undefined, vendors: [] })
      writeFileSync(join(directory, "redocly.yaml"), "rules: {}\n")
      writeFileSync(join(directory, ".spectral.yaml"), "rules: {}\n")
      writeFileSync(join(directory, ".spectral.json"), "{}\n")
      expect(await findConfigFiles(directory)).toEqual({
        native: undefined,
        vendors: [join(directory, ".spectral.json"), join(directory, "redocly.yaml")],
      })
      writeFileSync(join(directory, "fast-lint.yaml"), "rules: {}\n")
      expect(await findConfigFiles(directory)).toEqual({ native: join(directory, "fast-lint.yaml"), vendors: [] })
      expect([isRedoclyConfigFile("a/redocly.yaml"), isRedoclyConfigFile("redocly.yml")]).toEqual([true, false])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
