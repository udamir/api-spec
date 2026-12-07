/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadBufRulesets } from "../../src/config/buf.ts"
import { findRuleset, isDefaultRulesetFile } from "../../src/config/discover.ts"
import { aggregated, located, prefixed, RulesetValidationError, wrapErrors } from "../../src/config/errors.ts"
import { compatImporter, defaultIO } from "../../src/config/io.ts"
import { withoutRuleProperties } from "../../src/config/strip.ts"

const directory = mkdtempSync(join(tmpdir(), "fast-lint-loader-misc-"))
afterAll(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe("findRuleset (Spectral's default ruleset files)", () => {
  it("finds the first matching file in code-point order", async () => {
    const dir = join(directory, "discover")
    mkdirSync(dir)
    expect(await findRuleset(dir)).toBeUndefined()
    writeFileSync(join(dir, "spectral.yaml"), "")
    writeFileSync(join(dir, ".spectral.json"), "")
    expect(await findRuleset(dir)).toBe(join(dir, ".spectral.json"))
    expect(["spectral.ts", ".spectral.cjs", ".spectral.yml", "spectral.mjs"].every(isDefaultRulesetFile)).toBe(true)
    expect(isDefaultRulesetFile("my.spectral.yaml")).toBe(false)
  })
})

describe("loadBufRulesets", () => {
  it("gives each module of a buf.yaml its protoapi ruleset, cached per file list", async () => {
    const file = join(directory, "buf.yaml")
    writeFileSync(file, "version: v2\nmodules:\n  - path: a\n  - path: b\n    lint:\n      use: [MINIMAL]\n")
    const modules = await loadBufRulesets(file)
    expect(modules.map((module) => module.path)).toEqual(["a", "b"])
    const [first] = modules
    expect(first?.rulesetFor()).toBe(first?.rulesetFor())
    expect(first?.rulesetFor(["x.proto"])).not.toBe(first?.rulesetFor())
    expect(Object.keys(first?.rulesetFor().rules ?? {}).length).toBeGreaterThan(0)
  })

  it("reports a missing buf.yaml", async () => {
    await expect(loadBufRulesets(join(directory, "missing", "buf.yaml"))).rejects.toThrow("ENOENT")
    await expect(
      loadBufRulesets("/x/buf.yaml", { io: { readFile: () => Promise.resolve("version: v1\n") } }),
    ).resolves.toHaveLength(1)
  })
})

describe("errors", () => {
  it("prefixes, wraps and locates errors as spectral-core does", () => {
    const error = new RulesetValidationError("invalid-severity", "bad", ["severity"])
    expect(prefixed(error, ["rules", "a"]).path).toEqual(["rules", "a", "severity"])
    expect(prefixed("text", ["x"])).toMatchObject({ code: "generic-validation-error", message: "text" })
    expect(wrapErrors(new AggregateError([error, new Error("e")]), ["p"]).map((e) => e.code)).toEqual([
      "invalid-severity",
      "generic-validation-error",
    ])
    expect(aggregated({ errors: [] })).toBeUndefined()
    const Fake = { AggregateError: class AggregateError extends Error {} }
    expect(aggregated(new Fake.AggregateError("not really"))).toBeUndefined()
    expect(aggregated(new Error("e"))).toBeUndefined()
    const placed = located(error, { source: "/r.yaml", locate: () => undefined })
    expect(placed.source).toBe("/r.yaml")
    expect(located(placed, { source: "/other.yaml", locate: () => undefined })).toBe(placed)
    expect(located(error, undefined)).toBe(error)
  })
})

describe("io", () => {
  it("reads files and resolves packages from a directory", async () => {
    const file = join(directory, "text.txt")
    writeFileSync(file, "hello")
    expect(await defaultIO.readFile(file)).toBe("hello")
    expect(defaultIO.resolvePackage("json-crawl", import.meta.dirname)).toContain("json-crawl")
    expect(defaultIO.resolvePackage("no-such-package-anywhere", directory)).toBeUndefined()
  })

  it("fetches remote text", async () => {
    const server = createServer((request, response) => {
      response.statusCode = request.url === "/missing" ? 404 : 200
      response.setHeader("content-type", "application/yaml")
      response.end("rules: {}\n")
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    const port = typeof address === "object" && address !== null ? address.port : 0
    try {
      expect(await defaultIO.fetchText(`http://127.0.0.1:${port}/r.yaml`)).toEqual({
        text: "rules: {}\n",
        contentType: "application/yaml",
      })
      await expect(defaultIO.fetchText(`http://127.0.0.1:${port}/missing`)).rejects.toThrow("404")
    } finally {
      server.close()
    }
  })

  it("imports modules through src/compat", async () => {
    const file = join(directory, "module.cjs")
    writeFileSync(file, "module.exports = { rules: {} }\n")
    expect(await compatImporter(file)).toEqual({ rules: {} })
  })
})

describe("withoutRuleProperties", () => {
  it("copies definitions and the definitions they extend, without the members", () => {
    const shared = { rules: { a: { given: "$", x: 1 }, b: true } }
    const definition = { extends: [shared, [shared, "off"], 1], rules: { c: { x: 2 } } }
    const copy = withoutRuleProperties(definition, ["x"]) as { extends: unknown[]; rules: unknown }
    expect(copy.rules).toEqual({ c: {} })
    expect(copy.extends[0]).toEqual({ rules: { a: { given: "$" }, b: true } })
    expect((copy.extends[1] as unknown[])[0]).toBe(copy.extends[0])
    expect(copy.extends[2]).toBe(1)
    expect(withoutRuleProperties({ extends: shared }, ["x"])).toEqual({
      extends: { rules: { a: { given: "$" }, b: true } },
    })
    expect(withoutRuleProperties({ rules: 1 }, ["x"])).toEqual({ rules: 1 })
    expect(shared.rules.a.x).toBe(1)
  })
})
