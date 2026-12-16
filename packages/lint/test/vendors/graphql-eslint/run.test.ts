import { describe, expect, it } from "vite-plus/test"
import { prepareTools, type ToolConfig } from "../../../src/vendors/index.ts"
import { fixture, inputOf, installed, notFound } from "../support.ts"

const origin = fixture("graphql", "aspec-lint.yaml")
const preset = (name: string, mode: "recommended" | "off" = "recommended"): ToolConfig => ({
  tool: "graphql-eslint",
  origin,
  extends: [{ kind: "preset", name, mode }],
})

describe.skipIf(!installed("@graphql-eslint/eslint-plugin", "eslint"))("graphql-eslint runner", () => {
  it("runs a schema preset and maps ESLint's positions", async () => {
    const tools = await prepareTools([preset("graphql-eslint:schema-recommended")])
    const results = await tools.lint(inputOf(fixture("graphql", "schema.graphql"), "graphql"))
    expect(results).toEqual([
      {
        code: "@graphql-eslint/naming-convention",
        message: 'Field "user_name" should be in camelCase format',
        path: [],
        severity: 0,
        source: fixture("graphql", "schema.graphql"),
        range: { start: { line: 3, character: 2 }, end: { line: 3, character: 11 } },
        tool: "graphql-eslint",
      },
    ])
    expect(tools.tools[0]?.accepts("graphql")).toBe(true)
    expect(tools.tools[0]?.accepts("data")).toBe(false)
  })

  it("applies settings of the plugin's rules and skips switched-off presets", async () => {
    const tools = await prepareTools([
      {
        ...preset("graphql-eslint:schema-recommended", "off"),
        rules: [
          { name: "@graphql-eslint/naming-convention", severity: "warn", options: { FieldDefinition: "camelCase" } },
          { name: "@graphql-eslint/require-description", severity: "error", options: [{ types: true }] },
          { name: "@graphql-eslint/no-typename-prefix", severity: "off" },
        ],
      },
    ])
    const results = await tools.lint({ ...inputOf(fixture("graphql", "schema.graphql"), "graphql"), path: null })
    expect(results.map((result) => [result.code, result.severity, result.source])).toEqual([
      ["@graphql-eslint/naming-convention", 1, undefined],
    ])
    expect(tools.tools[0]?.claimed.size).toBe(3)
  })

  it("reports a parse failure as a parser result and rejects an unknown preset", async () => {
    const tools = await prepareTools([preset("graphql-eslint:schema-all")])
    const results = await tools.lint({ ...inputOf(fixture("graphql", "schema.graphql"), "graphql"), text: "type {" })
    expect(results.map((result) => [result.code, result.severity])).toEqual([["parser", 0]])
    await expect(prepareTools([preset("graphql-eslint:nope")])).rejects.toThrow("Unknown graphql-eslint preset")
  })

  it("turns an ESLint failure into one tool-error result", async () => {
    const tools = await prepareTools([preset("graphql-eslint:schema-all")])
    const results = await tools.lint({
      ...inputOf(fixture("graphql", "schema.graphql"), "graphql"),
      text: 1 as unknown as string,
    })
    expect(results).toEqual([expect.objectContaining({ code: "tool-error", tool: "graphql-eslint" })])
  })

  it("fails with vendor-missing naming ESLint", async () => {
    await expect(
      prepareTools([preset("graphql-eslint:schema-all")], {
        importPackage: (name) => (name === "eslint" ? Promise.reject(notFound(name)) : import(name)),
      }),
    ).rejects.toMatchObject({ code: "vendor-missing", message: expect.stringContaining("install eslint") })
  })
})

describe("graphql-eslint loading with stand-in packages", () => {
  const plugin = { parser: {}, rules: {}, configs: { "flat/x": { rules: "none" } } }
  const io = (eslint: unknown) => ({
    importPackage: (name: string) => Promise.resolve(name === "eslint" ? eslint : plugin),
    packageVersion: () => Promise.resolve("9.0.0"),
  })

  it("reads ESLint's Linter from its default export and a plugin without one", async () => {
    const eslint = {
      default: {
        Linter: class {
          readonly kind = "linter"
        },
      },
    }
    const tools = await prepareTools([preset("graphql-eslint:x")], io(eslint))
    expect(tools.tools).toHaveLength(1)
    const unclaimed: ToolConfig = { tool: "graphql-eslint", origin, rules: [{ name: "other", severity: "warn" }] }
    await expect(prepareTools([unclaimed], io(eslint))).rejects.toThrow('sets "other"')
  })

  it("names a missing Linter class", async () => {
    await expect(prepareTools([preset("graphql-eslint:x")], io({}))).rejects.toMatchObject({ code: "internal" })
  })
})
