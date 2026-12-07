import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseYaml } from "../../src/parse/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import {
  isProtoPath,
  MAX_PROTO_WORKERS,
  protoUnits,
  protoWorkers,
  readInput,
  readText,
  unitOf,
} from "../../src/linter/input.ts"
import { discoverChoice, loadChoice, rulesetFor } from "../../src/linter/select.ts"

let base = ""

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-select-")))
  const files: Record<string, string> = {
    "v1/buf.yaml": "version: v1\nlint:\n  use:\n    - MINIMAL\n",
    "v1/a/v1/a.proto": 'syntax = "proto3";\npackage a.v1;\nmessage M { string badName = 1; }\n',
    "v2/buf.yaml": "version: v2\nmodules: []\n",
    "doc.yaml": "openapi: 3.0.3\n",
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

const textUnit = () => unitOf(parseYaml("openapi: 3.0.3\n", join(base, "doc.yaml")))

describe("loadChoice and rulesetFor", () => {
  it("a buf.yaml gives its first module's protoapi ruleset, buf's defaults without a module", async () => {
    const [proto] = await protoUnits([join(base, "v1")])
    if (proto === undefined) throw new Error("no module")
    const v1 = await loadChoice("v1/buf.yaml", { cwd: base })
    expect(v1.kind).toBe("buf")
    const forProto = await rulesetFor({ given: v1, discovered: undefined, defaults: false }, proto, [])
    const enabled = Object.values(forProto.rules).filter((rule) => rule.enabled !== false)
    expect(enabled.length).toBeGreaterThan(0)
    const io = { readFile: (path: string) => readFile(path, "utf8") }
    const v2 = await loadChoice(join(base, "v2/buf.yaml"), { loader: { io } })
    const fallback = await rulesetFor({ given: v2, discovered: undefined, defaults: false }, textUnit(), [])
    expect(Object.keys(fallback.rules).length).toBeGreaterThan(0)
    const fallbackProto = await rulesetFor({ given: v2, discovered: undefined, defaults: false }, proto, [])
    expect(Object.keys(fallbackProto.rules).length).toBeGreaterThan(0)
  })

  it("aspec:protoapi for a JSON or YAML document is the default protoapi ruleset", async () => {
    expect(await loadChoice("fast-lint:protoapi", {})).toEqual(await loadChoice("aspec:protoapi", {}))
    const choice = await loadChoice("aspec:protoapi", {})
    const ruleset = await rulesetFor({ given: choice, discovered: undefined, defaults: false }, textUnit(), [])
    expect(Object.keys(ruleset.rules).some((name) => name.startsWith("protoapi-"))).toBe(true)
  })

  it("a remote ruleset needs an allowed host", async () => {
    await expect(loadChoice("https://example.invalid/rules.yaml", {})).rejects.toThrow()
    await expect(loadChoice("no-such-ruleset.yaml", {})).rejects.toMatchObject({ code: "ruleset-not-found" })
  })

  it("discovery finds nothing in a directory without a ruleset file", async () => {
    expect(await discoverChoice({ cwd: base })).toBeUndefined()
  })
})

describe("input", () => {
  it("knows protobuf paths", () => {
    expect(isProtoPath("/a/b.proto")).toBe(true)
    expect(isProtoPath("/a/buf.yaml")).toBe(true)
    expect(isProtoPath("/a/buf.work.yaml")).toBe(true)
    expect(isProtoPath("/a/b.yaml")).toBe(false)
  })

  it("builds a protobuf module in as many threads as `workers` allows", () => {
    expect([protoWorkers(undefined), protoWorkers(3), protoWorkers("auto", 4), protoWorkers("auto", 64)]).toEqual([
      1,
      3,
      4,
      MAX_PROTO_WORKERS,
    ])
    expect(protoWorkers("auto")).toBeGreaterThanOrEqual(1)
  })

  it("reports unreadable inputs", async () => {
    await expect(protoUnits([join(base, "missing.proto")])).rejects.toMatchObject({ code: "document-unreadable" })
    await expect(readText(join(base, "doc.yaml"), "nope" as BufferEncoding)).rejects.toMatchObject({
      code: "document-unreadable",
    })
    expect(await readText(join(base, "doc.yaml"))).toBe("openapi: 3.0.3\n")
  })

  it("resolves relative paths against the working directory", async () => {
    const previous = process.cwd()
    process.chdir(base)
    try {
      const [unit] = await readInput("doc.yaml", {})
      expect(unit?.document.source).toBe(join(base, "doc.yaml"))
      const [proto] = await readInput({ proto: ["v1"] }, {})
      expect(proto?.proto?.ownFiles).toEqual([join(base, "v1/a/v1/a.proto")])
    } finally {
      process.chdir(previous)
    }
  })
})
