import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter, lint } from "../../src/index.ts"
import { Ignores } from "../../src/linter/ignore.ts"
import type { Unit } from "../../src/linter/input.ts"
import { FileLinter } from "../../src/linter/lint.ts"
import { unsuppressed } from "../../src/linter/tool-runs.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { prepareTools, type ToolResult } from "../../src/vendors/index.ts"
import { fixture, installed } from "../vendors/support.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-tool-runs-")))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const copy = (from: string, name: string): string => {
  const directory = join(base, name)
  cpSync(from, directory, { recursive: true })
  return directory
}

const present = installed("@stoplight/spectral-core", "@redocly/openapi-core")

describe.skipIf(!present)("external tools in the linter", () => {
  it("runs both tool configurations found without aspec-lint.yaml, results side by side", async () => {
    const results = await lint("api.yaml", { cwd: fixture("both") })
    const contact = results.filter((result) => result.code === "info-contact")
    expect(contact.map((result) => [result.tool, result.severity])).toEqual([
      ["spectral", 0],
      ["redocly", 1],
    ])
  })

  it("routes an aspec-lint.yaml's tool presets, tool settings and imports to the tools", async () => {
    const directory = copy(fixture("both"), "native")
    writeFileSync(
      join(directory, "aspec-lint.yaml"),
      "extends: [spectral:oas]\nimport: [redocly.yaml]\nrules:\n  info-description: off\n",
    )
    const results = await lint("api.yaml", { cwd: directory })
    const tools = new Set(results.map((result) => result.tool ?? "native"))
    expect([...tools].sort()).toEqual(["redocly", "spectral"])
    expect(results.some((result) => result.tool === "spectral" && result.code === "info-description")).toBe(false)
  })

  it("names the configuration files, its own and those the tools read", async () => {
    const both = fixture("both")
    expect(await createLinter({ cwd: both }).configFiles()).toEqual([
      join(both, ".spectral.yaml"),
      join(both, "redocly.yaml"),
    ])
    const directory = copy(both, "files")
    writeFileSync(join(directory, "aspec-lint.yaml"), "extends: [spectral:oas]\nimport: [redocly.yaml]\n")
    expect(await createLinter({ cwd: directory }).configFiles()).toEqual([
      join(directory, "aspec-lint.yaml"),
      join(directory, "redocly.yaml"),
    ])
    expect(await createLinter({ cwd: base, discover: false }).configFiles()).toEqual([])
  })

  it("rejects a setting no rule of the configuration defines", async () => {
    const directory = copy(fixture("both"), "unclaimed")
    writeFileSync(join(directory, "aspec-lint.yaml"), "extends: [spectral:oas]\nrules:\n  no-such-rule: error\n")
    await expect(lint("api.yaml", { cwd: directory })).rejects.toMatchObject({ code: "ruleset-invalid" })
  })

  it("gives the tools the settings of apis and overrides for their documents only", async () => {
    const directory = copy(fixture("both"), "scoped")
    cpSync(join(directory, "api.yaml"), join(directory, "other.yaml"))
    cpSync(join(directory, "api.yaml"), join(directory, "third.yaml"))
    writeFileSync(
      join(directory, "aspec-lint.yaml"),
      [
        "extends: [spectral:oas]",
        "apis:",
        "  - name: main",
        "    entry: api.yaml",
        "    rules: { info-description: off }",
        "overrides:",
        "  - files: [other.yaml]",
        "    rules: { info-contact: off, operation-tags-present: warn }",
        "  - apis: [main]",
        "    rules: { info-contact: error, component-used: off }",
        "",
      ].join("\n"),
    )
    const linter = createLinter({ cwd: directory })
    const codes = async (file: string) =>
      (await linter.lint(file)).filter((result) => result.tool === "spectral").map((r) => [r.code, r.severity])
    const main = [
      ["oas3-api-servers", 1],
      ["info-contact", 0],
    ]
    expect(await codes("api.yaml")).toEqual(main)
    expect(await codes("other.yaml")).toEqual([
      ["oas3-api-servers", 1],
      ["info-description", 1],
    ])
    expect(await codes("third.yaml")).toEqual([
      ["oas3-api-servers", 1],
      ["info-contact", 1],
      ["info-description", 1],
    ])
    expect(await codes("api.yaml")).toEqual(main)
    const text = await linter.lint({ text: "openapi: 3.0.3\ninfo: { title: T, version: '1' }\npaths: {}\n" })
    expect(text.filter((result) => result.tool === "spectral").map((result) => result.code)).toContain("info-contact")
  })

  it("rejects a scoped setting no rule of the configuration defines", async () => {
    const directory = copy(fixture("both"), "scoped-unclaimed")
    writeFileSync(
      join(directory, "aspec-lint.yaml"),
      "extends: [spectral:oas]\noverrides:\n  - files: [api.yaml]\n    rules: { no-such-rule: error }\n",
    )
    await expect(lint("api.yaml", { cwd: directory })).rejects.toMatchObject({
      code: "ruleset-invalid",
      message: expect.stringContaining('"no-such-rule"'),
    })
  })

  it("leaves out the results of the rules an import turns off", async () => {
    const directory = copy(fixture("both"), "import-off")
    writeFileSync(
      join(directory, "aspec-lint.yaml"),
      "import:\n  - file: redocly.yaml\n    dialect: redocly\n    rules: { info-contact: 'off' }\n  - .spectral.yaml\n",
    )
    const results = await lint("api.yaml", { cwd: directory })
    expect(results.map((result) => [result.tool, result.code])).toEqual([["spectral", "info-contact"]])
  })

  it("lints only with the tools when an aspec-lint.yaml only imports a tool file", async () => {
    const directory = copy(fixture("both"), "sole")
    writeFileSync(join(directory, "aspec-lint.yaml"), "import: [.spectral.yaml]\n")
    const results = await lint("api.yaml", { cwd: directory })
    expect(results.map((result) => [result.tool, result.code])).toEqual([["spectral", "info-contact"]])
  })

  it("applies the linter's suppressions to tool results by exact code, source and path", async () => {
    const directory = copy(fixture("both"), "suppressed")
    writeFileSync(
      join(directory, "ignore.yaml"),
      "api.yaml:\n  spectral:info-contact:\n    - '#/info'\n  info-contact:\n    - '#/paths'\n",
    )
    const linter = createLinter({ cwd: directory, ruleset: ".spectral.yaml", ignoreFiles: ["ignore.yaml"] })
    expect(await linter.lint("api.yaml")).toEqual([])
    expect((await linter.suppressions()).suppressed).toBe(1)
  })

  it("leaves a tool's own ignore file to the tool and counts no suppression of its own", async () => {
    const directory = copy(fixture("both"), "tool-ignored")
    writeFileSync(join(directory, ".redocly.lint-ignore.yaml"), "api.yaml:\n  info-contact:\n    - '#/info/contact'\n")
    const linter = createLinter({ cwd: directory, ruleset: "redocly.yaml" })
    expect(await linter.lint("api.yaml")).toEqual([])
    expect(await linter.suppressions()).toMatchObject({ files: [], suppressed: 0, unused: [] })
  })

  it("runs the catalog rules an aspec-lint.yaml sets beside a tool file it imports", async () => {
    const directory = copy(fixture("both"), "beside")
    writeFileSync(join(directory, "aspec-lint.yaml"), "import: [.spectral.yaml]\nrules:\n  info-description: error\n")
    const results = await lint("api.yaml", { cwd: directory })
    expect(results.map((result) => [result.tool ?? "native", result.code])).toEqual([
      ["native", "info-description"],
      ["spectral", "info-contact"],
    ])
  })

  it("reports a document given parsed as a tool-error of each tool", async () => {
    const linter = new FileLinter({ ruleset: fixture("both", ".spectral.yaml") })
    const results = await linter.lint({ document: parseDocument("openapi: 3.0.0\n", "/x.yaml") })
    expect(results.map((result) => [result.tool, result.code])).toEqual([["spectral", "tool-error"]])
  })

  it("runs a tool preset given by name", async () => {
    const results = await lint(fixture("spectral", "api.yaml"), { ruleset: "spectral:oas" })
    expect(results.every((result) => result.tool === "spectral")).toBe(true)
    expect(results.map((result) => result.code)).toContain("info-contact")
  })

  it("caches tool results under a key of the tools' versions and configuration files", async () => {
    const directory = copy(fixture("both"), "cache")
    const run = () => createLinter({ cwd: directory, ruleset: ".spectral.yaml", cache: ".cache" }).lint("api.yaml")
    expect((await run()).map((result) => result.severity)).toEqual([0])
    writeFileSync(join(directory, ".spectral.yaml"), "extends: [[spectral:oas, off]]\nrules:\n  info-contact: hint\n")
    expect((await run()).map((result) => result.severity)).toEqual([3])
    const config = {
      tool: "spectral" as const,
      origin: join(directory, ".spectral.yaml"),
      file: join(directory, ".spectral.yaml"),
    }
    const first = await (await prepareTools([config])).key()
    const other = await (
      await prepareTools([config], {
        packageVersion: (name) => Promise.resolve(name === "@stoplight/spectral-core" ? "1.99.0" : "1.0.0"),
      })
    ).key()
    expect(other).not.toBe(first)
    expect(await (await prepareTools([config])).key()).toBe(first)
  })
})

