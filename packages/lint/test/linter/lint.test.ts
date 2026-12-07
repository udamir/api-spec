import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { compileRuleset } from "../../src/config/index.ts"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import * as api from "../../src/linter/index.ts"
import { asLoaded } from "../../src/linter/builtin.ts"
import { closedBundle, createLinter, lint } from "../../src/linter/lint.ts"

const API = `openapi: 3.0.3
info:
  title: Pets
  version: "1"
paths:
  /pets:
    get:
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema:
                $ref: "./schemas/pet.yaml"
`

const PET = `type: object
description: ""
properties:
  name:
    type: string
`

const RULES = `rules:
  no-empty-description:
    given: "$..description"
    severity: error
    then:
      function: truthy
`

const PROTO = `syntax = "proto3";
package shop.v1;

message Item {
  string itemName = 1;
}
`

let base = ""
let server: Server | undefined
let origin = ""

const write = (files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
}

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-lib-")))
  write({
    "api/openapi.yaml": API,
    "api/schemas/pet.yaml": PET,
    "api/.spectral.yaml": RULES,
    "api/latin1.yaml": 'openapi: 3.0.3\ninfo:\n  title: caf\u00e9\n  description: ""\n',
    "api/remote.yaml": "",
    "proto/buf.yaml": "version: v1\nlint:\n  use:\n    - MINIMAL\n    - FIELD_LOWER_SNAKE_CASE\n",
    "proto/shop/v1/shop.proto": PROTO,
    "empty/buf.yaml": "version: v2\nmodules: []\n",
    "rules.yaml": RULES,
    "bad.yaml": "rules: 1\n",
    "notes.txt": "",
  })
  server = createServer((request, response) => {
    if (request.url === "/pet.yaml") response.end(PET)
    else {
      response.statusCode = 404
      response.statusMessage = "Not Found"
      response.end()
    }
  })
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve))
  origin = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
  write({
    "api/remote.yaml": `openapi: 3.0.3\npaths: {}\ncomponents:\n  schemas:\n    A:\n      $ref: "http://${origin}/pet.yaml"\n    B:\n      $ref: "http://${origin}/missing.yaml"\n`,
  })
})

afterAll(() => {
  server?.close()
  rmSync(base, { recursive: true, force: true })
})

const codes = (results: readonly { code: string }[]): string[] => results.map((result) => result.code)

describe("lint", () => {
  it("bundles a multi-file API with the discovered ruleset and maps results to the file they are written in", async () => {
    const results = await lint("openapi.yaml", { cwd: join(base, "api") })
    expect(results.map((r) => [r.code, r.source, r.pointer, r.range.start.line])).toEqual([
      ["no-empty-description", join(base, "api/schemas/pet.yaml"), "/description", 1],
    ])
  })

  it("uses aspec:recommended without a ruleset", async () => {
    const results = await lint({ file: join(base, "api/openapi.yaml") }, { discover: false, cwd: base })
    expect(codes(results)).toContain("no-empty-servers")
    expect(codes(results)).toContain("info-contact")
  })

  it("rejects without any ruleset when defaults are off", async () => {
    await expect(lint(join(base, "api/openapi.yaml"), { discover: false, defaults: false })).rejects.toMatchObject({
      code: "ruleset-not-found",
    })
  })

  it("lints text and parsed documents", async () => {
    const text = await lint(
      { text: "openapi: 3.0.3\ninfo:\n  description: ''\n" },
      { ruleset: join(base, "rules.yaml") },
    )
    expect(text.map((r) => [r.code, r.source, r.pointer])).toEqual([
      ["no-empty-description", undefined, "/info/description"],
    ])
    const named = await lint({ text: "a: 1", source: join(base, "x.yaml") }, { ruleset: "spectral:oas" })
    expect(codes(named)).toEqual(["unrecognized-format"])
    const asyncapi = { text: "asyncapi: 2.6.0\n", source: join(base, "y.yaml") }
    expect(codes(await lint(asyncapi, { discover: false }))).toContain("document-schema")
  })

  it("lints protobuf modules with their buf.yaml", async () => {
    const proto = join(base, "proto")
    for (const input of [proto, join(proto, "buf.yaml"), join(proto, "shop/v1/shop.proto"), { proto: ["proto"] }]) {
      const results = await lint(input, { cwd: base })
      expect(results.map((r) => [r.code, r.source])).toEqual([
        ["protoapi-field-lower-snake-case", join(proto, "shop/v1/shop.proto")],
      ])
    }
    const given = await lint(proto, { ruleset: "aspec:protoapi" })
    expect(codes(given)).toContain("protoapi-field-lower-snake-case")
    expect(await lint(join(base, "empty"))).toEqual([])
  })

  it("reads references from allowed remote hosts only", async () => {
    const results = await lint(join(base, "api/remote.yaml"), {
      ruleset: join(base, "rules.yaml"),
      allowRemote: [origin],
      root: join(base, "api"),
      encoding: "utf8",
    })
    expect(results.map((r) => [r.code, r.message.includes("404 Not Found")])).toEqual([
      ["invalid-ref", true],
      ["no-empty-description", false],
    ])
  })

  it("leaves references as plain data with references: ignore", async () => {
    const results = await lint(join(base, "api/remote.yaml"), {
      ruleset: join(base, "rules.yaml"),
      references: "ignore",
    })
    expect(results).toEqual([])
  })

  it("passes the engine options", async () => {
    const results = await lint({ text: "a: 1" }, { ruleset: "spectral:oas", ignoreUnknownFormat: true })
    expect(results).toEqual([])
    const controller = new AbortController()
    controller.abort()
    await expect(lint({ text: "a: 1" }, { ruleset: "spectral:oas", signal: controller.signal })).rejects.toMatchObject({
      code: "aborted",
    })
  })

  it("rejects unreadable documents", async () => {
    await expect(lint(join(base, "missing.yaml"))).rejects.toMatchObject({ code: "document-unreadable" })
  })

  it("never reads files for a protobuf module", async () => {
    await expect(closedBundle.readFile("a.proto")).rejects.toThrow("No file is read for a protobuf module")
    expect(() => closedBundle.parse("", "a.proto")).toThrow("No file is parsed for a protobuf module")
  })
})

