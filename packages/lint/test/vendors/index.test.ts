// The loading of a configuration's tools: the key of what their results depend on, and the order of their results.

import { cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import {
  prepareTools,
  TOOL_FILES,
  toolFilesOf,
  toolOfDialect,
  toolOfImportName,
  type ToolConfig,
  type ToolResult,
} from "../../src/vendors/index.ts"
import { ordered } from "../../src/vendors/order.ts"
import { fixture, inputOf as inputOfFile, installed } from "./support.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-vendors-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const range = { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } }
const result = (overrides: Partial<ToolResult>): ToolResult => ({
  code: "c",
  message: "m",
  path: [],
  severity: 1,
  range,
  tool: "spectral",
  ...overrides,
})

describe("toolOfDialect", () => {
  it("names the tool that reads each dialect, none for another", () => {
    expect(["spectral", "vacuum", "redocly", "buf", "other"].map(toolOfDialect)).toEqual([
      "spectral",
      "spectral",
      "redocly",
      "buf",
      undefined,
    ])
  })
})

describe("toolOfImportName", () => {
  it("names the tool of a configuration file by its name: the discovered names and the other names of a tool", () => {
    const names = [
      "/p/.spectral.yaml",
      "/p/spectral.mts",
      "/p/redocly.yaml",
      "/p/.redocly.yml",
      "/p/buf.yaml",
      "/p/eslint.config.mjs",
      "C:\\p\\buf.yaml",
      "/p/rules.yaml",
    ]
    expect(names.map(toolOfImportName)).toEqual([
      "spectral",
      "spectral",
      "redocly",
      "redocly",
      "buf",
      undefined,
      "buf",
      undefined,
    ])
  })
})

describe("toolFilesOf", () => {
  const names = [
    "buf.yaml",
    ".eslintrc.json",
    "eslint.config.mjs",
    "spectral.yaml",
    ".spectral.yaml",
    "redocly.yaml",
    "x.yaml",
  ]

  it("finds one file per kind in discovery order, the first in code-point order of the first matching pattern", () => {
    expect(toolFilesOf(names, "all")).toEqual([".spectral.yaml", "redocly.yaml", "eslint.config.mjs", "buf.yaml"])
    expect(toolFilesOf([".eslintrc.json"], "all")).toEqual([".eslintrc.json"])
  })

  it("finds only the kinds the linter runs, or one tool's kinds", () => {
    expect(toolFilesOf(names, "run")).toEqual([".spectral.yaml", "redocly.yaml"])
    expect(toolFilesOf(names, "all", "buf")).toEqual(["buf.yaml"])
    expect(toolFilesOf(["x.yaml"], "all")).toEqual([])
  })

  it("covers every kind with a tool", () => {
    expect(TOOL_FILES.map((kind) => kind.tool)).toEqual(["spectral", "redocly", "graphql-eslint", "buf"])
  })
})

describe("ordered", () => {
  it("orders by source (none first), place, code, message and path", () => {
    const results = [
      result({ source: "/b", path: ["y"] }),
      result({ source: "/b", path: ["x"] }),
      result({}),
      result({ source: "/a", message: "n" }),
      result({ source: "/a" }),
    ]
    expect(ordered(results).map((item) => [item.source ?? "", item.message, item.path.join()])).toEqual([
      ["", "m", ""],
      ["/a", "m", ""],
      ["/a", "n", ""],
      ["/b", "m", "x"],
      ["/b", "m", "y"],
    ])
  })
})

describe.skipIf(!installed("@stoplight/spectral-core"))("prepareTools", () => {
  it("keys the settings, extensions and configuration files, a missing file too", async () => {
    const directory = join(base, "key")
    cpSync(fixture("both"), directory, { recursive: true })
    const file = join(directory, ".spectral.yaml")
    const preset: ToolConfig = {
      tool: "spectral",
      origin: file,
      extends: [{ kind: "preset", name: "spectral:oas", mode: "recommended" }],
      rules: [{ name: "info-contact", severity: "off" }],
    }
    const tools = await prepareTools([preset, { tool: "spectral", origin: file, file }])
    const before = await tools.key()
    rmSync(file)
    expect(await tools.key()).not.toBe(before)
  })

  it("names the settings no tool's rules claim, sorted", async () => {
    const origin = join(base, "aspec-lint.yaml")
    const config: ToolConfig = {
      tool: "spectral",
      origin,
      extends: [{ kind: "preset", name: "spectral:oas", mode: "recommended" }],
      rules: [
        { name: "zz", severity: "off" },
        { name: "aa", severity: "off" },
      ],
    }
    await expect(prepareTools([config])).rejects.toThrow(`"${origin}" sets "aa", "zz", which no rule`)
  })

  it("loads the extended tools again with the settings of a scope, once per key, the imported ones unchanged", async () => {
    const origin = join(base, "aspec-lint.yaml")
    const file = fixture("both", ".spectral.yaml")
    const preset: ToolConfig = {
      tool: "spectral",
      origin,
      extends: [{ kind: "preset", name: "spectral:oas", mode: "recommended" }],
    }
    const tools = await prepareTools([preset, { tool: "spectral", origin, file }], {}, [
      { name: "info-contact", severity: "off" },
    ])
    const scoped = await tools.withSettings("a", [{ name: "info-contact", severity: "off" }])
    expect(await tools.withSettings("a", [])).toBe(scoped)
    expect(scoped.tools.map((tool) => tool.config.rules)).toEqual([
      [{ name: "info-contact", severity: "off" }],
      undefined,
    ])
    expect(await scoped.withSettings("a", [])).toBe(scoped)
    await expect(prepareTools([preset], {}, [{ name: "no-such-rule", severity: "off" }])).rejects.toThrow(
      'sets "no-such-rule", which no rule',
    )
  })

  it("leaves out the results of the rules an imported file's configuration turns off", async () => {
    const origin = join(base, "aspec-lint.yaml")
    const file = fixture("both", ".spectral.yaml")
    const input = inputOfFile(fixture("both", "api.yaml"))
    const all = await prepareTools([{ tool: "spectral", origin, file, off: [] }])
    expect((await all.lint(input)).map((item) => item.code)).toEqual(["info-contact"])
    const off = await prepareTools([{ tool: "spectral", origin, file, off: ["info-contact"] }])
    expect(await off.lint(input)).toEqual([])
  })

  it("drops the vacuum rule sets of a ruleset extended off only, reading any other ruleset as it is", async () => {
    const origin = join(base, "aspec-lint.yaml")
    const extended = (file: string) =>
      prepareTools([{ tool: "spectral", origin, extends: [{ kind: "file", file, mode: "off" }] }])
    const plain = await extended(fixture("spectral", "plain.spectral.yaml"))
    expect(await plain.lint(inputOfFile(fixture("both", "api.yaml")))).toEqual([])
    await expect(extended(fixture("spectral", "array.spectral.json"))).rejects.toThrow()
  })
})
