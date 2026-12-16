import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { located, ConfigError } from "../../src/config/errors.ts"
import { defaultIO, moduleImporter } from "../../src/config/io.ts"

const directory = mkdtempSync(join(tmpdir(), "aspec-lint-loader-misc-"))
afterAll(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe("errors", () => {
  it("locates an error in the configuration file once", () => {
    const error = new ConfigError("invalid-severity", "bad", ["severity"])
    const placed = located(error, { source: "/r.yaml", locate: () => undefined })
    expect(placed.source).toBe("/r.yaml")
    expect(located(placed, { source: "/other.yaml", locate: () => undefined })).toBe(placed)
    expect(located(error, undefined)).toBe(error)
  })
})

describe("io", () => {
  it("reads files and directories and resolves packages from a directory", async () => {
    const file = join(directory, "text.txt")
    writeFileSync(file, "hello")
    expect(await defaultIO.readFile(file)).toBe("hello")
    expect(await defaultIO.listDirectory(directory)).toContain("text.txt")
    expect(await defaultIO.listDirectory(file)).toBeUndefined()
    expect(defaultIO.resolvePackage("json-crawl", import.meta.dirname)).toContain("json-crawl")
    expect(defaultIO.resolvePackage("no-such-package-anywhere", directory)).toBeUndefined()
  })

  it("imports a module's default export", async () => {
    const file = join(directory, "module.cjs")
    writeFileSync(file, "module.exports = { rules: {} }\n")
    expect(await moduleImporter(file)).toEqual({ rules: {} })
  })
})