describe("createLinter", () => {
  it("keeps the given ruleset and lists the rules it used", async () => {
    const linter = createLinter({ ruleset: join(base, "rules.yaml") })
    const loaded = await linter.ruleset()
    expect(loaded?.source).toBe(join(base, "rules.yaml"))
    expect(await linter.ruleset()).toBe(loaded)
    await linter.lint({ text: "a: 1" })
    await linter.lint(join(base, "proto"))
    const names = linter.rules().map((rule) => rule.name)
    expect(names[0]).toBe("no-empty-description")
    expect(names).toHaveLength(1)
  })

  it("adds the rules of the rulesets chosen per document", async () => {
    const linter = createLinter({ discover: false })
    expect(await linter.ruleset()).toBeUndefined()
    await linter.lint(join(base, "proto"))
    await linter.lint(join(base, "proto"))
    expect(linter.rules().map((rule) => rule.name)).toContain("protoapi-field-lower-snake-case")
  })

  it("takes compiled rulesets and built-in names", async () => {
    const compiled = compileRuleset({ rules: {} })
    expect(await createLinter({ ruleset: compiled }).ruleset()).toBe(compiled)
    expect((await createLinter({ ruleset: asLoaded(compiled.ruleset) }).ruleset())?.ruleset).toBe(compiled.ruleset)
    expect(await createLinter({ ruleset: "aspec:protoapi" }).ruleset()).toBeUndefined()
    expect(await createLinter({ cwd: join(base, "proto") }).ruleset()).toBeUndefined()
  })

  it("rejects invalid rulesets as the loader does", async () => {
    await expect(createLinter({ ruleset: join(base, "bad.yaml") }).ruleset()).rejects.toThrow()
    await expect(createLinter({ ruleset: "spectral:nothing" }).ruleset()).rejects.toThrow("Unknown built-in ruleset")
  })
})

describe("index", () => {
  it("exports the library's API (the published entries curate it)", () => {
    expect(Object.keys(api).sort()).toEqual([
      "AspecLintError",
      "COMPAT_MODES",
      "DEFAULT_RULESET",
      "ENGINES",
      "VERSION",
      "asLoaded",
      "clearRulesetCache",
      "configReport",
      "countResults",
      "createLinter",
      "defaultRulesetNotes",
      "explain",
      "isCompatMode",
      "isEngine",
      "lint",
      "lintDocument",
      "lintOperation",
      "loadRuleset",
      "operationEntries",
      "operationMap",
      "redoclyApiAlias",
      "redoclyLocator",
      "referencedPointers",
      "resultsUnder",
      "summarize",
      "versionsText",
    ])
    expect(api.VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })
})
