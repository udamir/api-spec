import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { findConfigFiles } from "../../src/config/discover.ts"

describe("findConfigFiles", () => {
  it("finds aspec-lint.yaml alone, else the tool configuration files", async () => {
    const directory = mkdtempSync(join(tmpdir(), "aspec-lint-discover-"))
    try {
      expect(await findConfigFiles(directory)).toEqual({ native: undefined, vendors: [] })
      writeFileSync(join(directory, "redocly.yaml"), "rules: {}\n")
      writeFileSync(join(directory, ".spectral.yaml"), "rules: {}\n")
      writeFileSync(join(directory, ".spectral.json"), "{}\n")
      expect(await findConfigFiles(directory)).toEqual({
        native: undefined,
        vendors: [join(directory, ".spectral.json"), join(directory, "redocly.yaml")],
      })
      writeFileSync(join(directory, "aspec-lint.yaml"), "rules: {}\n")
      expect(await findConfigFiles(directory)).toEqual({ native: join(directory, "aspec-lint.yaml"), vendors: [] })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("takes aspec-lint.yaml, else the lint: section of aspec.yaml", async () => {
    const directory = mkdtempSync(join(tmpdir(), "aspec-lint-discover-"))
    try {
      writeFileSync(join(directory, ".spectral.yaml"), "rules: {}\n")
      writeFileSync(join(directory, "aspec.yaml"), "version: 1\n")
      expect(await findConfigFiles(directory)).toEqual({
        native: undefined,
        vendors: [join(directory, ".spectral.yaml")],
      })
      writeFileSync(join(directory, "aspec.yaml"), "version: 1\nlint:\n  extends: [aspec:recommended]\n")
      expect((await findConfigFiles(directory)).native).toBe(join(directory, "aspec.yaml"))
      writeFileSync(join(directory, ".aspec-lint.json"), "{}\n")
      await expect(findConfigFiles(directory)).rejects.toMatchObject({
        code: "ruleset-invalid",
        message: expect.stringContaining("both configure the linter"),
      })
      rmSync(join(directory, "aspec.yaml"))
      expect((await findConfigFiles(directory)).native).toBe(join(directory, ".aspec-lint.json"))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
