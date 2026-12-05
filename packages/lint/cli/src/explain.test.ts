import { readFile } from "node:fs/promises"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { commandOf } from "./command.ts"
import { explainArguments, versionsText } from "./explain.ts"
import type { CliIO } from "./io.ts"
import { run } from "./run.ts"
import { explainHelp, mainHelp } from "./usage.ts"

let base = ""

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-explain-cli-")))
  const files: Record<string, string> = {
    "both/.spectral.yaml":
      "extends: spectral:oas\nrules:\n  info-contact: off\n  own:\n    given: $\n    then: { function: truthy }\n",
    "both/redocly.yaml":
      "rules:\n  info-contact: error\n  no-server-example.com:\n    severity: warn\n    hosts: [a.org]\n",
    "none/doc.yaml": "openapi: 3.1.0\n",
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, name)), { recursive: true })
    writeFileSync(join(base, name), text)
  }
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

const execute = async (argv: string[], cwd: string) => {
  const recorded = { status: -1, out: "", err: "" }
  const io: CliIO = {
    cwd,
    stdinIsTTY: true,
    color: false,
    errorColor: false,
    width: undefined,
    env: { FAST_LINT_CACHE_DIR: join(base, ".cache") },
    stdout: (text) => {
      recorded.out += text
      return Promise.resolve()
    },
    stderr: (text) => {
      recorded.err += text
      return Promise.resolve()
    },
    readStdin: () => Promise.resolve(""),
    readFile: (path, encoding) => readFile(path, encoding),
    writeFile: () => Promise.resolve(),
  }
  recorded.status = await run(argv, io)
  return recorded
}

describe("explain arguments", () => {
  it("takes a rule id, --ruleset and --json", () => {
    expect(commandOf(["explain", "info-contact"], true)).toEqual({
      kind: "explain",
      id: "info-contact",
      ruleset: undefined,
      json: false,
    })
    expect(explainArguments(["explain", "x", "-r", "spectral:oas", "--json"])).toEqual({
      kind: "explain",
      id: "x",
      ruleset: "spectral:oas",
      json: true,
    })
    expect(commandOf(["explain", "--help"], true)).toEqual({ kind: "help", text: explainHelp() })
    expect(commandOf(["explain"], true)).toEqual({ kind: "usage", help: explainHelp(), message: "Missing rule id" })
    expect(explainArguments(["explain", "a", "b"])).toEqual({ message: "Unknown arguments: b" })
    expect(explainArguments(["explain", "a", "--nope"])).toEqual({ message: "Unknown arguments: nope" })
    expect(mainHelp()).toContain("fast-lint explain <rule-id>")
  })

  it("writes versions as the documentation does", () => {
    expect(versionsText(["oas2", "oas3_1", "async3", "arazzo1", "proto"])).toBe(
      "OpenAPI 2.0, 3.1; AsyncAPI 3.x; Arazzo 1.0 and 1.1; Protocol Buffers",
    )
    expect(versionsText([])).toBe("")
  })
})

describe("explain", () => {
  it("explains a rule under the default ruleset", async () => {
    const result = await execute(["explain", "tag-description"], join(base, "none"))
    expect(result.status).toBe(0)
    expect(result.out).toContain("tag-description: Every tag has a description.")
    expect(result.out).toContain("Native: warn, behaviour of redocly, in fast-lint:recommended")
    expect(result.out).toContain('  scope: "root" or "all", default "all"')
    expect(result.out).toContain("Vendor profiles: spectral {scope:root}; redocly {scope:all}")
    expect(result.out).toContain(
      "Configuration: none, the default fast-lint:recommended\n  warn as tag-description [native]",
    )
    expect(result.out).toContain("Documentation: docs/rules/tag-description.md")
  })

  it("shows every file's setting of a merged configuration, a vendor id's rules and custom rules", async () => {
    const cwd = join(base, "both")
    const merged = await execute(["explain", "info-contact"], cwd)
    expect(merged.out).toContain("Configuration: .spectral.yaml, redocly.yaml")
    expect(merged.out).toMatch(/\n {4}\.spectral\.yaml: off as info-contact \[spectral\] \(explicit\)/)
    const options = await execute(["explain", "no-server-example.com"], cwd)
    expect(options.out).toContain('warn as no-server-example.com [redocly] {"hosts":["a.org"]}')
    const vendor = await execute(["explain", "oas3-api-servers"], cwd)
    expect(vendor.out).toContain("Written as the id of: spectral, vacuum")
    expect(vendor.out).toContain("\n\nno-server-trailing-slash: ")
    expect((await execute(["explain", "operation-4xx-response"], cwd)).out).toContain("  not set: off")
    const custom = await execute(["explain", "own"], cwd)
    expect(custom.out).toBe("own: a rule of the configuration, defined in .spectral.yaml\n")
  })

  it("explains rules of packs, protobuf and built-in rulesets, as JSON too", async () => {
    const cwd = join(base, "none")
    expect((await execute(["explain", "no-http-basic"], cwd)).out).toContain("Category: security; pack security")
    const proto = await execute(["explain", "FIELD_LOWER_SNAKE_CASE"], cwd)
    expect(proto.out).toContain("Formats: Protocol Buffers")
    expect(proto.out).toContain("Presets:\n  fast-lint:protoapi: error (Protocol Buffers)")
    expect(proto.out).not.toContain("Native:")
    expect((await execute(["explain", "protoapi-comment-enum"], cwd)).out).toContain("Presets: none")
    expect((await execute(["explain", "workflow-dependsOn"], cwd)).out).toContain(
      "Options:\n  cycles: a boolean, default true\nPresets:",
    )
    const json = await execute(["explain", "operation-tags", "--ruleset", "spectral:oas", "--json"], cwd)
    expect(JSON.parse(json.out)).toMatchObject({
      query: "operation-tags",
      rules: [{ configuration: { kind: "builtin" } }],
    })
  })

  it("fails on an unknown rule", async () => {
    const result = await execute(["explain", "no-such-rule"], join(base, "none"))
    expect(result.status).toBe(2)
    expect(result.err).toContain('Unknown rule "no-such-rule"')
  })
})