describe.skipIf(!installed("@graphql-eslint/eslint-plugin", "eslint"))("graphql-eslint presets in the linter", () => {
  it("runs a preset given by name on a GraphQL schema", async () => {
    const results = await lint(fixture("graphql", "schema.graphql"), { ruleset: "graphql-eslint:schema-recommended" })
    expect(results.map((result) => [result.tool, result.code])).toEqual([
      ["graphql-eslint", "@graphql-eslint/naming-convention"],
    ])
  })
})

const toolResult = (code: string, path: string[], source = "/p/api.proto"): ToolResult => ({
  code,
  path,
  source,
  message: code,
  severity: 1,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  tool: "buf",
})

describe("inline suppressions of tool results", () => {
  it("drop the results of the rules a directive of the entry document names at their path", () => {
    const unit = {
      document: {
        source: "/p/api.proto",
        directives: [
          { path: ["a"], rules: ["X"], cascade: false },
          { path: ["b"], rules: ["buf:Y"], cascade: false },
        ],
      },
    } as unknown as Unit
    const tally = { used: new Set<string>(), suppressed: 0 }
    const kept = unsuppressed(
      [
        toolResult("X", ["a"]),
        toolResult("Y", ["b"]),
        toolResult("X", ["b"]),
        toolResult("X", ["a"], "/p/other.proto"),
      ],
      unit,
      new Ignores([], [], true),
      tally,
    )
    expect(kept.map((item) => `${item.code} ${item.path.join("/")} ${String(item.source)}`)).toEqual([
      "X b /p/api.proto",
      "X a /p/other.proto",
    ])
    expect(tally.suppressed).toBe(0)
    const sourceless = { document: { source: null, directives: [{ path: [], rules: ["X"], cascade: false }] } }
    const { source: _source, ...given } = toolResult("X", [])
    expect(unsuppressed([given], sourceless as unknown as Unit, new Ignores([], [], true), tally)).toEqual([])
  })
})
