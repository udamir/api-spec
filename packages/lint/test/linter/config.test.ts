import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { configReport } from "../../src/linter/config.ts"
import { lint } from "../../src/linter/lint.ts"

let base = ""

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-config-")))
  const files: Record<string, string> = {
    "both/.spectral.yaml": "extends: spectral:oas\nrules:\n  info-contact: off\n",
    "both/redocly.yaml": "rules:\n  info-contact: error\n  tag-description: error\n",
    "native/aspec-lint.yaml": "rules:\n  field-name-snake: off\n  rpc-name-pascal: warn\n",
    "report/aspec-lint.yaml":
      "extends: aspec:recommended\nimport: [./.spectral.yaml]\nrules:\n  operation-summary: error\n  info-description: { severity: warn, options: {} }\n  own:\n    on: Api\n    then: { field: info, defined: true }\napis:\n  - name: a\n    entry: a.yaml\n    rules: { operation-summary: off }\n",
    "report/.spectral.yaml": "rules: {}\n",
    "native/proto/buf.yaml": "version: v1\nlint:\n  use: [DEFAULT]\n",
    "native/proto/a/v1/a.proto":
      'syntax = "proto3";\npackage a.v1;\nmessage M { string badName = 1; }\nservice S { rpc Get(M) returns (M); }\n',
    "spectral/.spectral.yaml": "rules:\n  r:\n    given: $\n    then: { function: truthy }\n",
    "spectral/proto/a/v1/a.proto": 'syntax = "proto3";\npackage a.v1;\nservice S {}\n',
    "empty/x.txt": "",
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe("configReport", () => {
  it("describes the discovered or given configuration", async () => {
    const native = await configReport({ cwd: join(base, "native") })
    expect(native?.file).toBe(join(base, "native/aspec-lint.yaml"))
    expect(native?.rules.map(({ rule, severity }) => `${rule} ${severity}`)).toEqual([
      "field-name-snake off",
      "rpc-name-pascal warn",
    ])
    const report = await configReport({ cwd: join(base, "report") })
    const file = join(base, "report/aspec-lint.yaml")
    expect(report?.files).toEqual([file])
    expect(report?.custom).toEqual([{ name: "own", file }])
    expect(report?.tools).toEqual([join(base, "report/.spectral.yaml")])
    expect(report?.rules.find(({ rule }) => rule === "operation-summary")).toEqual({
      rule: "operation-summary",
      severity: "error",
      options: {},
      settings: [
        { file, pointer: "/rules/operation-summary", scoped: false, severity: "error", options: null },
        { file, pointer: "/apis/0/rules/operation-summary", scoped: true, severity: "off", options: null },
      ],
    })
    expect(report?.rules.find(({ rule }) => rule === "info-description")?.settings).toEqual([
      { file, pointer: "/rules/info-description", scoped: false, severity: "warn", options: {} },
    ])
    expect(await configReport({ cwd: join(base, "both") })).toBeUndefined()
    expect(await configReport({ cwd: join(base, "empty") })).toBeUndefined()
    expect(
      await configReport({ cwd: join(base, "empty"), ruleset: join(base, "native/proto/buf.yaml") }),
    ).toBeUndefined()
  })
})

describe("vendor files found together", () => {
  it("are run by their tools", async () => {
    const text = "openapi: 3.1.0\ninfo: { title: T, version: '1' }\npaths: {}\ntags: [{ name: a }]\n"
    const input = { text, source: join(base, "both/api.yaml") }
    const results = await lint(input, { cwd: join(base, "both") })
    expect(results.map((result) => [result.code, result.tool])).toContainEqual(["tag-description", "redocly"])
  })
})

describe("configurations on protobuf modules", () => {
  it("runs the module's buf.yaml with its tool under a native configuration, a discovered Spectral ruleset not", async () => {
    const native = await lint({ proto: [join(base, "native/proto/a/v1/a.proto")] }, { cwd: join(base, "native") })
    const codes = native.map((result) => [result.code, result.tool])
    expect(codes).toContainEqual(["FIELD_LOWER_SNAKE_CASE", "buf"])
    expect(codes.map(([code]) => code)).not.toContain("field-name-snake")
    const given = await lint(
      { proto: [join(base, "native/proto/a/v1/a.proto")] },
      { cwd: base, ruleset: join(base, "native/aspec-lint.yaml") },
    )
    expect(given.map((result) => result.code)).not.toContain("field-name-snake")
    const spectral = await lint({ proto: [join(base, "spectral/proto/a/v1/a.proto")] }, { cwd: join(base, "spectral") })
    expect(spectral.map((result) => result.code)).not.toContain("r")
  })
})
