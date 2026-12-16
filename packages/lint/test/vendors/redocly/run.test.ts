import { describe, expect, it } from "vite-plus/test"
import { prepareTools, type ToolConfig } from "../../../src/vendors/index.ts"
import { fixture, inputOf, installed, notFound } from "../support.ts"

const config = fixture("redocly", "redocly.yaml")
const fileConfig: ToolConfig = { tool: "redocly", origin: config, file: config }

describe.skipIf(!installed("@redocly/openapi-core"))("redocly runner", () => {
  it("loads redocly.yaml with a configurable rule and its ignore file, and maps positions", async () => {
    const tools = await prepareTools([fileConfig])
    const results = await tools.lint(inputOf(fixture("redocly", "api.yaml")))
    expect(results.find((result) => result.code === "rule/operation-owner")).toMatchObject({ ignoredByTool: true })
    expect(results.filter((result) => result.ignoredByTool === true)).toHaveLength(1)
    expect(results.find((result) => result.code === "operation-summary")).toEqual({
      code: "operation-summary",
      message: "Operation object should contain `summary` field.",
      path: ["paths", "/pets", "get", "summary"],
      severity: 0,
      source: fixture("redocly", "api.yaml"),
      range: { start: { line: 8, character: 4 }, end: { line: 8, character: 7 } },
      onKey: true,
      tool: "redocly",
    })
    expect(tools.tools[0]?.files).toEqual([config])
    expect(tools.tools[0]?.accepts("proto")).toBe(false)
  })

  it("applies the configuration of the apis entry whose root is the document", async () => {
    const tools = await prepareTools([fileConfig])
    const results = await tools.lint(inputOf(fixture("redocly", "strict.yaml")))
    expect(results.map((result) => [result.code, result.severity])).toEqual(
      expect.arrayContaining([
        ["info-license", 0],
        ["operation-summary", 0],
        ["rule/operation-owner", 1],
      ]),
    )
    const unnamed = await tools.lint({ ...inputOf(fixture("redocly", "api.yaml")), path: null })
    expect(unnamed.map((result) => result.code)).toContain("operation-summary")
  })

  it("extends presets by alias with settings of Redocly's rules", async () => {
    const origin = fixture("redocly", "aspec-lint.yaml")
    const tools = await prepareTools([
      {
        tool: "redocly",
        origin,
        extends: [
          { kind: "preset", name: "redocly:minimal", mode: "recommended" },
          { kind: "preset", name: "redocly:recommended", mode: "off" },
        ],
        rules: [
          { name: "operation-description", severity: "warn" },
          { name: "info-license", severity: "error", options: {} },
        ],
      },
    ])
    const results = await tools.lint(inputOf(fixture("redocly", "api.yaml")))
    expect(results.map((result) => result.code)).toEqual(
      expect.arrayContaining(["operation-description", "info-license"]),
    )
    expect([...(tools.tools[0]?.claimed ?? [])].sort()).toEqual(["info-license", "operation-description"])
    const bare = await prepareTools([
      { tool: "redocly", origin, extends: [{ kind: "preset", name: "redocly:minimal", mode: "all" }] },
    ])
    expect(bare.tools[0]?.claimed.size).toBe(0)
  })

  it("refuses remote references", async () => {
    const tools = await prepareTools([fileConfig])
    const results = await tools.lint(inputOf(fixture("spectral", "remote-ref.yaml")))
    expect(results.find((result) => result.code === "no-unresolved-refs")?.message).toContain(
      "remote documents are not read",
    )
  })

  it("turns a failure on a document into one tool-error result", async () => {
    const tools = await prepareTools([fileConfig])
    const results = await tools.lint({
      ...inputOf(fixture("redocly", "api.yaml")),
      text: undefined as unknown as string,
    })
    expect(results).toEqual([expect.objectContaining({ code: "tool-error", tool: "redocly" })])
  })

  it("fails a configuration Redocly cannot load as ruleset-invalid", async () => {
    await expect(
      prepareTools([{ tool: "redocly", origin: "x", file: fixture("redocly", "missing.yaml") }]),
    ).rejects.toMatchObject({ code: "ruleset-invalid" })
  })

  it("fails with vendor-missing naming the package", async () => {
    await expect(
      prepareTools([fileConfig], { importPackage: (name) => Promise.reject(notFound(name)) }),
    ).rejects.toMatchObject({
      code: "vendor-missing",
      message: `"${config}" uses redocly rules: install @redocly/openapi-core (pnpm add -D @redocly/openapi-core)`,
    })
  })
})
