import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { configReport } from "../../src/linter/config.ts"
import { lint } from "../../src/linter/lint.ts"

let base = ""

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-config-")))
  const files: Record<string, string> = {
    "both/.spectral.yaml": "extends: spectral:oas\nrules:\n  info-contact: off\n",
    "both/redocly.yaml": "rules:\n  info-contact: error\n  tag-description: error\n",
    "native/aspec-lint.yaml": "rules:\n  protoapi-service-suffix: off\n  FIELD_LOWER_SNAKE_CASE: warn\n",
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
    const both = await configReport({ cwd: join(base, "both"), compat: "redocly" })
    expect(both?.ordered).toBe(false)
    expect(both?.layers.map(({ dialect }) => dialect)).toEqual(["spectral", "redocly"])
    const given = await configReport({ cwd: join(base, "both"), ruleset: "redocly.yaml" })
    expect(given?.layers).toEqual([{ file: join(base, "both/redocly.yaml"), dialect: "redocly" }])
    expect(await configReport({ cwd: join(base, "empty") })).toBeUndefined()
    expect(
      await configReport({ cwd: join(base, "empty"), ruleset: join(base, "native/proto/buf.yaml") }),
    ).toBeUndefined()
  })
})

describe("vendor files found together", () => {
  it("are merged under the given compat mode, auto by default", async () => {
    const text = "openapi: 3.1.0\ninfo: { title: T, version: '1' }\npaths: {}\ntags: [{ name: a }]\n"
    const input = { text, source: join(base, "both/api.yaml") }
    const auto = await lint(input, { cwd: join(base, "both"), compat: "auto" })
    expect(auto.map((result) => result.code)).toContain("tag-description")
    expect(await lint(input, { cwd: join(base, "both") })).toEqual(auto)
  })
})

describe("configurations on protobuf modules", () => {
  it("applies a native configuration over the module's buf.yaml, a discovered Spectral ruleset not", async () => {
    const native = await lint({ proto: [join(base, "native/proto/a/v1/a.proto")] }, { cwd: join(base, "native") })
    const codes = native.map((result) => [result.code, result.severity])
    expect(codes).toContainEqual(["protoapi-field-lower-snake-case", 1])
    expect(codes.map(([code]) => code)).not.toContain("protoapi-service-suffix")
    const given = await lint(
      { proto: [join(base, "native/proto/a/v1/a.proto")] },
      { cwd: base, ruleset: join(base, "native/aspec-lint.yaml") },
    )
    expect(given.map((result) => result.code)).not.toContain("protoapi-service-suffix")
    const spectral = await lint({ proto: [join(base, "spectral/proto/a/v1/a.proto")] }, { cwd: join(base, "spectral") })
    expect(spectral.map((result) => result.code)).not.toContain("r")
  })
})
