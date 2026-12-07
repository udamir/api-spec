import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { findConfigFiles, findRuleset, isRedoclyConfigFile } from "../../src/config/discover.ts"

describe("findConfigFiles", () => {
  it("finds aspec-lint.yaml alone, else the Spectral ruleset and redocly.yaml", async () => {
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
      writeFileSync(join(directory, "aspec-lint.yaml"), "rules: {}\n")
      expect(await findConfigFiles(directory)).toEqual({ native: join(directory, "aspec-lint.yaml"), vendors: [] })
      expect([isRedoclyConfigFile("a/redocly.yaml"), isRedoclyConfigFile("redocly.yml")]).toEqual([true, false])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it("takes aspec-lint.yaml, else the lint: section of aspec.yaml, else the legacy fast-lint.yaml", async () => {
    const directory = mkdtempSync(join(tmpdir(), "aspec-lint-discover-"))
    try {
      writeFileSync(join(directory, "fast-lint.yaml"), "rules: {}\n")
      writeFileSync(join(directory, ".spectral.yaml"), "rules: {}\n")
      expect(await findConfigFiles(directory)).toEqual({ native: join(directory, "fast-lint.yaml"), vendors: [] })
      writeFileSync(join(directory, "aspec.yaml"), "version: 1\n")
      expect((await findConfigFiles(directory)).native).toBe(join(directory, "fast-lint.yaml"))
      writeFileSync(join(directory, "aspec.yaml"), "version: 1\nlint:\n  extends: [aspec:recommended]\n")
      expect((await findConfigFiles(directory)).native).toBe(join(directory, "aspec.yaml"))
      expect(await findRuleset(directory)).toBe(join(directory, "aspec.yaml"))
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
